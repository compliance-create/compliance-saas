// =====================================================
// 限流 key 构造 (2026-11-19, 低风险 #14)
// =====================================================
// 为什么要单独抽一个文件:
//   api-guard.ts 要 import next/server(为了返回 429 响应),
//   而 next/server 在 Node 里直接 require 会把整个 React Server 运行时拉起来 ——
//   单测里既慢又不稳。
//   所以「怎么算 key」这个纯逻辑单独放这里, 能脱离 next 单独编译、单独测。
//
// 口径:
//   已登录 → 按用户 id 计数(同一个 NAT 出口的多个用户互不拖累)
//   匿名   → 按 IP 计数
// =====================================================

/**
 * 构造业务写接口的限流 key(纯函数)
 *
 * @param scope 业务域 —— 每个业务分开计数, 互不影响
 *               (audit / report / legal / finance / billing / user / admin …)
 * @param userId 已登录用户 id; 为空则退回按 IP 计
 * @param ip    客户端 IP(仅匿名时用)
 */
export function buildWriteLimitKey(
  scope: string,
  userId?: string | null,
  ip?: string | null,
): string {
  const who = userId ? `u:${userId}` : `ip:${ip || 'unknown'}`;
  return `write:${scope}:${who}`;
}
