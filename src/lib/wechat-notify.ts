// =====================================================
// 微信支付 V3 回调校验 (纯逻辑, 零依赖)
// =====================================================
// 为什么单独拆一个文件:
//   这个模块被 **单测直接覆盖**, 而且**不依赖 prisma / 不读文件**,
//   所以本机没有 PostgreSQL 也能测。
//   验签是「钱能不能正确开通」的最后一道闸门 —— 必须有测试, 不能靠肉眼读代码。
//
// 四道校验, 缺一不可:
//   1. 验签      —— 确认回调真的来自微信支付(用**微信支付平台证书**公钥)
//   2. 时间戳新鲜度 —— 5 分钟之外的回调一律拒(防重放)
//   3. 解密      —— AES-256-GCM, 用商户自己的 APIv3 密钥
//   4. 金额比对  —— 回调金额必须等于下单时写进库的应付金额
//
// ⚠ 关于「不用验签行不行」:
//   即使不验签, 解密用的 AES-256-GCM 的 auth tag 其实也挡住了伪造
//   (没有 APIv3 密钥就构造不出能解密的密文)。
//   但那只是**碰巧**挡住了 —— APIv3 密钥泄露时就没有第二道防线了,
//   而微信官方规范要求验签。所以这里**失败即拒**(fail closed), 不做「验签失败也放行」。
// =====================================================
import crypto from 'node:crypto';

/** 回调时间戳允许的最大偏差(秒) —— 微信侧建议 5 分钟 */
export const NOTIFY_MAX_SKEW_SEC = 300;

/**
 * 构造待签名串
 *
 * ⚠ 必须**原样**使用收到的 raw body:
 *   微信签的是「一个字节都不改的原始报文」, 我们做过任何 JSON 解析再序列化都会导致验签失败。
 */
export function buildNotifySignMessage(
  timestamp: string,
  nonce: string,
  body: string,
): string {
  return `${timestamp}\n${nonce}\n${body}\n`;
}

/**
 * 用微信支付平台证书公钥验签
 *
 * @param platformCertPem 微信支付平台证书 PEM(商户平台 → 账户中心 → API安全 → 平台证书)
 */
export function verifyNotifySignature(params: {
  timestamp: string;
  nonce: string;
  body: string;
  signature: string;
  platformCertPem: string;
}): boolean {
  const { timestamp, nonce, body, signature, platformCertPem } = params;
  if (!timestamp || !nonce || !body || !signature || !platformCertPem) return false;
  try {
    const pub = crypto.createPublicKey(platformCertPem);
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(buildNotifySignMessage(timestamp, nonce, body));
    return verifier.verify(pub, signature, 'base64');
  } catch {
    // 证书解析失败/格式不对 → 视为验签失败(失败即拒)
    return false;
  }
}

/**
 * 取出证书里的序列号(十六进制, 无冒号, 大写)
 *
 * 用途: 回调头里的 Wechatpay-Serial 说的是「我用哪张平台证书签的」。
 * 对不上本地证书 → 多半是平台证书**轮换**了(微信会提前签发新证书, 旧的还在过渡期)。
 * 这时不能一棍子打死说「伪造」—— 但也不能放行, 得靠签名本身来判。
 *
 * ⚠ 公钥模式返回 null: 裸公钥(SPKI)**没有序列号**可言,
 *   公钥模式下 Wechatpay-Serial 带的是「微信支付公钥 ID」(`PUB_KEY_ID_…`)。
 */
export function readCertSerial(pem: string): string | null {
  try {
    const x = new crypto.X509Certificate(pem);
    return x.serialNumber.replace(/:/g, '').toUpperCase();
  } catch {
    return null;
  }
}

/** 这段 PEM 是不是**微信支付公钥**(SPKI 裸公钥) */
export function isWechatpayPublicKeyPem(pem: string): boolean {
  return String(pem ?? '').includes('BEGIN PUBLIC KEY');
}

/** 微信支付公钥 ID 的前缀(公钥模式下 Wechatpay-Serial 带的就是它) */
export const WECHATPAY_PUBLIC_KEY_ID_PREFIX = 'PUB_KEY_ID_';

/**
 * 时间戳新鲜度检查
 *
 * @param nowMs 当前时间(毫秒), 可注入以便测试
 * @param maxSkewSec 允许的最大偏差(秒)
 */
export function isTimestampFresh(
  timestamp: string,
  nowMs: number = Date.now(),
  maxSkewSec: number = NOTIFY_MAX_SKEW_SEC,
): boolean {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  const skew = Math.abs(Math.floor(nowMs / 1000) - ts);
  return skew <= maxSkewSec;
}

/**
 * 金额比对: 回调里的实付金额必须等于下单时写进库的应付金额
 *
 * ⚠ expectedCents 来自 Subscription.paidAmountCents
 *   (下单时按「套餐价 − 抵扣」算好后存进去的, 不是回调里自己说的)。
 *   两者不等 → 不开通, 宁可让人来问, 也不能开通错金额的套餐。
 */
export function notifyAmountMatches(
  expectedCents: number | null | undefined,
  paidCents: number | null | undefined,
): boolean {
  if (expectedCents == null || paidCents == null) return false;
  if (!Number.isFinite(Number(expectedCents)) || !Number.isFinite(Number(paidCents))) return false;
  return Number(expectedCents) === Number(paidCents);
}

/**
 * 验签**微信的应答**(查单 / 退款等接口的响应)
 *
 * ⚠ 2026-12-12 第四十六版新增: 以前查单直接 `resp.json()`, **没验应答的签名**。
 *   应答与回调用**同一套**签名规则(头里的 timestamp/nonce + 原文),
 *   所以这里可以复用 verifyNotifySignature。
 *
 * ⚠ 为什么只在 2xx 上用:
 *   我们**要据此开通权益**的是 2xx 应答 → 必须验(失败即拒);
 *   错误应答(4xx/5xx)只用来给人看错误码, 验不过也只是报错信息不可信,
 *   不涉及开通 → 不验, 免得把「微信的报错」变成「我们的报错」, 看不出真实原因。
 */
export function verifyWechatResponseSignature(params: {
  headers: NotifyHeaders;
  rawBody: string;
  verifyMaterials: string[];
}): { ok: boolean; detail?: string } {
  const { headers, rawBody, verifyMaterials } = params;
  const signature = headers.signature ?? '';
  const timestamp = headers.timestamp ?? '';
  const nonce = headers.nonce ?? '';
  if (!signature || !timestamp || !nonce) {
    return { ok: false, detail: '应答缺少 Wechatpay-Signature / Timestamp / Nonce' };
  }
  if (!Array.isArray(verifyMaterials) || verifyMaterials.length === 0) {
    return { ok: false, detail: '服务器上没有验签材料(平台证书或微信支付公钥), 无法验应答' };
  }
  for (const pem of verifyMaterials) {
    if (
      verifyNotifySignature({
        timestamp,
        nonce,
        body: rawBody,
        signature,
        platformCertPem: pem,
      })
    ) {
      return { ok: true };
    }
  }
  return { ok: false, detail: '应答签名校验不通过' };
}

// =====================================================
// 解密 + 整条回调的判定
// =====================================================

/**
 * AES-256-GCM 解密 resource
 *
 * 微信 V3 的回调体是密文: base64( authTag(16) + 密文 ), 密钥是商户自己设的 APIv3 密钥(32 位)。
 */
export function decryptResource(params: {
  ciphertext: string;
  associatedData: string;
  nonce: string;
  apiV3Key: string;
}): string {
  const key = Buffer.from(params.apiV3Key, 'utf8');
  if (key.length !== 32) {
    throw new Error(`APIv3 密钥必须是 32 位, 现在是 ${key.length} 位`);
  }
  const buf = Buffer.from(params.ciphertext, 'base64');
  if (buf.length <= 16) {
    throw new Error('密文长度异常(比 auth tag 还短)');
  }
  const authTag = buf.subarray(buf.length - 16);
  const data = buf.subarray(0, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, params.nonce);
  decipher.setAuthTag(authTag);
  decipher.setAAD(Buffer.from(params.associatedData, 'utf8'));
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/** 回调头(微信 V3) */
export type NotifyHeaders = {
  signature?: string | null;
  timestamp?: string | null;
  nonce?: string | null;
  serial?: string | null;
};

/** 解密后的交易数据 */
export type DecryptedNotify = {
  out_trade_no?: string;
  transaction_id?: string;
  trade_state?: string;
  amount?: { total?: number; payer_total?: number };
  attach?: string;
};

/**
 * 解密后的退款数据(微信 V3 退款结果通知的 resource)
 *
 * ⚠ 关键点: 退款通知的 resource 里**同样有 out_trade_no 和 transaction_id**
 *   (微信给的是原订单信息 + 退款信息)。所以「有没有 out_trade_no」
 *   **分不出**这是支付通知还是退款通知 —— 必须看信封的 event_type。
 */
export type DecryptedRefund = {
  out_trade_no?: string;
  transaction_id?: string;
  out_refund_no?: string;
  refund_id?: string;
  refund_status?: string;
  amount?: { total?: number; refund?: number; payer_total?: number; payer_refund?: number };
};

export type NotifyFailReason =
  | 'missing_headers'
  | 'stale_timestamp'
  | 'bad_signature'
  | 'bad_envelope'
  | 'decrypt_failed'
  | 'bad_payload';

export type NotifyDecision =
  /** 验签通过, 是一笔交易通知 */
  | { ok: true; kind: 'transaction'; data: DecryptedNotify; detail?: string }
  /**
   * 验签通过, 是一笔**退款**通知
   *
   * ⚠ 2026-11-21 补: 以前退款通知会被判成 'ignored' —— 确认收到就完事,
   *   订阅状态一动不动。用户退了钱, 平台照旧给年包, 一年白送。
   *   现在单独分流, 由调用方去收回权益(见 subscription-refund.ts)。
   */
  | { ok: true; kind: 'refund'; data: DecryptedRefund; detail?: string }
  /** 验签通过, 但不是交易通知(未知事件类型等) —— 确认收到即可, 不开通 */
  | { ok: true; kind: 'ignored'; detail: string }
  /** 一律拒绝(失败即拒) */
  | { ok: false; reason: NotifyFailReason; detail?: string };

/**
 * 判定一条微信支付回调
 *
 * ⚠ 顺序是刻意的:
 *   缺头 → 时间戳 → 验签 → 解密 → 解析
 *   验签在解密**之前**: 先用公开信息把假请求挡掉, 别让陌生请求消耗解密开销。
 *
 * @param verifyMaterials 验签材料 PEM 列表(平台证书 X.509 与/或微信支付公钥 SPKI,
 *                        轮换期与切换期会并存) —— 两种都收, 逐份试
 * @param publicKeyId     微信支付公钥 ID(可选, 形如 `PUB_KEY_ID_…`)。
 *                        配了才能第一时间发现「微信换公钥了」; 不配也能跑
 *                        (验签靠签名本身, 不靠 serial 放行)
 */
export function evaluateNotify(params: {
  headers: NotifyHeaders;
  rawBody: string;
  verifyMaterials: string[];
  apiV3Key: string;
  publicKeyId?: string | null;
  nowMs?: number;
}): NotifyDecision {
  const { headers, rawBody, verifyMaterials, apiV3Key } = params;
  const nowMs = params.nowMs ?? Date.now();

  const signature = headers.signature ?? '';
  const timestamp = headers.timestamp ?? '';
  const nonce = headers.nonce ?? '';
  const serial = (headers.serial ?? '').replace(/:/g, '').toUpperCase();

  if (!signature || !timestamp || !nonce) {
    return {
      ok: false,
      reason: 'missing_headers',
      detail: 'Wechatpay-Signature / Timestamp / Nonce 缺一个',
    };
  }

  if (!isTimestampFresh(timestamp, nowMs)) {
    return {
      ok: false,
      reason: 'stale_timestamp',
      detail: `时间戳偏差超过 ${NOTIFY_MAX_SKEW_SEC} 秒(可能是重放, 也可能是服务器时钟不准)`,
    };
  }

  if (!Array.isArray(verifyMaterials) || verifyMaterials.length === 0) {
    return {
      ok: false,
      reason: 'bad_signature',
      detail: '服务器上没有微信支付验签材料(平台证书或微信支付公钥), 无法验签',
    };
  }

  // 逐张试: 平台证书轮换期新旧并存, 命中哪张算哪张
  let signed = false;
  for (const pem of verifyMaterials) {
    if (
      verifyNotifySignature({
        timestamp,
        nonce,
        body: rawBody,
        signature,
        platformCertPem: pem,
      })
    ) {
      signed = true;
      break;
    }
  }
  if (!signed) {
    return { ok: false, reason: 'bad_signature', detail: '签名校验不通过' };
  }

  // 验签过了, 但序列号对不上本地材料 → 多半是材料轮换了, 记一笔方便排查
  //
  // ⚠ 2026-12-12 第四十六版: **公钥模式下不能这么判**。
  //   公钥模式下 Wechatpay-Serial 带的是「微信支付公钥 ID」(`PUB_KEY_ID_…`),
  //   而裸公钥(SPKI)**没有序列号** → 旧逻辑每条回调都会多一句
  //   「平台证书可能已轮换」的**误导提示**(其实什么都没轮换)。
  //   公钥模式改为比对 WECHAT_PAY_PUBLIC_KEY_ID(配了才比; 没配就不比 ——
  //   验签已经靠签名本身过了, 不靠 serial 放行)。
  let serialNote = '';
  if (serial) {
    if (serial.startsWith(WECHATPAY_PUBLIC_KEY_ID_PREFIX)) {
      const expectPubId = (params.publicKeyId ?? '').trim().toUpperCase();
      if (expectPubId && expectPubId !== serial) {
        serialNote = `; 提示: 回调的公钥 ID ${serial} 与配置的 WECHAT_PAY_PUBLIC_KEY_ID 不一致(微信可能换了公钥)`;
      }
    } else {
      const known = verifyMaterials.some((pem) => readCertSerial(pem) === serial);
      if (!known) {
        serialNote = `; 提示: 回调序列号 ${serial} 与本地平台证书都不匹配(平台证书可能已轮换, 需重新下载)`;
      }
    }
  }

  let envelope: {
    event_type?: string;
    resource?: { ciphertext?: string; associated_data?: string; nonce?: string };
  };
  try {
    envelope = JSON.parse(rawBody);
  } catch {
    return { ok: false, reason: 'bad_envelope', detail: '请求体不是合法 JSON' };
  }
  const res = envelope?.resource;
  if (!res || typeof res.ciphertext !== 'string' || res.ciphertext.length === 0) {
    return { ok: false, reason: 'bad_envelope', detail: '缺少 resource.ciphertext' };
  }

  let plain: string;
  try {
    plain = decryptResource({
      ciphertext: res.ciphertext,
      associatedData: typeof res.associated_data === 'string' ? res.associated_data : '',
      nonce: typeof res.nonce === 'string' ? res.nonce : '',
      apiV3Key,
    });
  } catch (e) {
    return {
      ok: false,
      reason: 'decrypt_failed',
      detail: e instanceof Error ? e.message : String(e),
    };
  }

  let data: DecryptedNotify & Partial<DecryptedRefund>;
  try {
    data = JSON.parse(plain) as DecryptedNotify & Partial<DecryptedRefund>;
  } catch {
    return { ok: false, reason: 'bad_payload', detail: '解密后的内容不是 JSON' };
  }
  if (!data || typeof data !== 'object') {
    return { ok: false, reason: 'bad_payload', detail: '解密后的内容不是对象' };
  }

  // ===== 事件类型分流 (2026-11-21 补) =====
  // ⚠ 为什么必须分:
  //   微信 V3 的**退款结果通知**会打到**同一个** notify 地址, 而且解密后的 resource
  //   里**同样带 out_trade_no / transaction_id** —— 只看「有没有 out_trade_no」
  //   是分不出来的。之前这里正好只判 out_trade_no, 于是退款通知被当成支付通知,
  //   走的是「开通订阅」那套逻辑 —— 用户退了钱, 平台反而给他续期/开通。
  //   这不是理论风险: 退款通知真的会被投到同一个地址。
  //
  // 判定用**两个信号**, 任意一个命中就算退款(宁可多认成退款, 也不能把退款当支付):
  //   ① 信封的 event_type(微信会写 'REFUND' 或 'REFUND.SUCCESS')
  //   ② 载荷里带退款专属字段(out_refund_no / refund_id / refund_status)
  const eventType =
    typeof envelope.event_type === 'string' ? envelope.event_type.trim().toUpperCase() : '';
  const looksLikeRefund =
    eventType === 'REFUND' ||
    eventType.startsWith('REFUND.') ||
    data.refund_status != null ||
    data.out_refund_no != null ||
    data.refund_id != null;

  if (looksLikeRefund) {
    return {
      ok: true,
      kind: 'refund',
      data: data as DecryptedRefund,
      detail:
        `event_type=${eventType || '(未给)'}` +
        (data.refund_status ? ` refund_status=${data.refund_status}` : '') +
        (data.out_refund_no ? ` out_refund_no=${data.out_refund_no}` : ''),
    };
  }

  // 事件类型不认识(微信以后加了新类型) → 什么都不做(fail closed)。
  // ⚠ 不能默认当交易处理: 万一新类型也带 out_trade_no, 就会凭空开通一份年包。
  if (eventType && !eventType.startsWith('TRANSACTION')) {
    return { ok: true, kind: 'ignored', detail: `不认识的事件类型 event_type=${eventType}` };
  }

  // 交易状态不是 SUCCESS(比如 CLOSED) → 确认收到即可, 不开通
  if (data.trade_state && data.trade_state !== 'SUCCESS') {
    return { ok: true, kind: 'ignored', detail: `trade_state=${data.trade_state}` };
  }

  // 不是交易通知(没有 out_trade_no) → 确认收到即可, 不开通
  if (!data.out_trade_no) {
    return { ok: true, kind: 'ignored', detail: '不是交易通知(没有 out_trade_no)' };
  }

  return { ok: true, kind: 'transaction', data, detail: serialNote || undefined };
}
