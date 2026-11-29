// =====================================================
// 业务写接口的通用限流 (2026-11-19, 低风险 #14)
// =====================================================
// 为什么要补这一层:
//   报告里的一条低风险缺口是「API_WRITE_RULE 已定义但全站零调用,
//   业务写接口没有通用限流」——
//   也就是说, 注册 / 登录 / 验证码 / 埋点这四类接口都有限流,
//   而真正的业务写接口(合规审核、报告生成、文书起草、财务模型、导出…)
//   **一个都没有**。
//
//   后果不是「页面被人乱点」, 而是**真金白银的消耗**:
//     - 每跑一次合规审核都会调第三方大模型(真实 API 费用)
//     - 每生成一份报告都要落 PDF/DOCX(占服务器磁盘)
//     - 每跑一次财务计算都写一张 Run 行(表会膨胀)
//     - 每导一次 Excel 都在内存里拼 8~11 张工作表
//   拿着一个有效会话就能用脚本把这些接口刷穿。
//
// 为什么按「用户 + IP」双口径:
//   纯按 IP 的话, 同一公司或同一 NAT 出口的多个用户共享配额 ——
//   一个人在狂刷, 整个办公室的人都被挡在门外(报告里也点了这一条)。
//   所以已登录的按 userId 计, 匿名的才退回 IP。
//
// 为什么限流表异常时**放行**(fail-open):
//   限流是**纵深防御**, 不是唯一防线 ——
//   接口里还有鉴权、归属校验、付费墙、日配额四道。
//   如果限流表挂了还 fail-closed, 全站写接口直接瘫痪,
//   那等于把「防护」变成了「故障源」—— 一次数据库抖动就能让整站不可写。
//   但**必须留痕**, 否则「限流其实一直没生效」会被悄悄掩盖过去。
//
// ⚠ 埋点接口(/api/track)与微信支付回调(/api/wechat/pay/notify)**不接这里**:
//   前者有自己的 TRACK_RULE(共用配额会让埋点反噬主流程),
//   后者是支付平台回调, 限流会导致丢单。
// =====================================================
import { NextResponse } from 'next/server';
import {
  API_WRITE_RULE,
  checkRateLimit,
  getClientIp,
  type LimitRule,
} from './rate-limit';
import { buildWriteLimitKey } from './limit-key';

export { API_WRITE_RULE };

/**
 * AI / 报告 / 文书类写接口的规则: 比通用规则更严。
 *
 * 为什么单独一条: 这几类接口每次调用都会**花钱**(大模型)或**占盘**(文件),
 * 而 60 次/分钟对脚本来说完全不算多。20 次/分钟既能挡住脚本,
 * 又不会影响真人连续操作(人工做一次完整审核也就 5~6 次调用)。
 */
export const API_AI_WRITE_RULE: LimitRule = {
  max: 20,
  windowSeconds: 60,
  message: '请求过于频繁, 请稍后再试。',
};

/**
 * 构造限流 key —— 实现放在 src/lib/limit-key.ts。
 *
 * ⚠ 单独拆出去的原因: api-guard.ts 依赖 next/server,
 *   而 next/server 在 Node 里 require 会把整个 React Server 运行时拉起来,
 *   单测里既慢又不稳。纯逻辑放独立文件才能脱离 next 单独编译、单独测。
 *
 * @param scope 业务域(每个业务分开计数, 互不拖累)
 * @param userId 已登录用户 id; 为空则退回按 IP 计
 * @param ip 客户端 IP(仅匿名时用)
 */
export { buildWriteLimitKey };

/**
 * 业务写接口的限流守卫。
 *
 * 用法(放在 requireUser 之后, 这样能按用户而不是按 IP 计数):
 * ```ts
 * const limited = await guardWrite(req, 'audit', user.id);
 * if (limited) return limited;
 * ```
 *
 * @returns 放行时返回 null; 被限流时返回一个可直接 return 的 429 响应
 */
export async function guardWrite(
  req: Request,
  scope: string,
  userId?: string | null,
  rule: LimitRule = API_WRITE_RULE,
): Promise<NextResponse | null> {
  const key = buildWriteLimitKey(scope, userId, getClientIp(req));
  try {
    const res = await checkRateLimit(key, rule);
    // ⚠ 这里必须写 `res.ok === true`, 不能写 `if (res.ok)`:
    //   tests/run-all.sh 第 2 步是用**命令行参数**编译的(不带 -p tsconfig.json),
    //   那种编译方式不开 strictNullChecks —— 此时真值判断**不会**窄化
    //   `{ok:true} | {ok:false}` 这个联合类型, 下一行 res.message 就会报
    //   "Property 'message' does not exist on type 'RateLimitResult'"。
    //   显式比较字面量则与 strict 无关, 两种编译方式都稳。
    if (res.ok === true) return null;
    return NextResponse.json(
      { error: 'rate_limited', message: res.message },
      { status: 429, headers: { 'Retry-After': String(res.retryAfter) } },
    );
  } catch (e) {
    // 限流表异常 → 放行(见文件头), 但必须留痕
    console.error(
      '[guardWrite] 限流检查异常(已放行):',
      e instanceof Error ? e.message : e,
    );
    return null;
  }
}
