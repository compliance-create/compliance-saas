// =====================================================
// 财务模型 · 共享取数口径 (2026-11-15)
// =====================================================
// 为什么单独抽一个模块:
//   经营看板(屏幕) 和 导出的 Excel 必须显示**同一个数**。
//   以前取数规则只写在 Dashboard 组件里, 导出功能一落地就会开始漂移 ——
//   屏幕改了口径、导出没跟着改, 客户拿着文件跟页面对不上, 比没有导出更糟。
//   所以取数规则只写这一份, 两边都调。
//
// 纯函数, 不依赖数据库 —— 可以脱离数据库实跑验证。
// =====================================================

import type {
  FinanceComplianceResult,
  FinanceRevenueLine,
  FinanceYearRow,
} from './engine';
import { ACCOUNT_MAP } from './accounts';
import {
  FINANCE_INDUSTRIES,
  FINANCE_NOTES,
  INDUSTRY_FORECAST_INPUT_KEYS,
  LAYER_REPLACEMENT,
  PORTING_NOTES,
  getIndustry,
  isIndustryOption,
  type FinanceIndustryOption,
  type IndustryDriverTemplate,
  type LayerReplacement,
  type PortingNote,
} from './industry';

/** 取某个表里的金额(只接受有限数字) */
export function pickNum(
  rec: Record<string, number> | undefined,
  key: string,
): number | null {
  if (!rec) return null;
  const v = rec[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 取某个指标(指标表里允许 null) */
export function pickIndicator(
  rec: Record<string, number | null> | undefined,
  key: string,
): number | null {
  if (!rec) return null;
  const v = rec[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 预测年列头: 引擎给的年份可能已经带 E, 没有就补一个 */
export function yearLabel(row: FinanceYearRow): string {
  return row.forecast && !/[Ee]$/.test(row.year) ? `${row.year}E` : row.year;
}

/**
 * 看板口径: 指标取「最后一个预测年」; 没有预测年就退回最后一年。
 *
 * 注意是**最后一个**预测年(不是第一个), 也不取历史年 ——
 * 屏幕上的 6 张指标卡就是这个口径, 导出必须一样。
 */
export function pickFocusRow(
  rows: FinanceYearRow[] | null | undefined,
): FinanceYearRow | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r && r.forecast) return r;
  }
  return rows[rows.length - 1] ?? null;
}

/**
 * 现金循环天数: 引擎给了 cash_cycle 就用; 没给就 DSO + DIO − DPO
 *
 * ⚠ 2026-11-16 修: **任一缺失就返回 null**, 不能拿 0 顶上。
 *   引擎自己的口径是对的(engine.ts: dso/dio/dpo 三个都成立才算 cash_cycle),
 *   但这个函数以前有个「兜底」: 缺的按 0 算。
 *   于是**没录存货**时 DIO = 0 → 结果是 DSO − DPO = **-17 天** ——
 *   屏幕上显示「-17 天」, 看着像"回款极快、现金周期极短", 实际是**根本没这个数**。
 *   假天数比没有数字危险: 用户会拿它跟同行比。
 *   缺哪一项就说缺哪一项(指标卡副标题会写明), 不显示假数。
 */
export function cashCycleOf(
  row: FinanceYearRow | null | undefined,
): number | null {
  if (!row) return null;
  const direct = pickIndicator(row.indicators, 'cash_cycle');
  if (direct != null) return direct;
  const dso = pickIndicator(row.indicators, 'dso');
  const dio = pickIndicator(row.indicators, 'dio');
  const dpo = pickIndicator(row.indicators, 'dpo');
  // 三项必须齐全: 少一个就算不出这个周期
  if (dso == null || dio == null || dpo == null) return null;
  return dso + dio - dpo;
}

export type MetricKind = 'amount' | 'ratio' | 'days';

export interface DashboardMetricDef {
  label: string;
  kind: MetricKind;
  /** 卡片副标题(口径说明) */
  sub: (row: FinanceYearRow) => string;
  /** 取值 */
  pick: (row: FinanceYearRow) => number | null;
  /** 负数标红 */
  negative: (row: FinanceYearRow) => boolean;
}

/**
 * 经营看板的 6 张指标卡(顺序 = 屏幕上的顺序)。
 *
 * ⚠ 经营现金流的取数顺序**故意**和逐年明细表不一样:
 *   指标卡 → indicators.operating_cash_flow 优先, cashflow.cfo 兜底
 *   明细表 → cashflow.cfo 优先, indicators.operating_cash_flow 兜底
 *   引擎算出来两者相等, 但缺项时表现不同 —— 导出要跟屏幕一模一样,
 *   所以这里原样保留, 不「顺手统一」(统一了就跟屏幕对不上了)。
 */
export const DASHBOARD_METRICS: DashboardMetricDef[] = [
  {
    label: '营业收入',
    kind: 'amount',
    sub: (r) => r.year,
    pick: (r) => pickNum(r.income, 'revenue'),
    negative: (r) => (pickNum(r.income, 'revenue') ?? 0) < 0,
  },
  {
    label: '毛利率',
    kind: 'ratio',
    sub: () => '毛利 ÷ 营业收入',
    pick: (r) => pickIndicator(r.indicators, 'gross_margin'),
    negative: () => false,
  },
  {
    label: '净利率',
    kind: 'ratio',
    sub: () => '净利润 ÷ 营业收入',
    pick: (r) => pickIndicator(r.indicators, 'net_margin'),
    negative: (r) => (pickIndicator(r.indicators, 'net_margin') ?? 0) < 0,
  },
  {
    label: '经营现金流',
    kind: 'amount',
    sub: () => '经营活动现金流净额',
    pick: (r) =>
      pickIndicator(r.indicators, 'operating_cash_flow') ?? pickNum(r.cashflow, 'cfo'),
    negative: (r) =>
      (pickIndicator(r.indicators, 'operating_cash_flow') ??
        pickNum(r.cashflow, 'cfo') ??
        0) < 0,
  },
  {
    label: '资产负债率',
    kind: 'ratio',
    sub: () => '总负债 ÷ 总资产',
    pick: (r) => pickIndicator(r.indicators, 'debt_ratio'),
    negative: () => false,
  },
  {
    label: '现金循环天数',
    kind: 'days',
    // ⚠ 算不出的时候要**说清楚为什么算不出**, 而不是显示一个假天数
    sub: (r) =>
      cashCycleOf(r) == null
        ? '缺存货 / 应收 / 应付任一项时不显示'
        : 'DSO + DIO − DPO',
    pick: (r) => cashCycleOf(r),
    negative: () => false,
  },
];

export interface DashboardTableRowDef {
  label: string;
  pick: (row: FinanceYearRow) => number | null;
}

/** 经营看板的「逐年经营明细」行(顺序 = 屏幕上的顺序) */
export const DASHBOARD_TABLE_ROWS: DashboardTableRowDef[] = [
  { label: '营业收入', pick: (r) => pickNum(r.income, 'revenue') },
  { label: '营业成本', pick: (r) => pickNum(r.income, 'cogs') },
  { label: '毛利', pick: (r) => pickNum(r.income, 'gross_profit') },
  { label: '营业利润', pick: (r) => pickNum(r.income, 'operating_profit') },
  { label: '净利润', pick: (r) => pickNum(r.income, 'net_profit') },
  {
    label: '经营活动现金流',
    pick: (r) =>
      pickNum(r.cashflow, 'cfo') ?? pickIndicator(r.indicators, 'operating_cash_flow'),
  },
];

// =====================================================
// 合规敞口 · 屏幕与导出同源的取数口径
// =====================================================
// 为什么要单独一份:
//   「风险 → 金额 → 现金流缺口」这条链要在屏幕上看, 也要在导出的 Excel 里看,
//   两边必须显示同一个数 —— 口径只写这一份。

/** 只取带合规对照的预测年(历史年没有合规对照) */
export function complianceRows(
  rows: FinanceYearRow[] | null | undefined,
): FinanceYearRow[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter((r) => r.forecast && r.compliance);
}

export interface ComplianceTableRowDef {
  label: string;
  pick: (row: FinanceYearRow) => number | null;
  /** 负数标红 */
  negative: (row: FinanceYearRow) => boolean;
}

/**
 * 合规对照的逐年行(顺序 = 屏幕上的顺序)
 *
 * 口径说明:
 *   - 基准情景 = 不带合规敞口的推演(引擎算出来的那个结果)
 *   - 不整改   = 每个预测年都扣年化敞口
 *   - 整改后   = 第一年扣一次性整改投入, 之后不再有敞口
 */
export const COMPLIANCE_TABLE_ROWS: ComplianceTableRowDef[] = [
  {
    label: '基准情景 · 期末现金',
    pick: (r) => pickIndicator(r.indicators, 'cash_balance'),
    negative: (r) => (pickIndicator(r.indicators, 'cash_balance') ?? 0) < 0,
  },
  {
    label: '不整改 · 期末现金',
    pick: (r) => r.compliance?.unmitigated.cash ?? null,
    negative: (r) => (r.compliance?.unmitigated.cash ?? 0) < 0,
  },
  {
    label: '不整改 · 现金缺口',
    pick: (r) => r.compliance?.unmitigated.gap ?? null,
    negative: (r) => (r.compliance?.unmitigated.gap ?? 0) > 0,
  },
  {
    label: '整改后 · 期末现金',
    pick: (r) => r.compliance?.mitigated.cash ?? null,
    negative: (r) => (r.compliance?.mitigated.cash ?? 0) < 0,
  },
  {
    label: '整改后 · 现金缺口',
    pick: (r) => r.compliance?.mitigated.gap ?? null,
    negative: (r) => (r.compliance?.mitigated.gap ?? 0) > 0,
  },
  {
    label: '敞口累计侵蚀现金',
    pick: (r) => r.compliance?.deltaUnmitigated ?? null,
    negative: (r) => (r.compliance?.deltaUnmitigated ?? 0) < 0,
  },
];

/** 合规对照的顶部结论卡(口径 = 引擎结果, 不在界面里二次计算) */
export interface ComplianceSummaryCard {
  key: string;
  label: string;
  sub: string;
  /** 金额类取数; kind='text' 的卡由组件自己拼文案 */
  pick: (c: FinanceComplianceResult) => number | null;
  kind: 'amount' | 'text';
  /** 负数/大于 0 需要标红的判断 */
  alert: (c: FinanceComplianceResult) => boolean;
}

export const COMPLIANCE_SUMMARY_CARDS: ComplianceSummaryCard[] = [
  {
    key: 'exposure',
    label: '年化合规敞口',
    sub: '不整改时每年发生的损失',
    pick: (c) => c.annualExposure,
    kind: 'amount',
    alert: () => false,
  },
  {
    key: 'maxGap',
    label: '不整改现金缺口',
    sub: '预测期内最大缺口(需外部补足)',
    pick: (c) => (c.unmitigated.maxGap > 0 ? c.unmitigated.maxGap : null),
    kind: 'amount',
    alert: (c) => c.unmitigated.maxGap > 0,
  },
  {
    key: 'remediation',
    label: '一次性整改投入',
    sub: '律师费 / 补签合同 / 补缴等',
    pick: (c) => c.remediation,
    kind: 'amount',
    alert: () => false,
  },
  {
    key: 'payback',
    label: '整改回本',
    sub: '整改投入多久被敞口抵回来',
    pick: (c) => c.paybackYears,
    kind: 'text',
    alert: (c) => c.paybackYears == null && c.remediation != null,
  },
];

// =====================================================
// 收入驱动线 · 屏幕与导出同源的取数口径
// =====================================================
// 量价拆解的算式只写这一份: 录入面板、导出的第 10 张表都调它。
// 以前每次「加一个展示位」都是重新写一遍算式, 迟早漂移 ——
// 客户在面板上看到 84 万、在 Excel 里看到 42 万, 比没有这个功能更糟。
//
// 算式与引擎(engine.ts 的 forecastRevenueFromLines)一致:
//   基期年收入   = 量 × 价 × 期间系数
//   第1预测年收入 = 基期年收入 × (1 + 量增长) × (1 + 价增长)
//     ⚠ 外推一次(不是零次): 引擎的循环是 `for (t = 0; t <= fi; t++)`,
//       第一个预测年(fi=0)也会外推一次, 这里必须跟它一样。

export interface RevenueLineView {
  name: string;
  baseQty: number | null;
  basePrice: number | null;
  periodFactor: number;
  qtyGrowth: number | null;
  priceGrowth: number | null;
  /** 基期年收入 = 量 × 价 × 期间系数 */
  baseAmount: number | null;
  /** 第 1 个预测年的收入 */
  firstForecastAmount: number | null;
}

/** 驱动线 → 可展示的视图(带算好的金额) */
export function revenueLineViews(
  lines: FinanceRevenueLine[] | null | undefined,
): RevenueLineView[] {
  return (lines ?? []).map((l, i) => {
    const factor =
      typeof l.periodFactor === 'number' &&
      Number.isFinite(l.periodFactor) &&
      l.periodFactor > 0
        ? l.periodFactor
        : 1;
    const qty =
      typeof l.baseQty === 'number' && Number.isFinite(l.baseQty) && l.baseQty >= 0
        ? l.baseQty
        : null;
    const price =
      typeof l.basePrice === 'number' &&
      Number.isFinite(l.basePrice) &&
      l.basePrice >= 0
        ? l.basePrice
        : null;
    const qg =
      typeof l.qtyGrowth === 'number' && Number.isFinite(l.qtyGrowth) ? l.qtyGrowth : null;
    const pg =
      typeof l.priceGrowth === 'number' && Number.isFinite(l.priceGrowth)
        ? l.priceGrowth
        : null;
    const baseAmount = qty != null && price != null ? qty * price * factor : null;
    const firstForecastAmount =
      baseAmount == null ? null : baseAmount * (1 + (qg ?? 0)) * (1 + (pg ?? 0));
    return {
      name: l.name || `驱动线 ${i + 1}`,
      baseQty: qty,
      basePrice: price,
      periodFactor: factor,
      qtyGrowth: qg,
      priceGrowth: pg,
      baseAmount,
      firstForecastAmount,
    };
  });
}

/** 驱动线汇总: 条数 / 填全了几条 / 基期合计 / 第 1 预测年合计 */
export function revenueLineSummary(views: RevenueLineView[]): {
  count: number;
  complete: number;
  baseTotal: number;
  firstTotal: number;
} {
  let baseTotal = 0;
  let firstTotal = 0;
  let complete = 0;
  for (const v of views) {
    if (v.baseAmount != null) {
      baseTotal += v.baseAmount;
      complete += 1;
    }
    if (v.firstForecastAmount != null) firstTotal += v.firstForecastAmount;
  }
  return { count: views.length, complete, baseTotal, firstTotal };
}

/** 科目 key → 中文名 */
export function accountLabel(key: string): string {
  return ACCOUNT_MAP.get(key)?.label ?? key;
}

/**
 * 录入草稿(文本) → 数值(引擎要的值)
 *
 * ⚠ 口径只写这一份: 工作台保存模型、行业适配面板判断「科目录了没」,
 *   两边都用它 —— 面板说「已录」而保存时算成没录, 就是两处口径漂移。
 */
export function draftValues(
  draft: Record<string, Record<string, string>> | null | undefined,
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [key, row] of Object.entries(draft ?? {})) {
    const cells: Record<string, number> = {};
    for (const [year, text] of Object.entries(row ?? {})) {
      const t = String(text ?? '').trim();
      if (!t) continue;
      const n = Number(t);
      if (Number.isFinite(n)) cells[year] = n;
    }
    if (Object.keys(cells).length) out[key] = cells;
  }
  return out;
}

// =====================================================
// 行业适配 · 屏幕与导出同源的取数口径
// =====================================================
// 行业适配面板和导出的「行业适配」表显示的必须是同一份内容 ——
// 方法论原文、关键科目、驱动线建议、口径提醒, 全部只在这里组装一次。

/** 关键科目的录入状态 */
export interface IndustryAccountStatus {
  /** 科目字典 key */
  key: string;
  /** 科目中文名 */
  label: string;
  /** 方法论原文对这个科目的说明 */
  note: string;
  /** 已经录了(历史年里至少有一个数) */
  filled: boolean;
  /** 直接参与预测外推(缺了会让预测失真) */
  forecastInput: boolean;
}

export interface IndustryAdaptationView {
  /** 当前选项(通用时是 'generic') */
  slug: FinanceIndustryOption;
  /** 行业名 */
  name: string;
  /** 方法论原文的收入驱动树; 通用口径下为空串 */
  revenueTree: string;
  /** 可套用的驱动线建议 */
  drivers: IndustryDriverTemplate[];
  /** 关键科目 + 录入状态 */
  keyAccounts: IndustryAccountStatus[];
  /** 「特别注意」原文 */
  cautions: string[];
  /** 四层输入替换清单(方法论 6.1) */
  layers: LayerReplacement[];
  /** 移植细节(方法论 6.5) */
  portingNotes: PortingNote[];
  /** 通用说明(含「金融业不适用」) */
  notes: string[];
  /** 关键科目里还没录的数量 */
  missingCount: number;
  /** 其中「直接参与外推」还没录的数量 */
  missingForecastCount: number;
}

/** 某科目在录入数据里有没有数(任意一年有有限数字就算录了) */
function accountFilled(
  values: Record<string, Record<string, number>> | null | undefined,
  key: string,
): boolean {
  const row = values?.[key];
  if (!row) return false;
  return Object.values(row).some(
    (v) => typeof v === 'number' && Number.isFinite(v),
  );
}

/**
 * 行业适配视图 —— 屏幕与导出共用
 *
 * ⚠ 通用口径('generic' / 不填)下:
 *   - 不给行业名、不给驱动树、不给关键科目 —— 没有行业就没有「该录什么」
 *   - 但**四层输入清单、移植细节、通用说明照样给**(它们与行业无关)
 */
export function industryAdaptationView(
  industry: unknown,
  values: Record<string, Record<string, number>> | null | undefined,
): IndustryAdaptationView {
  const slug: FinanceIndustryOption = isIndustryOption(industry) ? industry : 'generic';
  const ind = getIndustry(slug);

  const keyAccounts: IndustryAccountStatus[] = ind
    ? ind.keyAccounts.map((ka) => ({
        key: ka.key,
        label: accountLabel(ka.key),
        note: ka.note,
        filled: accountFilled(values, ka.key),
        forecastInput: INDUSTRY_FORECAST_INPUT_KEYS.has(ka.key),
      }))
    : [];

  return {
    slug,
    name: ind ? ind.name : '通用(不指定行业)',
    revenueTree: ind ? ind.revenueTree : '',
    drivers: ind ? ind.drivers : [],
    keyAccounts,
    cautions: ind ? ind.cautions : [],
    layers: LAYER_REPLACEMENT,
    portingNotes: PORTING_NOTES,
    notes: FINANCE_NOTES,
    missingCount: keyAccounts.filter((k) => !k.filled).length,
    missingForecastCount: keyAccounts.filter((k) => !k.filled && k.forecastInput).length,
  };
}

/** 全部行业(导出表里做对照用) */
export function allIndustryNames(): string[] {
  return FINANCE_INDUSTRIES.map((i) => i.name);
}
