// =====================================================
// 转化漏斗报表 · 数据装配 (2026-11-15)
// =====================================================
// 这一层只干两件事:
//   1. 查数据库, 取出事件行
//   2. 把事件行交给**共享聚合核心** (track-report-core.js)
//
// 为什么要拆这一层:
//   - 后台看板 /admin/track (TS) 和 服务器报表脚本 (裸 node) 共用同一套算法,
//     两边算出来的数永远一致 —— 见 track-report-core.js 的注释。
//   - 漏斗定义和事件字典**只从 src/lib/track-events.ts 取**, 不在这里另抄一份。
// =====================================================
import { prisma } from '@/lib/prisma';
import { FUNNEL_STAGES, TRACK_EVENTS } from '@/lib/track-events';
import core from '@/lib/track-report-core.js';

const {
  uniqueVisitors,
  aggregateFunnel,
  aggregateEvents,
  dailySeries,
  sourceAttribution,
  trafficBySource,
  moduleDistribution,
} = core;

/** 单次查询最多取多少行(防止异常数据量把内存打爆) */
const MAX_ROWS = 50000;

export type FunnelRow = {
  key: string;
  label: string;
  /** 漏斗口径的事件数(只数漏斗里那部分访客产生的) */
  events: number;
  /** 漏斗口径的访客数(本级 ∩ 上一级, 逐级不增) */
  visitors: number;
  /** 未取交集的原始事件数 */
  raw_events: number;
  /** 未取交集的原始访客数 */
  raw_visitors: number;
  /** 相对上一级的转化率(比值, 永远 ≤ 1) */
  rate: number | null;
};

export type EventRow = {
  event: string;
  label: string;
  events: number;
  visitors: number;
};

export type TrackReport = {
  period: {
    days: number;
    since: string;
    truncated: boolean;
  };
  totals: {
    events: number;
    visitors: number;
    signups: number;
    paidIntent: number;
  };
  funnel: FunnelRow[];
  events: EventRow[];
  daily: { day: string; count: number }[];
  sources: { source: string; signups: number; users: number }[];
  traffic: { source: string; events: number; visitors: number }[];
  modules: { slug: string; events: number; visitors: number }[];
};

/** 把天数夹到合理区间(防止 ?days=99999 之类的输入) */
export function clampDays(days: number): number {
  if (!Number.isFinite(days)) return 30;
  return Math.min(365, Math.max(1, Math.floor(days)));
}

/**
 * 取一份完整的漏斗报表
 * @param days 统计窗口(天)
 */
export async function getTrackReport(days: number): Promise<TrackReport> {
  const windowDays = clampDays(days);
  const since = new Date(Date.now() - windowDays * 86400 * 1000);

  const rows = await prisma.trackEvent.findMany({
    where: { createdAt: { gte: since } },
    select: {
      event: true,
      day: true,
      visitorId: true,
      userId: true,
      slug: true,
      source: true,
      medium: true,
      campaign: true,
      referrer: true,
    },
    orderBy: { createdAt: 'asc' },
    take: MAX_ROWS,
  });

  // 漏斗定义从唯一数据源取, 这里转成可变数组(核心函数吃的是普通数组)
  const funnelDefs = FUNNEL_STAGES.map((s) => ({
    key: s.key,
    label: s.label,
    events: [...s.events],
  }));

  const signupRows = rows.filter((r) => r.event === 'signup_completed');
  const paidRows = rows.filter(
    (r) => r.event === 'paywall_hit' || r.event === 'upgrade_clicked' || r.event === 'checkout_started',
  );

  return {
    period: {
      days: windowDays,
      since: since.toISOString(),
      truncated: rows.length >= MAX_ROWS,
    },
    totals: {
      events: rows.length,
      visitors: uniqueVisitors(rows),
      signups: signupRows.length,
      paidIntent: paidRows.length,
    },
    funnel: aggregateFunnel(rows, funnelDefs),
    events: aggregateEvents(rows, TRACK_EVENTS),
    daily: dailySeries(rows),
    sources: sourceAttribution(rows),
    traffic: trafficBySource(rows),
    modules: moduleDistribution(rows),
  };
}
