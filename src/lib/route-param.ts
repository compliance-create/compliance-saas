/**
 * 路由动态段的解码 —— Next.js 14 的一个坑(2026-12-04 线上 404 定位到的)。
 *
 * ⚠ 现象: **页面组件**拿到的动态段参数是被 encodeURIComponent **再编码过**的:
 *   URL  : /dashboard/legal/yaosu/civil-0-%E4%B9%B0%E5%8D%96...
 *   Next : 路由匹配器先 decode → 「civil-0-买卖合同纠纷」
 *          但交给页面组件前又 encodeURIComponent → 「civil-0-%E4%B9%B0...」
 *   → 页面里 prisma.legalTemplate.findUnique({ where: { slug } }) 永远查不到
 *     → notFound() → **404**。
 *   → 而**同一段代码**在 API 路由(route handler)里是好的: route handler 的
 *     params 不经过这层再编码。
 *
 * ⚠ 证据(别再怀疑是「路由没匹配」):
 *   · Next 源码 next/dist/esm/server/app-render/app-render.js 的
 *     makeGetDynamicParamFromSegment() 里明确写着:
 *         if (typeof value === "string") value = encodeURIComponent(value);
 *   · 全站**只有**「要素式诉状」这一条动态路由的 slug 里带中文
 *     (63 个模板 slug 形如 civil-0-买卖合同纠纷), 也**只有它**坏;
 *   · [id] 段是 cuid、[chapterId] 是 ASCII —— encodeURIComponent 对它们是恒等,
 *     所以以前没人碰到过这个问题。
 *
 * 用法: 任何把动态段拿去查库/查表的**页面**都必须先过这个函数。
 *   const slug = decodeRouteParam(rawSlug);
 *
 * ⚠ API 路由(route handler)不需要 —— 那边的参数已经是解码后的。
 *   用了也只是幂等(不含 %XX 就不动), 但没必要。
 */
export function decodeRouteParam(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : String(raw ?? '');
  if (!s) return '';
  // 不含合法百分号序列 → 已经是原值(ASCII / 已解码), 不动它
  if (!/%[0-9a-fA-F]{2}/.test(s)) return s;
  try {
    return decodeURIComponent(s);
  } catch {
    // 非法百分号序列(比如 slug 里本来就有 %): 宁可原样返回, 也不能让页面崩
    return s;
  }
}
