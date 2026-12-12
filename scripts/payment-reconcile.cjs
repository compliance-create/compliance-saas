#!/usr/bin/env node
// =====================================================
// 支付对账 · 定时查单兜底 (2026-12-08 第三十七版)
// =====================================================
// 为什么需要它:
//   微信的支付回调**不是 100% 送达**的。中间任何一环出问题(nginx 抖动、
//   服务器正好在重启、微信重试耗尽), 用户就**付了钱但订阅永远停在 PENDING**。
//   之前只有用户**主动打开「订阅与账单」页面**时, /api/billing/status 才会
//   顺便查一次单 —— 用户不打开页面, 那笔钱就永远对不上账。
//   而且用户不打开账单页往往正是因为**付了钱没开通**, 他等的是开通不是账单。
//   → 必须有个**自己会跑**的对账任务。
//
// 它做什么:
//   1. 从库里找出所有「下单超过 5 分钟、还是 PENDING」的订阅
//   2. 逐笔问微信: 这笔单到底付了没?
//   3. 微信说 SUCCESS 且金额对得上 → **开通订阅**(与回调同一套口径)
//   4. 微信说 NOTPAY/CLOSED 等 → 什么都不做(等用户再付或超时清理)
//   5. 全部包在 try/catch 里 —— 查单失败不能让定时任务崩掉
//
// ⚠ 为什么签名逻辑复用 deploy/verify-wechat-pay.cjs 而不是自己写一遍:
//   微信 V3 的签名规则(message 的拼法、base64(RSA-SHA256))写错一个字符,
//   微信就拒 —— 而**拒了不会报错给你看**, 只会在日志里留下一个 401。
//   两份实现迟早漂移, 漂移了就静默失效。
//   所以这里 require 那份已经被单测覆盖过签名的实现:
//   tests/unit/wechat-pay-smoke.test.cjs 会真生成密钥对 → 用它签 → 用公钥验 → 必须过。
//
// ⚠ 为什么金额必须跟库里比:
//   查单回来的金额是微信说的, 但**开通什么档位**得按我们自己记的实付额算。
//   两个不等 → 不开通(宁可让人来问, 也不能开通错金额的套餐)。
//   这条规则跟回调里的金额比对是**同一套口径**(都拿 Subscription.paidAmountCents 比)。
//
// ⚠ 通道没开通时必须**安静退出**:
//   生产环境现在还没配商户凭据(certs/ 目录都不存在)。
//   这时跑对账 → 查不了单 → 什么都不该发生。绝不能报错刷屏, 更不能
//   把「查不了」当成「付了钱」而去开通权益。
//
// 用法: node scripts/payment-reconcile.cjs
// 退出码: 0 = 正常(含「通道没开, 跳过」)
// =====================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APP_DIR = process.env.APP_DIR || ROOT;
const ENV_FILE = path.join(APP_DIR, '.env');
const CERTS_DIR = path.join(APP_DIR, 'certs');
const MCH_API = 'https://api.mch.weixin.qq.com';

/** 下单超过这么久还没开通 → 该查单了(秒)。比前端的 10 秒门槛长, 避免打扰 */
const MIN_AGE_SEC = 300;
/** 单次最多查多少笔 —— 防止积压时把微信接口打爆 */
const MAX_ORDERS = 50;

/**
 * 加载 .env 到 process.env
 *
 * crontab 的环境变量非常干净, 没有 DATABASE_URL 的话 Prisma 连不上库,
 * 也没有 WECHAT_PAY_* 的话查不了单。所以这里手动读一遍生产 .env。
 */
function loadEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  const text = fs.readFileSync(ENV_FILE, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    if (process.env[key] !== undefined) continue;
    let val = m[2].trim();
    if (!val.startsWith('"') && !val.startsWith("'")) {
      const hash = val.indexOf(' #');
      if (hash > 0) val = val.slice(0, hash).trim();
    }
    val = val.replace(/^["']|["']$/g, '');
    process.env[key] = val;
  }
}

/** 通道是否可用(与 src/lib/payment-capability.ts 同一套判据) */
function channelReady() {
  const need = [
    ['WECHAT_PAY_MCH_ID', /^[0-9]{10}$/],
    ['WECHAT_PAY_API_V3_KEY', /^[A-Za-z0-9]{32}$/],
    ['WECHAT_PAY_CERT_SERIAL', /^[0-9A-Fa-f]{40}$/],
    ['WECHAT_MP_APP_ID', /^wx[0-9a-zA-Z]{10,}$/],
  ];
  for (const [k, re] of need) {
    const v = process.env[k] || '';
    if (!re.test(v)) return false;
  }
  // ⚠ 验签材料两种模式任一即可(平台证书 或 微信支付公钥)。
  //   本商户号 1005562681 走公钥模式 —— 只认 platform_cert.pem 的话,
  //   通道明明配好了, 这个兜底任务却会一直「安静跳过」→ 回调一丢就永远不开通。
  for (const f of ['apiclient_key.pem']) {
    if (!fs.existsSync(path.join(CERTS_DIR, f))) return false;
  }
  const hasPlatformCert = fs.existsSync(path.join(CERTS_DIR, 'platform_cert.pem'));
  const hasPublicKey = fs.existsSync(path.join(CERTS_DIR, 'wechatpay_public_key.pem'));
  if (!hasPlatformCert && !hasPublicKey) return false;
  return true;
}

/**
 * 问微信: 这笔单到底付了没
 *
 * ⚠ 复用 deploy/verify-wechat-pay.cjs 的签名实现(已被单测覆盖)。
 *   它自己会 require 不到时抛错, 这里给出可读提示。
 */
async function queryOrder(orderNo, privateKey) {
  const { buildAuthHeader } = require(path.join(APP_DIR, 'deploy', 'verify-wechat-pay.cjs'));
  const url = `${MCH_API}/v3/pay/transactions/out-trade-no/${orderNo}?mchid=${process.env.WECHAT_PAY_MCH_ID}`;
  const { header } = buildAuthHeader({
    method: 'GET',
    url,
    body: '',
    mchId: process.env.WECHAT_PAY_MCH_ID,
    serial: process.env.WECHAT_PAY_CERT_SERIAL,
    privateKey,
  });
  const resp = await fetch(url, {
    headers: { Authorization: header, 'User-Agent': 'compliance-saas/0.1' },
    signal: AbortSignal.timeout(30000),
  });
  const text = await resp.text();
  if (!resp.ok) {
    const err = new Error(`wechat order query error: ${resp.status} ${text.slice(0, 300)}`);
    err.status = resp.status;
    throw err;
  }
  return JSON.parse(text);
}

/**
 * 微信查单返回的字段是**下划线**名(out_trade_no / trade_state / amount.payer_total),
 * 这里显式映射成内部驼峰 —— 不用 `as` 断言(那是编译期的, 运行时字段名一个都不会变)。
 */
function mapOrder(raw) {
  const amount = raw && typeof raw.amount === 'object' && raw.amount ? raw.amount : {};
  const toNum = (v) => {
    if (v === null || v === undefined || v === '') return NaN;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };
  return {
    transactionId: typeof raw.transaction_id === 'string' ? raw.transaction_id : '',
    tradeState: typeof raw.trade_state === 'string' ? raw.trade_state.trim().toUpperCase() : '',
    totalCents: toNum(amount.total),
    payerTotalCents: toNum(amount.payer_total),
  };
}

/**
 * 查单结果该怎么处置 —— 与 src/lib/payment-reconcile.ts 的 decideReconcile 同一套口径
 *
 * ⚠ 金额对不上 → 不开通。宁可让人来问, 也不能开通错金额的套餐。
 */
function decide(query, paidAmountCents) {
  if (!query.tradeState) return { action: 'skip', reason: '微信没给交易状态' };
  if (query.tradeState !== 'SUCCESS') {
    return { action: 'wait', reason: `trade_state=${query.tradeState}(还没付成功)` };
  }
  if (!Number.isFinite(paidAmountCents)) {
    return { action: 'skip', reason: '库里没记实付金额, 判不准, 不开通' };
  }
  if (!Number.isFinite(query.totalCents)) {
    return { action: 'wait', reason: '微信没报订单金额, 对不上账, 不开通' };
  }
  if (query.totalCents !== paidAmountCents) {
    return {
      action: 'wait',
      reason: `金额对不上(微信 ${query.totalCents} 分 vs 库里 ${paidAmountCents} 分) → 不开通`,
    };
  }
  if (!query.transactionId) {
    return { action: 'skip', reason: '微信没给交易号, 不开通' };
  }
  return { action: 'activate', reason: `微信确认已付 ${query.totalCents} 分 → 开通` };
}

/** 开通订阅(与回调同一套逻辑: 服务期从付款时刻起算, 幂等) */
async function activate(prisma, sub, transactionId, paidCents) {
  const DAY_MS = 24 * 3600 * 1000;
  // 套餐时长: 从库里这张订阅的 planCode 取, 找不到就**不开通**
  // (猜错时长 = 白送/少送权益, 不能猜)
  const durationDays = DURATION_DAYS[sub.planCode];
  if (!durationDays) {
    console.error(`[payment-reconcile] ⚠ 套餐 ${sub.planCode} 未知, 不开通 (订单 ${sub.wechatOrderNo})`);
    return false;
  }
  const paidAt = new Date();
  const expiresAt = new Date(paidAt.getTime() + durationDays * DAY_MS);
  await prisma.subscription.update({
    where: { id: sub.id },
    data: {
      status: 'ACTIVE',
      startedAt: paidAt,
      expiresAt,
      paidAt,
      wechatTransactionId: transactionId,
      paidAmountCents: paidCents,
    },
  });
  return true;
}

/**
 * 套餐时长表
 *
 * ⚠ 与 src/lib/plans.ts 的 durationDays 一致。
 *   这里没法 import 那个 TS 文件(cron 跑的是独立 Node 脚本), 所以抄一份。
 *   守卫 tests/unit/payment-claims.test.cjs 会对着 plans.ts 校验这张表 ——
 *   两边漂移了就报红。
 */
const DURATION_DAYS = {
  TRIAL: 7,
  TRIAL_99: 30,
  ANNUAL_3000: 365,
  ANNUAL_5000: 365,
};

async function main() {
  loadEnv();

  // 通道没开通 → 安静退出。这不是错误, 是当前状态。
  if (!channelReady()) {
    console.log('[payment-reconcile] 支付通道未就绪, 跳过 (这不是错误)');
    return 0;
  }

  let prisma;
  try {
    const { PrismaClient } = require('@prisma/client');
    prisma = new PrismaClient();
  } catch (e) {
    console.error('[payment-reconcile] 数据库不可用, 跳过:', e.message);
    return 0;
  }

  try {
    const cutoff = new Date(Date.now() - MIN_AGE_SEC * 1000);
    const subs = await prisma.subscription.findMany({
      where: { status: 'PENDING', wechatOrderNo: { not: null }, createdAt: { lt: cutoff } },
      orderBy: { createdAt: 'asc' },
      take: MAX_ORDERS,
      select: {
        id: true,
        planCode: true,
        status: true,
        paidAmountCents: true,
        wechatOrderNo: true,
        createdAt: true,
      },
    });

    if (subs.length === 0) {
      console.log('[payment-reconcile] 没有待查单的订阅');
      return 0;
    }

    let privateKey;
    try {
      privateKey = fs.readFileSync(path.join(CERTS_DIR, 'apiclient_key.pem'), 'utf8');
    } catch (e) {
      console.error('[payment-reconcile] 读不到商户私钥, 跳过:', e.message);
      return 0;
    }

    let activated = 0;
    let waiting = 0;
    let skipped = 0;
    let failed = 0;

    for (const sub of subs) {
      try {
        const raw = await queryOrder(sub.wechatOrderNo, privateKey);
        const decision = decide(mapOrder(raw), sub.paidAmountCents);
        if (decision.action === 'activate') {
          const ok = await activate(prisma, sub, mapOrder(raw).transactionId, sub.paidAmountCents);
          if (ok) {
            activated++;
            console.log(`[payment-reconcile] ✅ 已开通 ${sub.planCode} (订单 ${sub.wechatOrderNo})`);
          } else {
            skipped++;
          }
        } else if (decision.action === 'wait') {
          waiting++;
          console.log(`[payment-reconcile] ⏳ ${sub.wechatOrderNo}: ${decision.reason}`);
        } else {
          skipped++;
          console.log(`[payment-reconcile] ⏭️ ${sub.wechatOrderNo}: ${decision.reason}`);
        }
      } catch (e) {
        // ⚠ 一笔查单失败不影响其它笔 —— 微信抖一下不该让整轮对账停摆
        failed++;
        console.error(`[payment-reconcile] ❌ 查单失败 ${sub.wechatOrderNo}: ${e.message}`);
      }
    }

    console.log(
      `[payment-reconcile] 完成: 查 ${subs.length} 笔, 开通 ${activated}, 待付 ${waiting}, 跳过 ${skipped}, 失败 ${failed}`,
    );
    return 0;
  } catch (e) {
    // ⚠ 顶层也包住 —— 定时任务崩了会留下空日志, 下次跑没人知道发生过什么
    console.error('[payment-reconcile] 对账任务异常:', e.message);
    return 0;
  } finally {
    if (prisma) await prisma.$disconnect().catch(() => undefined);
  }
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((e) => {
    console.error('[payment-reconcile] 崩了:', e && e.message ? e.message : e);
    process.exit(0);
  });
}

module.exports = { loadEnv, channelReady, mapOrder, decide, DURATION_DAYS, MIN_AGE_SEC };
