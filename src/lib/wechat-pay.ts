// =====================================================
// 微信支付 V3 - 逐年订阅
//
// 流程:
// 1. 客户端调用 /api/billing/subscribe -> 拿到 prepay_id + 支付二维码
// 2. 用户扫码完成支付
// 3. 微信回调 /api/wechat/pay/notify
// 4. 我们校验签名后激活订阅
//
// 三种模式:
// - mock 模式: 必须**显式**设 ALLOW_MOCK_INTEGRATIONS=1 且 NODE_ENV != production,
//   返回伪造 prepay_id (仅本地开发用; 生产环境已强制关闭, 见 mock-gate.ts)
// - Native 扫码: 拿到 code_url, 前端生成二维码
// - JSAPI/小程序: 拿到 prepay_id, 前端调起支付
//
// 部署: 把商户证书放 ./certs/, .env 填 WECHAT_PAY_* 即可
// ⚠ 2026-10-25: 「没配商户号就自动进 mock」的老逻辑已删除。
// =====================================================

import crypto from 'node:crypto';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { mockAllowed } from './mock-gate';
import { verifyNotifySignature, verifyWechatResponseSignature } from './wechat-notify';
import { mapWechatOrderQuery } from './payment-reconcile';
import {
  evaluatePaymentCapability,
  isVerifyMaterialPem,
  privateKeyPresent,
  resolveCertPaths,
  verifyMaterialPresent,
} from './payment-capability';

export type CreateOrderInput = {
  orderNo: string;
  description: string;
  amountCents: number;
  openid?: string; // 小程序/公众号必填
  attach?: string; // 自定义数据, 回调原样返回(userId:subId)
};

export type CreateOrderResult = {
  prepayId: string;
  payParams: {
    appId: string;
    timeStamp: string;
    nonceStr: string;
    package: string;
    signType: 'RSA';
    paySign: string;
  };
  qrCode?: string; // NATIVE 时返回 code_url
};

// =====================================================
// Mock 模式判定
// =====================================================
// ⚠⚠ 2026-10-25 收紧(此前是个正在被利用的大洞):
//
//   旧逻辑: 只要没配 WECHAT_PAY_MCH_ID / API_V3_KEY 就**自动**进 mock 模式。
//   后果是生产环境(还没做微信商户认证, 恰恰就是没配)默认就在 mock:
//     1. 下单返回假 prepay_id + 假二维码, 用户扫码永远付不了款;
//     2. notify 的 mock 分支接受任意构造的回调, 可直接激活付费订阅;
//     3. 微信登录 code2Session 的 mock 分支让 openid 完全由攻击者控制,
//        可以无限造号, 每个号白送一份全模块试用。
//   实测当时生产 152.136.101.56 三条路径全是通的。
//
// 现在改成: mock 必须**显式**打开 (ALLOW_MOCK_PAYMENTS=1),
//   并且 NODE_ENV=production 时一律禁止 —— 生产环境没有任何开关能打开它。
// =====================================================
export function isMockMode(): boolean {
  return mockAllowed();
}

/**
 * 生产环境是否已完成微信支付配置
 *
 * ⚠ 2026-12-08 第三十七版: 判据**搬到了** src/lib/payment-capability.ts 的
 *   evaluatePaymentCapability() —— 以前这里自己写了一套判据, 定价页那边
 *   又写了另一套, 两边迟早漂移(页说能付、接口说不能付就是这种漂移的后果)。
 *   现在两边共用同一个纯函数, 守卫会交叉校验。
 */
export function isPaymentConfigured(): boolean {
  // ⚠ 验签材料也必须在, 原因很实在:
  //   少了它 → 用户能下单、能付钱, 但回调验签过不了 → **付了钱订阅不开通**。
  //   所以在**下单前**就挡住, 比收了钱再出问题强得多。
  //   (判据与 loadVerifyMaterials() 一致: 文件里真有 PEM 头才算数)
  //   ⚠ 2026-12-12 第四十六版: 验签材料可以是**平台证书**, 也可以是**微信支付公钥**
  //     (本商户号走公钥模式 —— 旧代码只认证书, 公钥会被丢掉 → 回调永远 401)
  const paths = resolveCertPaths();
  return (
    evaluatePaymentCapability({
      mchId: process.env.WECHAT_PAY_MCH_ID,
      apiV3Key: process.env.WECHAT_PAY_API_V3_KEY,
      mpAppId: process.env.WECHAT_MP_APP_ID,
      certSerial: process.env.WECHAT_PAY_CERT_SERIAL,
      privateKeyExists: privateKeyPresent(paths),
      verifyMaterialExists: verifyMaterialPresent(paths),
    }).capability === 'ready'
  );
}

/**
 * 下单前检查支付通道是否就绪
 * 没就绪就明确报错, 而不是悄悄退回 mock 模式给用户一个扫不了的假二维码。
 */
export function assertPaymentReady(): void {
  if (isMockMode() || isPaymentConfigured()) return;
  throw new Error(
    'WECHAT_PAY_NOT_CONFIGURED: 微信支付通道尚未开通。请在腾讯云配置 WECHAT_PAY_MCH_ID / WECHAT_PAY_API_V3_KEY / WECHAT_PAY_CERT_SERIAL / WECHAT_MP_APP_ID 与商户 API 证书(及平台证书或微信支付公钥)后重试。',
  );
}

// =====================================================
// 证书加载(从文件)
// =====================================================
function loadPrivateKey(): string {
  const p = process.env.WECHAT_PAY_KEY_PATH ?? './certs/apiclient_key.pem';
  const full = path.resolve(process.cwd(), p);
  if (!existsSync(full)) {
    throw new Error(
      `私钥未找到: ${full}\n请到微信支付商户平台 → API安全 → 申请API证书, 下载并放到该路径。`,
    );
  }
  return readFileSync(full, 'utf8');
}

function loadCertSerial(): string {
  // 商户 API 证书序列号: 在商户平台申请后会有
  return process.env.WECHAT_PAY_CERT_SERIAL ?? '';
}

/**
 * 读取**验签材料**(回调/查单应答验签用)
 *
 * ⚠ 它和「商户 API 证书」是两回事, 别搞混:
 *   - apiclient_key.pem / apiclient_cert.pem = **你的**商户证书(请求时签名用)
 *   - platform_cert.pem                      = **微信支付平台**的证书(平台证书模式验签用)
 *   - wechatpay_public_key.pem               = **微信支付公钥**(公钥模式验签用)
 *   拿商户证书去验回调的签名 → 永远验不过。
 *
 * ⚠ 2026-12-12 第四十六版: 两种验签模式**同时支持**
 *   微信官方: 「同一商户号的平台证书与微信支付公钥作用相同…长期使用时应择一
 *   作为验签模式; 切换期间允许并存, 但必须按 Wechatpay-Serial 同时兼容两种模式」。
 *   本商户号(1005562681)走的是**公钥模式**(商户平台「当前验证模式: 公钥」),
 *   文件形态是 `BEGIN PUBLIC KEY`(SPKI 裸公钥), 不是 `BEGIN CERTIFICATE`。
 *   ⚠ 旧代码只认 `BEGIN CERTIFICATE` → 公钥被**直接丢掉** → 验签列表为空
 *     → 回调一律 401 → **付了钱订阅不开通**, 而单测因为绕过了这里照样全绿。
 */
export function loadVerifyMaterial(): string {
  const materials = loadVerifyMaterials();
  if (materials.length === 0) {
    throw new Error(
      `微信支付验签材料未找到: ${verifyMaterialLocations().join(' 或 ')}\n` +
        '两种模式任选一种(按商户平台「账户中心 → API安全」显示的验证模式):\n' +
        '  · 平台证书模式: 账户中心 → API安全 → 平台证书 → 下载 platform_cert.pem\n' +
        '  · 公钥模式(本商户号): 账户中心 → API安全 → 微信支付公钥 → 管理公钥 → 下载公钥, 存成 wechatpay_public_key.pem\n' +
        '(回调验签要用它; 没有它用户付了钱订阅开不了通, 所以下单前就会挡住)',
    );
  }
  return materials[0];
}

/**
 * 读出**全部**验签材料
 *
 * ⚠ 为什么是「列表」而不是一张:
 *   平台证书会**轮换** —— 微信会提前签发新证书, 新旧证书有一段并存期,
 *   而回调里的 Wechatpay-Serial 可能指向任意一张。
 *   只留一张的话, 微信一切换证书, 我们的验签就全挂 → **用户付了钱订阅开不了通**。
 *   所以: certs/platform_cert/ 目录下每张 .pem 都留着, 回调逐张试, 命中哪张算哪张。
 *   公钥模式下则把公钥也放进同一个列表(逐份试)。
 */
export function loadVerifyMaterials(): string[] {
  const out: string[] = [];
  for (const loc of verifyMaterialLocations()) {
    const full = path.resolve(process.cwd(), loc);
    if (!existsSync(full)) continue;
    try {
      if (statSync(full).isDirectory()) {
        for (const name of readdirSync(full)) {
          if (!/\.pem$/i.test(name)) continue;
          const p = path.join(full, name);
          const pem = readFileSync(p, 'utf8');
          // ⚠ 两种形态都收: X.509 平台证书 或 SPKI 微信支付公钥
          if (isVerifyMaterialPem(pem)) out.push(pem);
        }
      } else {
        const pem = readFileSync(full, 'utf8');
        if (isVerifyMaterialPem(pem)) out.push(pem);
      }
    } catch {
      // 读不了就跳过, 后面统一用「一张都没读到」来报错
    }
  }
  return out;
}

/** 验签材料的候选位置(按优先级) */
function verifyMaterialLocations(): string[] {
  const dir = process.env.WECHAT_PAY_PLATFORM_CERT_DIR ?? './certs/platform_cert';
  const file = process.env.WECHAT_PAY_PLATFORM_CERT_PATH ?? './certs/platform_cert.pem';
  const pub = process.env.WECHAT_PAY_PUBLIC_KEY_PATH ?? './certs/wechatpay_public_key.pem';
  return [file, dir, pub];
}

/** 验签材料在不在(下单前检查用) */
export function verifyMaterialExists(): boolean {
  // ⚠ 2026-12-08 第三十七版: 与 payment-capability.ts 共用同一判据,
  //   免得「页面说通了、接口说没通」这种口径漂移。
  return verifyMaterialPresent(resolveCertPaths());
}

// =====================================================
// 签名 / 验签
// =====================================================
function rsaSign(message: string, privateKey: string): string {
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(message);
  return sign.sign(privateKey, 'base64');
}

/**
 * 验签微信回调
 *
 * ⚠ 实现已移到 src/lib/wechat-notify.ts —— 那是个**零依赖纯模块**,
 *   单测能直接覆盖(本机没有 PostgreSQL, 带 prisma 的模块测不了)。
 *   这里保留转发, 免得改坏已有调用方。
 */
export function verifyWechatSign(
  timestamp: string,
  nonce: string,
  body: string,
  signature: string,
  publicKey: string,
): boolean {
  return verifyNotifySignature({
    timestamp,
    nonce,
    body,
    signature,
    platformCertPem: publicKey,
  });
}

function generateAuthToken(method: string, url: string, body: string): string {
  const mchId = process.env.WECHAT_PAY_MCH_ID!;
  const serialNo = loadCertSerial();
  const privateKey = loadPrivateKey();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonceStr = crypto.randomBytes(16).toString('hex');
  const message = `${method}\n${url}\n${timestamp}\n${nonceStr}\n${body}\n`;
  const signature = rsaSign(message, privateKey);
  return `WECHATPAY2-SHA256-RSA2048 mchid="${mchId}",nonce_str="${nonceStr}",signature="${signature}",timestamp="${timestamp}",serial_no="${serialNo}"`;
}

// =====================================================
// 1. NATIVE 下单(PC 网站扫码)
// =====================================================
export async function createWechatOrder(
  input: CreateOrderInput,
): Promise<CreateOrderResult> {
  if (isMockMode()) {
    return mockCreateOrder(input);
  }
  assertPaymentReady();
  const url = 'https://api.mch.weixin.qq.com/v3/pay/transactions/native';
  const body = {
    appid: process.env.WECHAT_MP_APP_ID,
    mchid: process.env.WECHAT_PAY_MCH_ID,
    description: input.description,
    out_trade_no: input.orderNo,
    notify_url: process.env.WECHAT_PAY_NOTIFY_URL!,
    amount: {
      total: input.amountCents,
      currency: process.env.PRICE_CURRENCY ?? 'CNY',
    },
    attach: input.attach,
  };
  const token = generateAuthToken('POST', url, JSON.stringify(body));
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token,
      'User-Agent': 'compliance-saas/0.1',
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`wechat pay native error: ${resp.status} ${errText}`);
  }
  const data = (await resp.json()) as { prepay_id: string; code_url: string };
  return {
    prepayId: data.prepay_id,
    qrCode: data.code_url,
    payParams: {
      appId: process.env.WECHAT_MP_APP_ID!,
      timeStamp: String(Math.floor(Date.now() / 1000)),
      nonceStr: crypto.randomBytes(16).toString('hex'),
      package: `prepay_id=${data.prepay_id}`,
      signType: 'RSA',
      paySign: '', // NATIVE 不需要, 客户端只是渲染二维码
    },
  };
}

// =====================================================
// 2. JSAPI 下单(公众号 / 小程序内支付)
// =====================================================
export async function createJsapiOrder(
  input: CreateOrderInput & { openid: string },
): Promise<CreateOrderResult> {
  if (isMockMode()) {
    return mockCreateOrder(input);
  }
  assertPaymentReady();
  const url = 'https://api.mch.weixin.qq.com/v3/pay/transactions/jsapi';
  const body = {
    appid: process.env.WECHAT_MP_APP_ID,
    mchid: process.env.WECHAT_PAY_MCH_ID,
    description: input.description,
    out_trade_no: input.orderNo,
    notify_url: process.env.WECHAT_PAY_NOTIFY_URL!,
    amount: {
      total: input.amountCents,
      currency: process.env.PRICE_CURRENCY ?? 'CNY',
    },
    payer: { openid: input.openid },
    attach: input.attach,
  };
  const token = generateAuthToken('POST', url, JSON.stringify(body));
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token,
      'User-Agent': 'compliance-saas/0.1',
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`wechat pay jsapi error: ${resp.status} ${errText}`);
  }
  const data = (await resp.json()) as { prepay_id: string };
  // JSAPI 需要前端用 chooseWXPay / RequestPayment 唤起, 这里生成 paySign
  const paySign = generateJsapiPaySign(data.prepay_id);
  return {
    prepayId: data.prepay_id,
    payParams: {
      appId: process.env.WECHAT_MP_APP_ID!,
      timeStamp: paySign.timeStamp,
      nonceStr: paySign.nonceStr,
      package: `prepay_id=${data.prepay_id}`,
      signType: 'RSA',
      paySign: paySign.paySign,
    },
  };
}

function generateJsapiPaySign(prepayId: string) {
  const timeStamp = String(Math.floor(Date.now() / 1000));
  const nonceStr = crypto.randomBytes(16).toString('hex');
  const message = `${process.env.WECHAT_MP_APP_ID}\n${timeStamp}\n${nonceStr}\nprepay_id=${prepayId}\n`;
  const paySign = rsaSign(message, loadPrivateKey());
  return { timeStamp, nonceStr, paySign };
}

// =====================================================
// 3. 订单查询
// =====================================================
export type OrderQueryResult = {
  outTradeNo: string;
  transactionId: string;
  tradeState: 'SUCCESS' | 'REFUND' | 'NOTPAY' | 'CLOSED' | 'REVOKED' | 'USERPAYING' | 'PAYERROR';
  amount: { total: number; payerTotal: number };
  attach: string;
  /** 支付成功时刻(ISO); 拿不到就是 null */
  successTime?: string | null;
};

export async function queryWechatOrder(outTradeNo: string): Promise<OrderQueryResult> {
  if (isMockMode()) {
    return {
      outTradeNo,
      transactionId: `mock_tx_${outTradeNo}`,
      tradeState: 'SUCCESS',
      amount: { total: 99800, payerTotal: 99800 },
      attach: '',
      successTime: null,
    };
  }
  const url = `https://api.mch.weixin.qq.com/v3/pay/transactions/out-trade-no/${outTradeNo}?mchid=${process.env.WECHAT_PAY_MCH_ID}`;
  const token = generateAuthToken('GET', url, '');
  const resp = await fetch(url, {
    headers: { Authorization: token, 'User-Agent': 'compliance-saas/0.1' },
  });
  // ⚠ 2026-12-12 第四十六版: 先拿**原文**, 验签通过再解析。
  //   以前直接 resp.json() —— 微信应答的签名**根本没验**。
  const raw = await resp.text();
  if (!resp.ok) {
    // ⚠ 把响应体也带上: 微信查单失败的错误码与原文全在里面,
    //   只报状态码的话排查只能靠猜(2026-11-21 加)。
    throw new Error(`wechat order query error: ${resp.status} ${raw.slice(0, 300)}`);
  }
  // ⚠ 失败即拒: 应答验不过 = 不能确认这笔单到底付了没 → 不开通。
  //   (错误应答不验 —— 那只用来给人看错误码, 不涉及开通)
  const sig = verifyWechatResponseSignature({
    headers: {
      signature: resp.headers.get('Wechatpay-Signature'),
      timestamp: resp.headers.get('Wechatpay-Timestamp'),
      nonce: resp.headers.get('Wechatpay-Nonce'),
      serial: resp.headers.get('Wechatpay-Serial'),
    },
    rawBody: raw,
    verifyMaterials: loadVerifyMaterials(),
  });
  if (!sig.ok) {
    throw new Error(`wechat order query signature invalid: ${sig.detail ?? ''}`);
  }
  // ⚠⚠ 微信返回的是**下划线**字段名(out_trade_no / transaction_id / trade_state /
  //   success_time / amount.payer_total)。原来这里是 `resp.json() as OrderQueryResult` ——
  //   TypeScript 的 as 只是**编译期**断言, 运行时字段名一个都不会变 →
  //   tradeState / transactionId 全是 undefined → **查单兜底静默失效**。
  //   现在显式映射(映射逻辑在 payment-reconcile.ts, 有单测覆盖真实报文形状)。
  const snap = mapWechatOrderQuery(JSON.parse(raw));
  return {
    outTradeNo: snap.outTradeNo || outTradeNo,
    transactionId: snap.transactionId,
    tradeState: snap.tradeState as OrderQueryResult['tradeState'],
    amount: { total: snap.totalCents, payerTotal: snap.payerTotalCents },
    attach: snap.attach,
    successTime: snap.successTime,
  };
}

// =====================================================
// 4. 关闭订单
// =====================================================
export async function closeWechatOrder(outTradeNo: string): Promise<void> {
  if (isMockMode()) return;
  const url = `https://api.mch.weixin.qq.com/v3/pay/transactions/out-trade-no/${outTradeNo}/close`;
  // ⚠ 2026-11-21 修: 关单接口**要求**请求体带 mchid, 且**签名用的 body 必须与实际发出的字节完全一致**。
  //   原来这里签名用空串、请求也不带 body → 微信必然回 PARAM_ERROR(关不掉单)。
  //   这个函数之前没人调用(死代码), 一旦被用上就会踩; 冒烟测试脚本也复用同一套签名逻辑。
  const body = JSON.stringify({ mchid: process.env.WECHAT_PAY_MCH_ID });
  const token = generateAuthToken('POST', url, body);
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
      'User-Agent': 'compliance-saas/0.1',
    },
    body,
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(`wechat order close error: ${resp.status} ${detail.slice(0, 300)}`);
  }
}

// =====================================================
// 5. 退款(预留)
// =====================================================
export async function refundWechatOrder(opts: {
  outTradeNo: string;
  outRefundNo: string;
  reason: string;
  amountCents: number;
  totalCents: number;
}): Promise<{ refundId: string }> {
  if (isMockMode()) {
    return { refundId: `mock_refund_${opts.outRefundNo}` };
  }
  const url = 'https://api.mch.weixin.qq.com/v3/refund/domestic/refunds';
  const body = {
    out_trade_no: opts.outTradeNo,
    out_refund_no: opts.outRefundNo,
    reason: opts.reason,
    amount: {
      refund: opts.amountCents,
      total: opts.totalCents,
      currency: process.env.PRICE_CURRENCY ?? 'CNY',
    },
  };
  const token = generateAuthToken('POST', url, JSON.stringify(body));
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token,
      'User-Agent': 'compliance-saas/0.1',
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(`wechat refund error: ${resp.status} ${detail.slice(0, 300)}`);
  }
  // ⚠ 微信返回的是**下划线**字段名 refund_id, 这里显式映射成驼峰 refundId ——
  //   跟 queryWechatOrder 里的 mapWechatOrderQuery 是同一条规矩:
  //   外部 JSON 一律显式映射, 不用 `as` 断言(那是编译期的, 运行时字段名一个都不会变)。
  const raw = (await resp.json()) as { refund_id?: string };
  return { refundId: raw.refund_id ?? '' };
}

// =====================================================
// 6. 回调解析 + 验签
// =====================================================
export type WechatNotifyPayload = {
  out_trade_no: string;
  transaction_id: string;
  amount: { total: number; payer_total: number };
  attach: string;
  success: boolean;
};

/**
 * 验签并解密回调
 * 微信 v3 回调是 AES-256-GCM 加密的, 需要用 APIv3 密钥解密
 * 这里简化为只解析, 生产请用 wechatpay-axios-plugin 或自实现解密
 */
export function parseNotify(rawBody: string): WechatNotifyPayload {
  if (rawBody.trim().startsWith('{')) {
    return JSON.parse(rawBody) as WechatNotifyPayload;
  }
  const get = (tag: string) => {
    const m = rawBody.match(new RegExp(`<${tag}>(.*?)</${tag}>`));
    return m ? m[1] : '';
  };
  return {
    out_trade_no: get('out_trade_no'),
    transaction_id: get('transaction_id'),
    amount: { total: Number(get('total_fee')), payer_total: Number(get('cash_fee')) },
    attach: get('attach'),
    success: get('result_code') === 'SUCCESS' && get('return_code') === 'SUCCESS',
  };
}

// =====================================================
// Mock 模式(开发用)
// =====================================================
function mockCreateOrder(input: CreateOrderInput): CreateOrderResult {
  const prepayId = `mock_prepay_${input.orderNo}`;
  return {
    prepayId,
    payParams: {
      appId: 'mock-app',
      timeStamp: String(Math.floor(Date.now() / 1000)),
      nonceStr: crypto.randomBytes(16).toString('hex'),
      package: `prepay_id=${prepayId}`,
      signType: 'RSA',
      paySign: 'mock-signature',
    },
    qrCode: `weixin://wxpay/bizpayurl?pr=mock_${input.orderNo}`,
  };
}

export const __test__ = { isMockMode, loadPrivateKey, generateAuthToken };
