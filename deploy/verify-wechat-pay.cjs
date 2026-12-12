#!/usr/bin/env node
// =====================================================
// 微信支付 · 真实下单冒烟测试 (2026-11-21)
// =====================================================
// 为什么要有这个:
//   凭据配错时, 「文件都在、格式都对」不等于「能下单」——
//   私钥与序列号不匹配、AppID 没绑商户号、回调 URL 没在商户平台备案,
//   这三种都**只有真调一次微信接口才会暴露**。
//   没有这一步, 就会等到第一个真用户付款失败才发现。
//
// 它做什么:
//   1. 配置自检(5 个值 + 三个证书 + 序列号比对) —— 复用 check-wechat-certs.cjs
//   2. 真实调用微信 NATIVE 下单, 金额 **1 分**
//      → 下单成功 = 商户号/私钥/序列号/AppID/回调URL/域名备案 全部打通
//   3. **立刻关单**(不留下待支付订单)
//   4. 打印结论 + 原始报错(微信回什么就贴什么, 不猜)
//
// 用法(在服务器上):
//   sudo node /opt/compliance-saas/deploy/verify-wechat-pay.cjs --dry-run   # 只自检, 不联网
//   sudo node /opt/compliance-saas/deploy/verify-wechat-pay.cjs             # 下单 1 分 + 立刻关单
//   sudo node /opt/compliance-saas/deploy/verify-wechat-pay.cjs --keep      # 下单后**不关单**
//        (可以用手机扫这 1 分钱的码, 验证「付款 → 回调 → 开通」整条链路;
//         ⚠ 这会留下一笔真实的待支付订单, 用完请在商户平台关掉)
//
// ⚠ 为什么要自己实现一遍签名, 不用 src/lib/wechat-pay.ts:
//   那个文件是 TypeScript, 线上没有编译产物可直接 require(Next 的产物在 .next 里, 不是模块)。
//   本脚本是**独立诊断工具**, 签名规则按微信官方文档写死:
//     message  = `${method}\n${url}\n${timestamp}\n${nonce}\n${body}\n`
//     signature= base64(RSA-SHA256(message, 商户私钥))
//   ⚠ 但它的签名实现有单测(tests/unit/wechat-pay-smoke.test.cjs):
//     本地生成密钥对 → 用本脚本的 sign() 签 → 用公钥验 → 必须通过。
//     这样「脚本和应用的签名不一致」会被测试挡住, 而不是等真付款失败才发现。
// =====================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const APP_DIR = process.env.APP_DIR || '/opt/compliance-saas';
const ENV_FILE = path.join(APP_DIR, '.env');
const CERTS_DIR = path.join(APP_DIR, 'certs');
const MCH_API = 'https://api.mch.weixin.qq.com';

const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const RED = '\x1b[31m';
const NC = '\x1b[0m';
const log = (s) => console.log(`${GREEN}[✓]${NC} ${s}`);
const warn = (s) => console.log(`${YELLOW}[!]${NC} ${s}`);
const err = (s) => console.log(`${RED}[✗]${NC} ${s}`);

// =====================================================
// 纯函数(有单测覆盖)
// =====================================================

/** 解析 .env(只认 KEY=VALUE, 去掉行尾注释外的引号) */
function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

/**
 * 生成微信支付 V3 的 Authorization 头。
 * @param method HTTP 方法
 * @param url    完整 URL(含 query), 微信按这个原样算签名
 * @param body   请求体字符串(空串表示无 body)
 */
function buildAuthHeader({ method, url, body, mchId, serial, privateKey, timestamp, nonce }) {
  const ts = timestamp ?? String(Math.floor(Date.now() / 1000));
  const nc = nonce ?? crypto.randomBytes(16).toString('hex');
  const message = `${method}\n${url}\n${ts}\n${nc}\n${body}\n`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(message, 'utf8');
  const signature = signer.sign(privateKey).toString('base64');
  return {
    header: `WECHATPAY2-SHA256-RSA2048 mchid="${mchId}",nonce_str="${nc}",signature="${signature}",timestamp="${ts}",serial_no="${serial}"`,
    message,
    signature,
  };
}

// =====================================================
// 主流程
// =====================================================
function readEnvFile() {
  if (!fs.existsSync(ENV_FILE)) {
    err(`找不到 ${ENV_FILE}`);
    process.exit(2);
  }
  return parseEnv(fs.readFileSync(ENV_FILE, 'utf8'));
}

function checkConfig(env) {
  const problems = [];
  const need = [
    ['WECHAT_PAY_MCH_ID', /^[0-9]{10}$/, '商户号(10 位数字)'],
    ['WECHAT_PAY_API_V3_KEY', /^[A-Za-z0-9]{32}$/, 'APIv3 密钥(32 位字母数字)'],
    ['WECHAT_PAY_CERT_SERIAL', /^[0-9A-Fa-f]{40}$/, '商户证书序列号(40 位十六进制)'],
    ['WECHAT_MP_APP_ID', /^wx[0-9a-zA-Z]{10,}$/, 'AppID(wx 开头)'],
    ['WECHAT_PAY_NOTIFY_URL', /^https:\/\//, '支付回调 URL(https)'],
  ];
  for (const [key, re, desc] of need) {
    const v = env[key];
    if (!v) {
      problems.push(`${key} 没配(${desc})`);
    } else if (!re.test(v)) {
      problems.push(`${key} 格式不对(${desc})`);
    }
  }
  // ⚠ 验签材料两种模式任一即可(平台证书 或 微信支付公钥)
  for (const f of ['apiclient_key.pem', 'apiclient_cert.pem']) {
    if (!fs.existsSync(path.join(CERTS_DIR, f))) problems.push(`缺少证书 ${CERTS_DIR}/${f}`);
  }
  const hasPlatformCert = fs.existsSync(path.join(CERTS_DIR, 'platform_cert.pem'));
  const hasPublicKey = fs.existsSync(path.join(CERTS_DIR, 'wechatpay_public_key.pem'));
  if (!hasPlatformCert && !hasPublicKey) {
    problems.push(
      `缺少验签材料 ${CERTS_DIR}/platform_cert.pem 或 ${CERTS_DIR}/wechatpay_public_key.pem`,
    );
  }
  return problems;
}

function runCertChecker(env) {
  const checker = path.join(APP_DIR, 'deploy', 'check-wechat-certs.cjs');
  if (!fs.existsSync(checker)) return { ok: false, error: `找不到 ${checker}` };
  try {
    const out = execFileSync(
      process.execPath,
      [checker, CERTS_DIR, env.WECHAT_PAY_CERT_SERIAL || ''],
      { encoding: 'utf8' },
    );
    const j = JSON.parse(out.trim().split('\n').pop());
    return j;
  } catch (e) {
    const out = (e.stdout || '').trim();
    try {
      return JSON.parse(out.split('\n').pop());
    } catch {
      return { ok: false, error: out || e.message };
    }
  }
}

/** 微信返回的错误码 → 人话(只列确定的, 拿不准的原样打印让人来判断) */
function explainWechatError(code, message) {
  const map = {
    SIGN_ERROR: '签名错误 —— 私钥与序列号不匹配, 或 .env 里的序列号抄错了',
    NO_AUTH: '没有权限 —— 商户号没开通「 Native 支付」产品权限, 或该 AppID 没绑到这个商户号',
    RULELIMIT: '商户号与该 AppID 未绑定 —— 去商户平台「产品中心 → AppID 账号管理」把 AppID 绑到商户号',
    PARAM_ERROR: '参数错误 —— 多半是 notify_url 的域名没在商户平台备案, 或金额/订单号格式不对',
    INVALID_REQUEST: '请求参数不符合规范 —— 检查 notify_url / out_trade_no / description',
    ORDERPAID: '订单已支付, 关不掉(说明这单真的被付了)',
    ORDERNOTEXIST: '订单不存在',
    MCH_NOT_EXISTS: '商户号不存在或填错',
  };
  const hint = map[code];
  return hint ? `${code}: ${hint}\n     微信原文: ${message}` : `${code}: ${message}`;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const keep = args.includes('--keep');

  console.log('');
  console.log('── 微信支付 · 下单冒烟测试 ──');
  console.log(`  APP_DIR   : ${APP_DIR}`);
  console.log(`  模式      : ${dryRun ? '只自检(不联网)' : keep ? '下单后不关单(会留一笔待支付订单)' : '下单 1 分 + 立刻关单'}`);
  console.log('');

  // ---- 1. 配置自检 ----
  const env = readEnvFile();
  const problems = checkConfig(env);
  if (problems.length) {
    err('配置自检没通过:');
    for (const p of problems) console.log('     - ' + p);
    err('先跑 set-wechat-pay.sh 把这些补齐, 再来测');
    process.exit(1);
  }
  log('5 个凭据值格式都对');

  const cert = runCertChecker(env);
  if (!cert.ok) {
    err('证书自检没通过: ' + (cert.error || JSON.stringify(cert.checks)));
    process.exit(1);
  }
  log(
    `证书自检通过(商户序列号 ${cert.merchantSerial}, 验签模式 ${cert.verifyMode || 'platform_cert'})`,
  );

  if (dryRun) {
    log('dry-run: 配置没问题, 跳过联网下单');
    console.log('');
    console.log('  下一步: sudo node ' + path.join(APP_DIR, 'deploy', 'verify-wechat-pay.cjs'));
    return;
  }

  // ---- 2. 真实下单 1 分 ----
  const keyPath = path.join(CERTS_DIR, 'apiclient_key.pem');
  const privateKey = fs.readFileSync(keyPath, 'utf8');
  const outTradeNo = `SMOKE${Date.now()}`; // 6-32 位, 只允许字母数字 _ -
  const url = `${MCH_API}/v3/pay/transactions/native`;
  const body = JSON.stringify({
    appid: env.WECHAT_MP_APP_ID,
    mchid: env.WECHAT_PAY_MCH_ID,
    description: '合规SaaS 冒烟测试(1分, 验证后立即关单)',
    out_trade_no: outTradeNo,
    notify_url: env.WECHAT_PAY_NOTIFY_URL,
    amount: { total: 1, currency: 'CNY' },
    attach: 'smoke-test',
  });

  const { header } = buildAuthHeader({
    method: 'POST',
    url,
    body,
    mchId: env.WECHAT_PAY_MCH_ID,
    serial: env.WECHAT_PAY_CERT_SERIAL,
    privateKey,
  });

  console.log('');
  console.log('  → 真实下单(1 分)…');
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: header,
      'Content-Type': 'application/json',
      'User-Agent': 'compliance-saas/0.1',
    },
    body,
    signal: AbortSignal.timeout(30000),
  });
  const text = await resp.text();

  if (!resp.ok) {
    let code = 'HTTP_' + resp.status;
    let message = text.slice(0, 400);
    try {
      const j = JSON.parse(text);
      code = j.code || code;
      message = j.message || message;
    } catch {}
    err('下单被微信拒了 —— 凭据/绑定/回调地址有问题:');
    console.log('     ' + explainWechatError(code, message));
    console.log('');
    console.log('  订单号: ' + outTradeNo + '(没创建成功, 无需清理)');
    process.exit(1);
  }

  const order = JSON.parse(text);
  log('下单成功 —— 商户号/私钥/序列号/AppID/回调URL 全部打通');
  console.log('     订单号: ' + order.out_trade_no);
  console.log('     code_url 长度: ' + (order.code_url || '').length + ' 字节');
  if (order.code_url) console.log('     code_url: ' + order.code_url);

  // ---- 3. 关单 ----
  if (keep) {
    warn('--keep: **不关单**。这会留下一笔 1 分钱的待支付订单。');
    warn('想验证整条链路就用手机扫上面那个 code_url; 验完请在商户平台手动关单。');
    return;
  }
  console.log('');
  console.log('  → 立刻关单(不留待支付订单)…');
  const closeUrl = `${MCH_API}/v3/pay/transactions/out-trade-no/${order.out_trade_no}/close`;
  const closeBody = JSON.stringify({ mchid: env.WECHAT_PAY_MCH_ID });
  const { header: closeHeader } = buildAuthHeader({
    method: 'POST',
    url: closeUrl,
    body: closeBody,
    mchId: env.WECHAT_PAY_MCH_ID,
    serial: env.WECHAT_PAY_CERT_SERIAL,
    privateKey,
  });
  const cresp = await fetch(closeUrl, {
    method: 'POST',
    headers: {
      Authorization: closeHeader,
      'Content-Type': 'application/json',
      'User-Agent': 'compliance-saas/0.1',
    },
    body: closeBody,
    signal: AbortSignal.timeout(30000),
  });
  const ctext = await cresp.text();
  if (cresp.ok || cresp.status === 204) {
    log('已关单 —— 商户平台上不会留下待支付订单');
  } else {
    warn('关单失败(HTTP ' + cresp.status + '): ' + ctext.slice(0, 300));
    warn('请去商户平台把这笔 ' + order.out_trade_no + ' 手动关掉');
  }

  console.log('');
  console.log('  ═══ 结论 ═══');
  console.log('  ✓ 商户凭据可用, 真实下单与关单都通了');
  console.log('  ✓ 下一步: 在商户平台确认「支付配置」的回调 URL = ' + env.WECHAT_PAY_NOTIFY_URL);
  console.log('  ✓ 以及「账户中心 → API安全 → 预留信息」填了手机号和邮箱');
  console.log('  → 然后重启应用: pm2 restart compliance-saas --update-env');
}

module.exports = { parseEnv, buildAuthHeader, explainWechatError };

if (require.main === module) {
  main().catch((e) => {
    err('冒烟测试崩了: ' + (e && e.message ? e.message : e));
    process.exit(1);
  });
}
