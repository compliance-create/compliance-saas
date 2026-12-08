// =====================================================
// 登录错误文案 (2026-11-14)
// =====================================================
// 为什么需要这个模块:
//   登录失败限流是「同一 IP 15 分钟内最多 10 次」(LOGIN_FAIL_RULE)。
//   之前 authorize() 被限流后直接 `return null`, Auth.js 只能给出笼统的
//   CredentialsSignin, 页面上一律显示「邮箱或密码错误」——
//   限流规则里写好的中文提示「登录失败次数过多, 请 15 分钟后再试」
//   根本没有机会展示。用户不知道自己是被限流了, 只会反复重试,
//   越试越锁。
//
// 现在怎么把真实原因带出来:
//   Auth.js v5 支持在 authorize() 里抛 CredentialsSignin 的子类,
//   自定义的 code 会出现在跳转 URL 上 (?error=CredentialsSignin&code=xxx),
//   客户端 signIn(..., { redirect: false }) 的返回值里就有 code。
//   所以服务端用 code 携带「剩余秒数」, 客户端据此显示准确文案。
//
// ⚠ code 会进 URL, 只能放非敏感信息(这里是剩余秒数), 不要放具体原因。
//
// 本文件是纯函数, 不依赖服务端, 登录页/注册页都能引。
// =====================================================

/** 限流 code 前缀, 完整形态: rate_limited_<剩余秒数> */
export const LOGIN_RATE_LIMIT_PREFIX = 'rate_limited';

/** 构造限流 code */
export function buildRateLimitedCode(retryAfterSeconds: number): string {
  const s = Math.max(1, Math.round(Number(retryAfterSeconds) || 1));
  return `${LOGIN_RATE_LIMIT_PREFIX}_${s}`;
}

/**
 * 从 code 里解析限流剩余秒数; 不是限流 code 则返回 null
 */
export function parseRateLimited(
  code: string | null | undefined,
): number | null {
  if (!code || !code.startsWith(`${LOGIN_RATE_LIMIT_PREFIX}_`)) return null;
  const raw = code.slice(LOGIN_RATE_LIMIT_PREFIX.length + 1);
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/** 秒 → 人话("45 秒" / "3 分钟") */
export function formatRetryAfter(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return `${s} 秒`;
  return `${Math.ceil(s / 60)} 分钟`;
}

/**
 * 把 signIn 返回的 code 翻成给用户看的中文
 * @param code Auth.js 返回的 SignInResponse.code
 */
export function describeLoginError(code: string | null | undefined): string {
  const retryAfter = parseRateLimited(code);
  if (retryAfter !== null) {
    return `登录失败次数过多, 请 ${formatRetryAfter(retryAfter)}后再试。`;
  }
  // ⚠ 2026-12-08 · 第三十六版: 「邮箱或密码错误」→「账号或密码错误」。
  //   登录标识已经不止邮箱(还有手机号 / 居民身份证号 / 统一社会信用代码),
  //   再说「邮箱」会把用户引到错误的思路上(他明明输的是手机号)。
  return '登录失败: 账号或密码错误';
}
