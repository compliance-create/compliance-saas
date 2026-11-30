// =====================================================
// 报告明细缺失检测 (2026-11-21)
// =====================================================
// 背景:
//   2026-11-21 查明 —— 线上 2 份历史报告的「逐项审核明细」被 prisma/seed.ts
//   的 deleteMany 级联删光(schema 里 AuditAnswer.itemId → ChecklistItem 是
//   onDelete: Cascade), 但报告的**快照字段**(totalImpactCents / highRiskCount
//   / rating)和 summaryJson 里的 breakdown 还活着。
//   结果: 用户打开报告页, 看到「RED · 年化损失 65 万 · 54 项高风险」,
//   往下翻「详细审核」**只剩一张表头**; 导出的 PDF/DOCX 里也是空的。
//   —— 平台在给用户一份"看起来完整、实际缺了最关键内容"的报告, 而且**没有任何提示**。
//
// 这里做三件事:
//   1. detectReportDetailStatus() —— 判定「有汇总、无明细」
//   2. buildDetailNotice()        —— 对外文案(页面与导出共用同一个口径)
//   3. logReportDetailMissing()    —— 告警(服务端日志, 可 grep)
//
// ⚠ 口径红线(比"有没有提示"更重要):
//   绝不拿 summaryJson 的 breakdown 反推一张"看起来像明细"的表来充数 ——
//   breakdown 里没有 chapter / title / legalBasis, 反推出来的是**假明细**,
//   比空表更危险(用户会照着不存在的审核点去整改)。缺就是缺, 老实说缺。
// =====================================================

/** 服务端告警的日志标签(运维 grep 用) */
export const REPORT_DETAIL_MISSING_LOG_TAG = '[REPORT_DETAIL_MISSING]';

/** 对外提示的标题(页面与导出统一) */
export const REPORT_DETAIL_MISSING_TITLE = '明细数据缺失';

/** 对外提示的标题(本来就没有记录, 不是丢失) */
export const REPORT_DETAIL_EMPTY_TITLE = '本次审核没有逐项记录';

export type ReportDetailInput = {
  /** 该报告所属审核 run 下的逐项作答条数 */
  answerCount: number;
  /** 报告快照(summaryJson), 可能为 null / 解析失败 */
  summaryJson?: string | null;
  highRiskCount?: number | null;
  midRiskCount?: number | null;
  lowRiskCount?: number | null;
  /** 报告生成时间(= 汇总数字的计算时间) */
  generatedAt?: Date | string | null;
};

export type ReportDetailStatus = {
  /** true = 有汇总结论, 但逐项明细已缺失(数据异常) */
  missing: boolean;
  /** true = 这份报告本来就没有任何逐项记录(不是"丢了", 是"本来没有") */
  empty: boolean;
  answerCount: number;
  /** 汇总数字生成日期 YYYY-MM-DD(缺失时用来标明数字口径) */
  summaryDate: string | null;
  /** 汇总里记录了多少条(证明"本来是有明细的") */
  summaryItemCount: number;
};

export type ReportDetailNotice = {
  kind: 'missing' | 'empty';
  title: string;
  /** 正文(可直接渲染) */
  body: string;
};

export type DetailAudience = 'page' | 'export';

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** 取 YYYY-MM-DD; 认不得就返回 null(不猜) */
export function toDateOnly(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return v.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/**
 * 数一数汇总快照里记了多少条。
 *
 * summaryJson 的结构是 { summary: { breakdown: [...] } }
 * (见 src/lib/impact-engine.ts 的 summarizeRun)。
 * 解析不出来就返回 0 —— 宁可少判, 也不能因为解析失败就宣称"明细还在"。
 */
export function countSummaryItems(summaryJson: string | null | undefined): number {
  if (!summaryJson) return 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(summaryJson);
  } catch {
    return 0;
  }
  if (!parsed || typeof parsed !== 'object') return 0;
  const root = parsed as Record<string, unknown>;
  const summary = (root.summary && typeof root.summary === 'object'
    ? root.summary
    : root) as Record<string, unknown>;
  const breakdown = summary.breakdown;
  if (Array.isArray(breakdown)) return breakdown.length;
  return 0;
}

/**
 * 判定报告的明细状态。
 *
 * 判定依据(两条, 满足其一即认为"本来有明细"):
 *   a) 风险项数量 > 0 —— summarizeRun 统计的是**全部**审核点(不管答不答合规),
 *      所以 labour 一次完整审核必然是 54/24/1 共 79 项。
 *   b) summaryJson.breakdown 非空 —— 汇总快照里确实记过逐条结果。
 *
 * ⚠ 为什么不拿"风险项数量 = 0"当"明细还在"? 因为明细可能还在但风险项数确实
 *   是 0 的模块(比如 finance), 那时 answerCount > 0, 本来就不会被判成 missing。
 */
export function detectReportDetailStatus(input: ReportDetailInput): ReportDetailStatus {
  const answerCount = Math.max(0, Math.trunc(num(input.answerCount)));
  const summaryItemCount = countSummaryItems(input.summaryJson);
  const riskTotal =
    num(input.highRiskCount) + num(input.midRiskCount) + num(input.lowRiskCount);
  const missing = answerCount === 0 && (riskTotal > 0 || summaryItemCount > 0);
  const empty = answerCount === 0 && !missing;
  return {
    missing,
    empty,
    answerCount,
    summaryDate: toDateOnly(input.generatedAt),
    summaryItemCount,
  };
}

/**
 * 生成对外提示。页面与导出用**同一段口径**, 免得两处说法不一致。
 *
 * ⚠ 措辞红线: 只陈述事实(汇总还在 / 明细没了 / 数字是几号算的),
 *   不承诺"我们会恢复", 不编造原因, 不暗示明细还能从别处找到。
 */
export function buildDetailNotice(
  status: ReportDetailStatus,
  audience: DetailAudience = 'page',
): ReportDetailNotice | null {
  if (status.missing) {
    const when = status.summaryDate ? `生成于 ${status.summaryDate}` : '生成时间未知';
    const body =
      audience === 'export'
        ? `说明: 本报告的逐项审核明细已缺失。文件仅包含${when}的汇总结论, 不含逐项审核记录, 不可作为逐项整改依据。`
        : `这份报告的汇总结论(${when})仍在, 但逐项审核明细已缺失, 当前无法查看。页面上的数字只是汇总口径, 不能作为逐项整改依据。`;
    return { kind: 'missing', title: REPORT_DETAIL_MISSING_TITLE, body };
  }
  if (status.empty) {
    const body =
      audience === 'export'
        ? '说明: 本次审核没有产生逐项记录(未作答), 文件仅包含汇总框架。'
        : '这次审核没有产生逐项记录(未作答), 报告里只有汇总框架。';
    return { kind: 'empty', title: REPORT_DETAIL_EMPTY_TITLE, body };
  }
  return null;
}

// =====================================================
// 告警
// =====================================================

/**
 * 已经告警过的报告(同一进程内只告一次, 免得用户刷新页面把日志刷爆)。
 * 告警行里带着 reportId, 运维照样能查全。
 */
const warnedReportIds = new Set<string>();

/** 仅供测试: 清空告警去重表 */
export function resetDetailMissingWarnings(): void {
  warnedReportIds.clear();
}

/**
 * 服务端告警: 明细缺失时写一行日志(PM2 日志里可直接 grep)。
 *
 * 返回 true = 这次真的告警了; false = 本进程已经告警过同一个报告。
 */
export function logReportDetailMissing(info: {
  reportId: string;
  userId?: string | null;
  moduleName?: string | null;
  generatedAt?: Date | string | null;
  riskCounts?: { high?: number | null; mid?: number | null; low?: number | null } | null;
}): boolean {
  const id = info.reportId || '';
  if (id && warnedReportIds.has(id)) return false;
  if (id) warnedReportIds.add(id);
  const date = toDateOnly(info.generatedAt) ?? 'unknown';
  const rc = info.riskCounts || {};
  console.warn(
    `${REPORT_DETAIL_MISSING_LOG_TAG} reportId=${id || 'unknown'} ` +
      `userId=${info.userId || 'unknown'} module=${info.moduleName || 'unknown'} ` +
      `summaryDate=${date} ` +
      `riskCounts=${num(rc.high)}/${num(rc.mid)}/${num(rc.low)} ` +
      `answers=0 —— 报告有汇总但逐项明细为空, 请检查 seed 是否又动了 ChecklistItem`,
  );
  return true;
}
