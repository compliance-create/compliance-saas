// =====================================================
// 量化能力付费闸门 (quantification-gate.ts)
// =====================================================
// 背景 (2026-11-19 安全整改, 对应《平台能力架构与数据安全分析报告》中风险 #4):
//   「行业方法论量化服务」是**专业年包(ANNUAL_5000)专属**。
//   原来的实现只在**页面上**判断有没有权限再决定显不显示金额 ——
//   但底层接口照样把完整数字返回出去:
//     · GET  /api/reports/[id]        → 整个 report 对象(totalImpactCents 等)
//     · POST /api/reports/[id]        → 导出的 docx 里写着金额
//     · POST /api/reports/[id]/pdf    → 导出的 pdf 里写着金额
//     · 报告详情页的 RSC 把数字塞进了客户端组件 props → view-source 就能看到
//     · POST /api/ai/report-summary   → 把金额发给大模型, 生成��� AI 建议里带金额
//
// 这里把闸门下沉到**数据出口**: 无论从哪个接口取数, 没有量化权限就拿不到数字。
// 口径统一: 风险**数量**(高/中/低各几项)始终可见 —— 那是合规体检的基本盘;
// 被闸住的是**金额与占比**(方法论量化的付费产出)。
// =====================================================

/** 需要被闸住的顶层量化字段 */
export const QUANTIFIED_REPORT_FIELDS = [
  'totalImpactCents',
  'revenueImpactPct',
  'profitImpactPct',
] as const;

/** 被闸住时的占位文案 */
export const QUANTIFICATION_LOCKED_TEXT = '（专业年包专属）';

/** 把 summaryJson 里的量化数字清掉(保留风险数量与结构) */
export function redactSummaryJson(summaryJson: string | null | undefined): string | null {
  if (!summaryJson) return summaryJson ?? null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(summaryJson) as Record<string, unknown>;
  } catch {
    return null;
  }

  const summary = parsed.summary as Record<string, unknown> | undefined;
  if (summary && typeof summary === 'object') {
    const s = { ...summary };
    s.totalImpactCents = null;
    s.revenueImpactPct = null;
    s.profitImpactPct = null;
    const breakdown = s.breakdown;
    if (Array.isArray(breakdown)) {
      s.breakdown = breakdown.map((b) => {
        if (!b || typeof b !== 'object') return b;
        const item = b as Record<string, unknown>;
        const result =
          item.result && typeof item.result === 'object'
            ? { ...(item.result as Record<string, unknown>) }
            : undefined;
        if (result) {
          result.impactCents = null;
          result.narrative = null;
        }
        return { ...item, result };
      });
    }
    parsed.summary = s;
  }

  // AI 建议里带金额, 无量化权限时不能给(是否含金额由 aiAdviceQuantified 标记)
  if (parsed.aiAdviceQuantified === true) {
    delete parsed.aiAdvice;
    delete parsed.aiAdviceAt;
  }

  return JSON.stringify(parsed);
}

type AnswerLike = {
  impactCents?: number | null;
  impactNarrative?: string | null;
  [k: string]: unknown;
};

type ReportLike = {
  totalImpactCents?: number | null;
  revenueImpactPct?: number | null;
  profitImpactPct?: number | null;
  summaryJson?: string | null;
  run?: { answers?: AnswerLike[] } | null;
  [k: string]: unknown;
};

/**
 * 对报告对象做量化脱敏。
 * @param allowed 是否拥有量化权限(hasMethodologyAccess 的结果)
 */
export function redactReportQuantification<T extends ReportLike>(report: T, allowed: boolean): T {
  if (allowed) return report;
  const out: T = { ...report };
  out.totalImpactCents = null;
  out.revenueImpactPct = null;
  out.profitImpactPct = null;
  out.summaryJson = redactSummaryJson(report.summaryJson);
  if (report.run?.answers) {
    out.run = {
      ...report.run,
      answers: report.run.answers.map((a) => ({
        ...a,
        impactCents: null,
        impactNarrative: null,
      })),
    };
  }
  return out;
}

/**
 * 生成导出用的汇总数值。
 * 无量化权限时金额/占比为 null, 由渲染层显示占位说明。
 */
export function buildExportTotals(
  report: {
    totalImpactCents: number;
    highRiskCount: number;
    midRiskCount: number;
    lowRiskCount: number;
    revenueImpactPct: number | null;
    profitImpactPct: number | null;
  },
  allowed: boolean,
) {
  return {
    totalImpactCents: allowed ? report.totalImpactCents : null,
    revenueImpactPct: allowed ? (report.revenueImpactPct ?? 0) : null,
    profitImpactPct: allowed ? (report.profitImpactPct ?? 0) : null,
    high: report.highRiskCount,
    mid: report.midRiskCount,
    low: report.lowRiskCount,
    quantified: allowed,
  };
}

/**
 * 生成导出用的摘要要点。
 * 无量化权限时, 砍掉带金额的那一条, 避免"金额以文字形式"漏出去。
 *
 * ⚠ 2026-11-29: `legacy` 是这份报告里的**存量旧口径金额**(修复前
 *   「按风险等级粗估」兜底公式算出来的)。如果报告里有这种金额, 这一条
 *   摘要要点就**不能再说"全部按《行业分析方法论》折算"** —— 那与
 *   报告里的「量化金额口径说明」自相矛盾(客户最常转发的就是这几条要点)。
 */
export function buildSummaryBullets(
  report: {
    totalImpactCents: number;
    highRiskCount: number;
    midRiskCount: number;
    lowRiskCount: number;
    revenueImpactPct: number | null;
    profitImpactPct: number | null;
  },
  allowed: boolean,
  legacy?: { legacyItemCount: number; legacyImpactCents: number } | null,
): string[] {
  const bullets = [
    `本报告共识别 ${report.highRiskCount} 项高风险 / ${report.midRiskCount} 项中风险 / ${report.lowRiskCount} 项低风险事项。`,
  ];
  if (allowed) {
    const legacyCents = legacy ? Math.max(0, Math.trunc(Number(legacy.legacyImpactCents) || 0)) : 0;
    const legacyNote =
      legacyCents > 0
        ? `(其中 ¥${(legacyCents / 100).toLocaleString()} 为修复前粗估口径估算, 详见上文口径说明)`
        : '';
    bullets.push(
      `按《行业分析方法论》折算, 年化现金流损失约 ¥${(report.totalImpactCents / 100).toLocaleString()}${legacyNote}, 占公司年度净利润约 ${((report.profitImpactPct ?? 0) * 100).toFixed(2)}%。`,
    );
  }
  bullets.push(
    `建议在 30 日内组建 HR/法务/工会合规专项小组, 完成高风险事项的责任分配与整改计划。`,
    `本平台支持按月更新底稿, 可作为年度合规自查、IPO/投融资尽调、突发争议复盘的留档。`,
  );
  return bullets;
}
