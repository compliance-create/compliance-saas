// =====================================================
// POST /api/track   埋点上报接收端 (2026-11-14)
// =====================================================
// 三条铁律:
//   1. **匿名可打** —— 落地页访客还没注册, 这正是漏斗最上游的数据
//   2. **永远返回 204** —— 埋点失败/被限流/写库异常, 一律不影响页面
//   3. **独立限流** —— 用 track:<ip> 自己的配额, 不能跟业务写接口抢
//      (业务写接口 60 次/分钟, 埋点一次页面浏览就打 1~3 个事件,
//       共用配额会把业务接口的限流提前触发)
//
// ⚠ 不存 IP。IP 只用来算限流配额, 跟 RateLimit 表一样用完即弃。
// =====================================================
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { checkRateLimit, getClientIp, TRACK_RULE } from '@/lib/rate-limit';
import {
  parseSourceCookie,
  parseVisitorCookie,
  trackEvent,
} from '@/lib/track-server';
import { isTrackEventName } from '@/lib/track-events';

const noContent = () => new NextResponse(null, { status: 204 });

export async function POST(req: Request) {
  // 1. 限流: 失败也放行(埋点不值得让页面报错)
  try {
    const limited = await checkRateLimit(`track:${getClientIp(req)}`, TRACK_RULE);
    if (!limited.ok) return noContent();
  } catch {
    /* 限流表异常不挡埋点 */
  }

  // 2. 解析 body
  let body: Record<string, unknown> | null = null;
  try {
    const raw = await req.json();
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) body = raw as Record<string, unknown>;
  } catch {
    return noContent();
  }
  if (!body) return noContent();

  const event = body.event;
  if (!isTrackEventName(event)) return noContent();

  // props 是自由袋子, 但 slug / path 是**有列的一等维度**, 服务端要能拿到。
  // 兼容老客户端: 早期版本只把 slug 放进 props, 顶层 slug 是空的。
  const props =
    body.props && typeof body.props === 'object' && !Array.isArray(body.props)
      ? (body.props as Record<string, unknown>)
      : null;

  // 3. 取登录态(有就带上 userId, 没有就是匿名访客)
  let userId: string | null = null;
  try {
    const session = await auth();
    userId = session?.user?.id ?? null;
  } catch {
    userId = null;
  }

  // 4. 来源: 优先用请求里带的, 没有就用 cookie 里的(客户端首次访问写入)
  const cookieSource = parseSourceCookie(req);
  const pick = (v: unknown, fallback: string | null): string | null =>
    typeof v === 'string' && v.trim() ? v.trim() : fallback;

  await trackEvent({
    event,
    userId,
    visitorId:
      pick(body.visitorId, null) ?? parseVisitorCookie(req),
    path: pick(body.path, null),
    slug: pick(body.slug, null) ?? pick(props?.slug, null),
    source: pick(body.source, cookieSource.source),
    medium: pick(body.medium, cookieSource.medium),
    campaign: pick(body.campaign, cookieSource.campaign),
    referrer: pick(body.referrer, null),
    props: body.props,
  });

  return noContent();
}
