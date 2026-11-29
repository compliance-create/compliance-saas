// =====================================================
// 转化漏斗 · 服务端上报 (2026-11-14)
// =====================================================
// 铁律: **埋点永远不能影响主流程**。
//   写库失败、字段超长、props 里塞了奇怪的东西 —— 一律吞掉,
//   只在服务端 log 里留痕, 绝不能把 500 抛给正在用的用户。
//
// 纯函数(清洗/日期/cookie 解析)在 track-format.ts, 那边不依赖任何东西, 能单独测。
// =====================================================
import { prisma } from './prisma';
import { isTrackEventName, type TrackEventName } from './track-events';
import {
  cut,
  dayKey,
  parseSourceCookie,
  parseVisitorCookie,
  sanitizeProps,
  sanitizeReferrer,
} from './track-format';

export { dayKey, sanitizeProps, sanitizeReferrer, parseSourceCookie, parseVisitorCookie };

export type TrackInput = {
  event: string;
  userId?: string | null;
  visitorId?: string | null;
  path?: string | null;
  slug?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  referrer?: string | null;
  props?: unknown;
};

/**
 * 写一条埋点事件。
 * **永远不抛异常** —— 埋点失败不能连累主流程。
 */
export async function trackEvent(input: TrackInput): Promise<boolean> {
  try {
    if (!input || !isTrackEventName(input.event)) return false;
    const event: TrackEventName = input.event;
    await prisma.trackEvent.create({
      data: {
        event,
        day: dayKey(),
        userId: input.userId ?? null,
        visitorId: cut(input.visitorId, 64),
        path: cut(input.path),
        slug: cut(input.slug, 64),
        source: cut(input.source, 64),
        medium: cut(input.medium, 64),
        campaign: cut(input.campaign, 100),
        // ⚠ 2026-11-19 低风险 #13: referrer 原来只是截断, URL 里的 query
        //   (?email=…&token=…) 会把 PII 原样写进埋点表。现在只留 origin+path。
        referrer: sanitizeReferrer(input.referrer),
        propsJson: sanitizeProps(input.props),
      },
    });
    return true;
  } catch (e) {
    console.error('[track] 写入失败(已忽略):', e instanceof Error ? e.message : e);
    return false;
  }
}
