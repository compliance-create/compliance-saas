// =====================================================
// 报告量化金额 · 口径说明(存量旧估算)(2026-11-29)
// =====================================================
// 背景:
//   2026-11-29 之前, 审核项**没挂量化规则**时, computeImpact 会走兜底公式
//   「风险等级 × 净利系数」(净利 × 0.5% / 0.1% / 0.02%)凭空造一笔钱,
//   narrative 固定写「按风险等级粗估(未配置具体量化公式)」。
//   线上实测 149 项走这条路(合同 84 + 劳动 65), 客户什么都没填,
//   平台替他假设一个净利比例, 然后把这个数字当「合规损失」印进报告。
//
//   兜底公式已在 2026-11-29 整体删除(a01be26), 新报告不再出现这种金额。
//   但**存量审核记录不改写** —— 用户的历史数据是他的, 平台没有权力替他改数字。
//   于是这里做一件事: 把「这笔钱是怎么来的」讲清楚, 让用户知道自己看到的
//   数字属于哪一种口径。
//
//   ⚠ 这里最关键的一点: 「按风险等级粗估」这个字串**已经从源码里彻底消失**
//     (兜底公式删掉了, 它只活在存量数据里)。所以它是识别历史旧口径金额
//     **最可靠的标记** —— 源码里出现它, 就说明有人把兜底公式又请回来了。
//
// 这里做三件事(与 src/lib/report-detail-status.ts 同构):
//   1. detectLegacyEstimate()      —— 判定「这份报告里有多少旧口径金额」
//   2. buildEstimateBasisNotice()  —— 对外文案(页面与导出共用同一口径)
//   3. (告警) —— 存量命中量可以在服务端记一条日志, 便于评估影响面
//
// ⚠ 口径红线:
//   · 绝不改写用户的存量金额 —— 只解释, 不动数。
//   · 绝不说「数据算错了, 我们会修正」—— 那是承诺, 做不到。
//     只陈述事实: 这部分金额来自哪种口径、平台现在用什么口径、重新审核会怎样。
//   · 没有量化权限的人看不到金额 —— 这条提示里的金额也必须一起闸住,
//     否则「付费墙只在展示层」会从这条说明里再漏一次。
// =====================================================

/**
 * 旧兜底口径在 narrative 里的历史标记。
 *
 * ⚠ 这个字串**只允许出现在本文件里** —— 源码其他地方出现它,
 *   就意味着有人把「凭空造钱」的兜底公式请回来了。
 *   守卫 tests/unit/report-estimate-basis.test.cjs 会盯着这一条。
 */
export const LEGACY_ESTIMATE_MARKER = '按风险等级粗估';

/** 对外提示的标题(页面与导出统一) */
export const ESTIMATE_BASIS_NOTICE_TITLE = '量化金额口径说明';

/** 逐项作答(只用得到其中两个字段) */
export type LegacyAnswerLike = {
  impactNarrative?: string | null;
  impactCents?: number | null;
};

export type LegacyEstimateInput = {
  /** 该报告的逐项作答(用它的 narrative + 金额识别旧口径) */
  answers?: ReadonlyArray<LegacyAnswerLike> | null;
  /** 报告汇总快照(summaryJson), 逐项作答缺失时的兜底来源 */
  summaryJson?: string | null;
  /** 报告总额快照(分) */
  totalImpactCents?: number | null;
  /** 报告生成时间 */
  generatedAt?: Date | string | null;
};

export type LegacyEstimateStatus = {
  /** true = 这份报告里存在旧口径金额 */
  hasLegacyEstimate: boolean;
  /** 命中旧口径的条目数 */
  legacyItemCount: number;
  /** 旧口径贡献的金额(分) */
  legacyImpactCents: number;
  /** 报告总额(分) */
  totalImpactCents: number;
  /** 旧口径金额占报告总额的比例; null = 总额为 0, 算不出占比(不猜) */
  legacyShare: number | null;
  /** 报告生成日期 YYYY-MM-DD */
  reportDate: string | null;
  /** 判定来源: answers = 逐项作答 / summary = 汇总快照 / none = 都没命中 */
  source: 'answers' | 'summary' | 'none';
};

export type EstimateBasisNotice = {
  kind: 'legacy-estimate';
  title: string;
  /** 正文(可直接渲染) */
  body: string;
};

export type EstimateAudience = 'page' | 'export';

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** 取 YYYY-MM-DD; 认不得就返回 null(不猜) */
function toDateOnly(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return v.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/** 这条 narrative 是不是旧兜底口径留下的? */
export function isLegacyEstimateNarrative(narrative: string | null | undefined): boolean {
  return typeof narrative === 'string' && narrative.includes(LEGACY_ESTIMATE_MARKER);
}

/**
 * 扫汇总快照里的 breakdown。
 *
 * 结构是 { summary: { breakdown: [{ impactKey, riskLevel, result: { impactCents, narrative } }] } }
 * (见 src/lib/impact-engine.ts 的 summarizeRun)。
 *
 * ⚠ 汇总快照是「报告生成那一刻」的定格, 即使逐项作答后来被删了也还在 ——
 *   所以它是「明细没了」场景下唯一还能拿到的旧口径证据。
 */
function scanSummaryBreakdown(summaryJson: string | null | undefined): {
  legacyCount: number;
  legacyCents: number;
} {
  const empty = { legacyCount: 0, legacyCents: 0 };
  if (!summaryJson) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(summaryJson);
  } catch {
    return empty;
  }
  if (!parsed || typeof parsed !== 'object') return empty;
  const root = parsed as Record<string, unknown>;
  const summary = (
    root.summary && typeof root.summary === 'object' ? root.summary : root
  ) as Record<string, unknown>;
  const breakdown = summary.breakdown;
  if (!Array.isArray(breakdown)) return empty;
  let legacyCount = 0;
  let legacyCents = 0;
  for (const b of breakdown) {
    if (!b || typeof b !== 'object') continue;
    const result = (b as Record<string, unknown>).result;
    if (!result || typeof result !== 'object') continue;
    const r = result as Record<string, unknown>;
    if (!isLegacyEstimateNarrative(typeof r.narrative === 'string' ? r.narrative : null)) continue;
    legacyCount++;
    legacyCents += num(r.impactCents);
  }
  return { legacyCount, legacyCents };
}

/**
 * 判定一份报告里有多少「旧口径金额」。
 *
 * ⚠ 两个来源的取舍:
 *   逐项作答(AuditAnswer)是**页面明细表**的数据源, 与客户看到的表一一对应;
 *   汇总快照(summaryJson)是**报告生成那一刻**的定格, 即使明细后来被删也还在。
 *   两者在正常情况下指向同一批条目, 所以取**较大值** ——
 *   万一某一侧的条目不完整, 宁可多报也不要少报(少报 = 漏掉一笔说不清的钱)。
 */
export function detectLegacyEstimate(input: LegacyEstimateInput): LegacyEstimateStatus {
  const answers = input.answers ?? [];
  let answerCount = 0;
  let answerCents = 0;
  for (const a of answers) {
    if (!isLegacyEstimateNarrative(a?.impactNarrative ?? null)) continue;
    answerCount++;
    answerCents += num(a?.impactCents);
  }

  const fromSummary = scanSummaryBreakdown(input.summaryJson);

  const legacyItemCount = Math.max(answerCount, fromSummary.legacyCount);
  const legacyImpactCents = Math.max(answerCents, fromSummary.legacyCents);
  const source: LegacyEstimateStatus['source'] =
    legacyItemCount === 0 ? 'none' : fromSummary.legacyCount > answerCount ? 'summary' : 'answers';

  const totalImpactCents = Math.max(0, Math.trunc(num(input.totalImpactCents)));
  // 占比: 总额为 0 时算不出, 返回 null(不猜一个 0% 出来)
  let legacyShare: number | null = null;
  if (totalImpactCents > 0 && legacyImpactCents > 0) {
    legacyShare = Math.min(1, legacyImpactCents / totalImpactCents);
  }

  return {
    hasLegacyEstimate: legacyItemCount > 0,
    legacyItemCount,
    legacyImpactCents: Math.max(0, Math.trunc(legacyImpactCents)),
    totalImpactCents,
    legacyShare,
    reportDate: toDateOnly(input.generatedAt),
    source,
  };
}

function yuan(cents: number): string {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'CNY',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

function percent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

/**
 * 生成对外的「口径说明」。
 *
 * 页面与导出用**同一段口径**, 免得两处说法不一致。
 *
 * ⚠ 措辞红线:
 *   · 只陈述事实(这部分钱来自哪种口径、现在用什么口径), 不承诺修正存量数据。
 *   · 不说「金额有误」—— 那是替用户断言, 而且我们并不改它。
 *   · 没有量化权限 → 不出这条提示(提示里有金额, 不能从它这儿漏出去)。
 */
export function buildEstimateBasisNotice(
  status: LegacyEstimateStatus,
  audience: EstimateAudience = 'page',
  quantified = true,
): EstimateBasisNotice | null {
  if (!status.hasLegacyEstimate) return null;
  if (!quantified) return null;

  const n = status.legacyItemCount;
  const shareText =
    status.legacyShare !== null ? `, 占报告量化总额的 ${percent(status.legacyShare)}` : '';
  // ⚠ 旧口径项目不一定带金额(挂不上规则的项金额恒 0) —— 分两种说法,
  //   别把「未产生金额」硬塞进括号里, 读着别扭。
  const legacyClause =
    status.legacyImpactCents > 0
      ? `有 ${n} 项(合计 ${yuan(status.legacyImpactCents)}${shareText})`
      : `有 ${n} 项(未产生金额)`;

  if (audience === 'export') {
    const body =
      `说明: 本报告的量化金额中, ${legacyClause}按修复前的` +
      `「按风险等级粗估」口径估算, 该口径是按风险等级乘净利系数得到的粗略值, ` +
      `并非依据具体法定标准与贵司实际数据计算。平台已移除该口径, ` +
      `重新发起一次审核后将按现行口径重算: 只有能对应具体法定标准、且填了实际数据的项目才计入金额, 其余按 0 计。`;
    return { kind: 'legacy-estimate', title: ESTIMATE_BASIS_NOTICE_TITLE, body };
  }

  const body =
    `这份报告的量化金额里, ${legacyClause}按修复前的` +
    `「按风险等级粗估」口径估算 —— 那是按风险等级乘净利系数得到的粗略值, ` +
    `不是依据具体法定标准与贵司实际数据算出的金额。平台已移除该口径: ` +
    `重新发起一次审核后, 只有能对应具体法定标准、且填了实际数据的项目才计入金额, 其余按 0 计。`;
  return { kind: 'legacy-estimate', title: ESTIMATE_BASIS_NOTICE_TITLE, body };
}

/**
 * 服务端告警: 存量旧口径金额命中时写一行日志(PM2 日志里可直接 grep)。
 *
 * 用途是**评估影响面**(还有多少历史报告带着这种金额), 不是用来改数据。
 * 返回 true = 这次真的告警了; false = 本进程已经告警过同一个报告。
 */
const warnedReportIds = new Set<string>();

/** 仅供测试: 清空告警去重表 */
export function resetEstimateBasisWarnings(): void {
  warnedReportIds.clear();
}

export function logLegacyEstimateFound(info: {
  reportId: string;
  userId?: string | null;
  moduleName?: string | null;
  legacyItemCount?: number | null;
  legacyImpactCents?: number | null;
  totalImpactCents?: number | null;
}): boolean {
  const id = info.reportId || '';
  if (id && warnedReportIds.has(id)) return false;
  if (id) warnedReportIds.add(id);
  console.warn(
    `[REPORT_LEGACY_ESTIMATE] reportId=${id || 'unknown'} userId=${info.userId || 'unknown'} ` +
      `module=${info.moduleName || 'unknown'} legacyItems=${num(info.legacyItemCount)} ` +
      `legacyCents=${Math.trunc(num(info.legacyImpactCents))} totalCents=${Math.trunc(
        num(info.totalImpactCents),
      )} —— 该报告含修复前「按风险等级粗估」的金额(只提示口径, 不改数据)`,
  );
  return true;
}
