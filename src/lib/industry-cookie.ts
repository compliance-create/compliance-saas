// =====================================================
// 行业上下文 cookie (2026-11-27 · 第十四版)
// =====================================================
// ⚠⚠⚠ 这个文件是为了修一个**真实线上故障**加的:
//   2026-11-27 行业风险类型化改造上线后, 用户反馈「6 个行业落地页点进去清单完全一样」。
//   根因**不是**数据库没写数据, 而是**未登录跳转把 query 吃掉了**:
//     落地页 CTA → /dashboard/modules/labour?industry=catering
//     → 未登录 → requireUser() → redirect('/login')  ← 原始路径和 query **全丢**
//     → 登录后落回 /dashboard → 用户从**侧边栏**进模块 → URL 里没有 ?industry=
//     → 回落 user.industryCode(多半是 general) → 79 项通用清单 → 6 个行业一模一样。
//
//   为什么用 cookie 而不是「让登录后跳回原 URL」(middleware + callbackUrl):
//   - 那条路要动全局路由(middleware 影响每一个请求), 风险面大得多;
//   - 而 cookie **不依赖登录状态、不依赖跳转链路** ——
//     哪怕中间过了登录页、注册页、付费墙, 行业都丢不了;
//   - 模块页本来就会读 cookies(`auth()` 内部已经在用) → **不增加任何渲染代价**。
//
// ⚠⚠⚠ 这个文件会被**客户端组件** import, 所以:
//   - 只能碰 document.cookie, **绝对不能** import 'next/headers'
//     (那是 server-only, 打进 client bundle 会直接构建失败);
//   - 服务端组件(模块页)读同一个 cookie 用 next/headers 的 cookies(),
//     靠**同一个常量名** INDUSTRY_COOKIE_NAME 保证两边一致 ——
//     改名字必须两边一起改(守卫会查)。
// =====================================================

/** cookie 名 —— 服务端(模块页)与客户端(表单/CTA)必须用同一个 */
export const INDUSTRY_COOKIE_NAME = 'zq_industry';

/** 有效期 30 天: 够记住「最近关注的行业」, 又不至于长期粘住 */
export const INDUSTRY_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

/**
 * 读行业 cookie(浏览器端)
 * @returns 行业 code; 没有 / 读不出来一律返回 null(由调用方决定回落)
 */
export function readIndustryCookie(): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const prefix = INDUSTRY_COOKIE_NAME + '=';
    const hit = document.cookie
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(prefix));
    if (!hit) return null;
    const value = decodeURIComponent(hit.slice(prefix.length)).trim();
    return value ? value : null;
  } catch {
    // cookie 被浏览器禁用 / 格式异常 → 当作没有, 不影响主流程
    return null;
  }
}

/**
 * 写行业 cookie(浏览器端)
 * ⚠ 只存行业 code 这种**白名单值**, 不存任何用户数据 → 不涉及隐私风险。
 */
export function writeIndustryCookie(code: string): void {
  if (typeof document === 'undefined') return;
  const value = String(code || '').trim();
  if (!value) return;
  try {
    document.cookie =
      `${INDUSTRY_COOKIE_NAME}=${encodeURIComponent(value)}` +
      `; path=/; max-age=${INDUSTRY_COOKIE_MAX_AGE}; samesite=lax`;
  } catch {
    /* 写不进去就算了 —— 主链路还有 ?industry= 兜底 */
  }
}
