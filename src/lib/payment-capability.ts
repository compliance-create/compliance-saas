// =====================================================
// 支付通道能力 (对外承诺的单一事实源)
// =====================================================
// 为什么要有这个文件:
//   定价页对照表里有一行「微信支付」。以前那行写死 `test={() => true}` ——
//   给所有档位都打勾, 但通道其实**根本没开通**。用户点进去必然撞到
//   503「支付通道尚未开通」→ 这就是对外承诺与事实不符(虚假宣传风险)。
//
//   ⚠ 2026-12-08 第三十七版: 那行改成**按真实配置**渲染 ——
//     通道通了 → 打勾; 没通 → 标「即将上线」(Row 的第三态)。
//     于是「通道一开通, 这一行自动变成真的」—— 注释里承诺了三年那句话
//     从今天起才**真的成立**, 而不是靠人记得回来改代码。
//
//   所以这里必须是**唯一**判定处:
//     · 定价页(对外说什么)
//     · 下单接口(能不能下)
//   两边必须用同一个口径, 否则就会出现「页面说能付, 接口说不能付」。
//
// ⚠ 为什么判定逻辑写成**纯函数**:
//   真值来自环境变量与证书文件, 但「怎么判定」本身必须能脱离 IO 被测。
//   所以拆成两层:
//     · evaluatePaymentCapability(输入) → 纯函数, 可被单测直接调用
//     · readPaymentCapability()         → 读真实 env/文件, 再喂给纯函数
//   这样守卫能「编译后真跑」真值, 而不是只能 grep 源码。
//
// ⚠ 为什么判定里**必须包含平台证书**:
//   只配了商户号和密钥但缺平台证书 → 用户能下单能付钱, 但回调验签过不了
//   → **付了钱订阅不开通**。所以缺证书时必须挡在下单前, 对外也必须说
//   「还没开通」, 不能只按商户号是否配置来打勾。
// =====================================================

/** 支付能力的两种状态 */
export type PaymentCapability = 'ready' | 'not_ready';

/** 判定所需的全部输入(全部由外部注入, 便于测试) */
export type PaymentCapabilityInput = {
  /** 微信支付商户号 */
  mchId?: string | null;
  /** APIv3 密钥 */
  apiV3Key?: string | null;
  /** 绑定的公众号/小程序 AppID */
  mpAppId?: string | null;
  /** 商户 API 证书序列号(40 位十六进制) */
  certSerial?: string | null;
  /** 商户 API 私钥文件是否就位 */
  privateKeyExists: boolean;
  /**
   * **验签材料**是否就位 —— 平台证书(平台证书模式)或微信支付公钥(公钥模式), 两者任一
   *
   * ⚠ 2026-12-12 第四十六版: 原来叫 `platformCertExists`, 只认平台证书。
   *   本商户号(1005562681)走的是**微信支付公钥**模式 —— 按旧判据,
   *   公钥放上去会被判成「缺验签材料」→ 通道永远 not_ready → 永远开不了。
   */
  verifyMaterialExists: boolean;
};

export type PaymentCapabilityResult = {
  /** 对外能不能说「支持微信支付」 */
  capability: PaymentCapability;
  /** 还差什么 —— 给日志看的具体原因(不是给用户看的) */
  missing: string[];
  /** 人能看懂的结论 */
  reason: string;
};

// =====================================================
// 凭据的**格式**判据
// =====================================================
// ⚠ 2026-12-12 第四十七版(生产实测踩出来的坑):
//   以前的判据是「非空 + 不是某一个占位符字面量」:
//     · 商户号只拦 `mock-mch-id` / `your-merchant-id`
//     · APIv3 密钥只拦 `your-32-char-api-v3-key`
//     · AppID 只拦 `mock-mp-app-id`
//   而生产 .env 里真正写的是 `mock-api-v3-key-32-bytes-long-1234`(34 位)——
//   **没被拦住**。后果: 生产只差 AppID 时通道会判成 ready →
//   定价页对外打勾「支持微信支付」→ 用户付款 → 回调拿错密钥解不开 →
//   **付了钱订阅不开通**。这套判据存在的意义被绕过去了。
//
//   所以改成**按格式判定**: 值必须长得像真的。
//   好处是占位符必然不合格式 —— 以后再换一种占位符写法也照样拦得住,
//   不需要每加一种占位符就来改一次白名单(那是必然会漏的路子)。
/** 商户号: 10 位数字 */
const MCH_ID_RE = /^[0-9]{10}$/;
/** APIv3 密钥: 32 位字母数字(微信官方: 由 32 个字母、数字组成) */
const API_V3_KEY_RE = /^[A-Za-z0-9]{32}$/;
/** AppID: wx 开头 */
const MP_APP_ID_RE = /^wx[0-9A-Za-z]{10,}$/;
/** 商户 API 证书序列号: 40 位十六进制 */
const CERT_SERIAL_RE = /^[0-9A-Fa-f]{40}$/;

/**
 * 判定支付通道是否真的可用 —— **纯函数**, 不碰 IO
 *
 * ⚠ 判定项缺一不可, 少一项就会出现「说能付但付不了」:
 *   1. 商户号     —— 没有它微信直接拒
 *   2. APIv3 密钥 —— 没有它回调解不开
 *   3. AppID      —— 没有它下单缺 appid 参数
 *   4. 证书序列号 —— 请求签名头里少了 serial_no, 微信会拒下单
 *   5. 商户私钥   —— 签不了名
 *   6. 验签材料   —— 平台证书或微信支付公钥; 回调验签过不了 → 付了钱不开通
 *
 * ⚠ 而且每一项都**按格式**判(不是「非空就算」)—— 见下面格式正则的注释。
 */
export function evaluatePaymentCapability(input: PaymentCapabilityInput): PaymentCapabilityResult {
  const missing: string[] = [];

  const mchId = (input.mchId ?? '').trim();
  const apiV3Key = (input.apiV3Key ?? '').trim();
  const mpAppId = (input.mpAppId ?? '').trim();
  const certSerial = (input.certSerial ?? '').trim();

  // ⚠ 每一项都**按格式**判, 不是「非空就算」:
  //   格式不对 = 微信会拒 / 回调解不开 = 付了钱不开通 → 必须挡在下单前。
  if (!MCH_ID_RE.test(mchId)) {
    missing.push('WECHAT_PAY_MCH_ID(商户号)');
  }
  if (!API_V3_KEY_RE.test(apiV3Key)) {
    missing.push('WECHAT_PAY_API_V3_KEY(密钥)');
  }
  if (!MP_APP_ID_RE.test(mpAppId)) {
    missing.push('WECHAT_MP_APP_ID(AppID)');
  }
  // 序列号必须是 40 位十六进制 —— 格式不对等于没有
  if (!CERT_SERIAL_RE.test(certSerial)) {
    missing.push('WECHAT_PAY_CERT_SERIAL(证书序列号)');
  }
  if (!input.privateKeyExists) {
    missing.push('商户私钥文件');
  }
  if (!input.verifyMaterialExists) {
    missing.push('微信支付验签材料(平台证书或微信支付公钥)');
  }

  if (missing.length === 0) {
    return { capability: 'ready', missing: [], reason: '支付通道已就绪' };
  }
  return {
    capability: 'not_ready',
    missing,
    reason: `支付通道未就绪, 还缺: ${missing.join('、')}`,
  };
}

/** 证书/公钥的候选位置(与 wechat-pay.ts 的读法一致) */
export type CertPaths = {
  /** 商户 API 私钥 */
  keyPath: string;
  /** 平台证书文件 */
  certPath: string;
  /** 平台证书目录(轮换期并存) */
  certDir: string;
  /**
   * 微信支付公钥文件(公钥模式)
   *
   * ⚠ 2026-12-12 第四十六版新增: 微信支付现在推荐「公钥模式」——
   *   验签材料是一份 SPKI 裸公钥(`BEGIN PUBLIC KEY`), 不是 X.509 证书
   *   (`BEGIN CERTIFICATE`)。本商户号走的就是公钥模式。
   */
  publicKeyPath: string;
};

/** 按环境变量解析证书路径 */
export function resolveCertPaths(env: NodeJS.ProcessEnv = process.env): CertPaths {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const path = require('node:path') as typeof import('node:path');
  return {
    keyPath: path.resolve(
      process.cwd(),
      env.WECHAT_PAY_KEY_PATH ?? './certs/apiclient_key.pem',
    ),
    certPath: path.resolve(
      process.cwd(),
      env.WECHAT_PAY_PLATFORM_CERT_PATH ?? './certs/platform_cert.pem',
    ),
    certDir: path.resolve(
      process.cwd(),
      env.WECHAT_PAY_PLATFORM_CERT_DIR ?? './certs/platform_cert',
    ),
    publicKeyPath: path.resolve(
      process.cwd(),
      env.WECHAT_PAY_PUBLIC_KEY_PATH ?? './certs/wechatpay_public_key.pem',
    ),
  };
}

/**
 * 这段 PEM 是不是一份**可用的验签材料**
 *
 * ⚠ 2026-12-12 第四十六版: 两种形态都算 ——
 *   · 平台证书模式: `BEGIN CERTIFICATE`(X.509)
 *   · 公钥模式:     `BEGIN PUBLIC KEY`(SPKI 裸公钥)
 *   微信官方文档: 「同一商户号的平台证书与微信支付公钥作用相同…长期使用时应择一
 *   作为验签模式; 切换期间允许并存, 但必须按 Wechatpay-Serial 同时兼容两种模式」。
 *   → 两种都收, 回调逐份试。
 *
 * ⚠ 判据是「文件里真的有 PEM 头」, 不是「文件存在」——
 *   空文件/占位文件存在但没内容, 回调一样验签失败 → 付了钱不开通。
 *   这条与 wechat-pay.ts 的 loadVerifyMaterials() 是同一套判据。
 */
export function isVerifyMaterialPem(pem: string): boolean {
  const text = String(pem ?? '');
  return text.includes('BEGIN CERTIFICATE') || text.includes('BEGIN PUBLIC KEY');
}

/**
 * 验签材料在不在(平台证书**或**微信支付公钥)
 *
 * ⚠ 这条与 wechat-pay.ts 的 loadVerifyMaterials() 是同一套判据。
 */
export function verifyMaterialPresent(paths: CertPaths): boolean {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  const hasPem = (p: string): boolean => {
    try {
      return isVerifyMaterialPem(fs.readFileSync(p, 'utf8'));
    } catch {
      return false;
    }
  };
  try {
    if (hasPem(paths.certPath)) return true;
    if (hasPem(paths.publicKeyPath)) return true;
    if (fs.existsSync(paths.certDir)) {
      for (const name of fs.readdirSync(paths.certDir)) {
        if (!/\.pem$/i.test(name)) continue;
        if (hasPem(path.join(paths.certDir, name))) return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/** 商户私钥在不在 */
export function privateKeyPresent(paths: CertPaths): boolean {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const fs = require('node:fs') as typeof import('node:fs');
  try {
    return fs.existsSync(paths.keyPath);
  } catch {
    return false;
  }
}

/**
 * 读真实环境下的支付能力
 *
 * ⚠ 与 src/lib/wechat-pay.ts 的 isPaymentConfigured() **必须同口径**:
 *   两者都调用 evaluatePaymentCapability() 这一个纯函数, 不各自写判据。
 *   守卫 (tests/unit/payment-claims.test.cjs) 会交叉校验, 一旦漂移就报红
 *   —— 避免出现「页面说能付、接口说不能付」。
 */
export function readPaymentCapability(env: NodeJS.ProcessEnv = process.env): PaymentCapabilityResult {
  // ⚠ 这里**不 import** wechat-pay.ts: 那个文件会拉进 node:crypto,
  //   而定价页是会被预渲染的公开页, 不该拖进微信支付那一坨。
  const paths = resolveCertPaths(env);
  return evaluatePaymentCapability({
    mchId: env.WECHAT_PAY_MCH_ID,
    apiV3Key: env.WECHAT_PAY_API_V3_KEY,
    mpAppId: env.WECHAT_MP_APP_ID,
    certSerial: env.WECHAT_PAY_CERT_SERIAL,
    privateKeyExists: privateKeyPresent(paths),
    verifyMaterialExists: verifyMaterialPresent(paths),
  });
}

/**
 * 对外一句话 —— 给定价页/账单页用
 *
 * ⚠ 措辞要**如实**: 通道没通就不能说「支持微信支付」。
 */
export function paymentCapabilityLabel(capability: PaymentCapability): string {
  return capability === 'ready' ? '微信支付' : '微信支付(即将上线)';
}
