// =====================================================
// 财务模型 · 序列化 / 清洗 (2026-11-14)
// =====================================================
// 纯函数, 不依赖数据库 —— 所以可以脱离数据库实跑验证。
//
// 这里是**用户输入进入系统的唯一入口**: 所有金额、年份、假设都要先过这一层。
// 为什么要这么严:
//   - NaN / Infinity 进了引擎, 会污染整条预测链, 而且不报错;
//   - 任意键的 years 会被当成表头, 撑爆存储;
//   - 假设里塞进奇怪的键, 引擎虽然只读自己那几个, 但存进库就是脏数据。
//
// ⚠ 存进库的是**客户原始录入值**(单位由用户自己选, 引擎内部单位无关),
//   这里不做任何单位换算 —— 换算只在展示层做。
// =====================================================

import type {
  FinanceAssumptions,
  FinanceComplianceInput,
  FinanceResult,
  FinanceRevenueLine,
} from './engine';
import { isIndustryOption } from './industry';

/** 安全解析 JSON, 失败返回默认值 */
export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw);
    return v == null ? fallback : (v as T);
  } catch {
    return fallback;
  }
}

/** 清洗科目值: 只保留有限数字, 去掉 NaN / Infinity / 空键 */
export function sanitizeValues(
  input: unknown,
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [key, row] of Object.entries(input as Record<string, unknown>)) {
    if (!key || !row || typeof row !== 'object' || Array.isArray(row)) continue;
    const clean: Record<string, number> = {};
    for (const [year, v] of Object.entries(row as Record<string, unknown>)) {
      // ⚠ null / undefined / 空串 = **没有填**, 不能当成 0。
      //   Number(null) === 0, 不挡住的话, 用户没填的格子会变成 0,
      //   毛利率和费用率会被静默算错 —— 这是最危险的一种脏数据。
      if (v === null || v === undefined || v === '') continue;
      if (typeof v === 'boolean') continue;
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(n)) continue;
      clean[year] = n;
    }
    if (Object.keys(clean).length) out[key] = clean;
  }
  return out;
}

/** 清洗年份列表: 只接受 4 位年份(可带 E 后缀), 去重排序 */
export function sanitizeYears(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const set = new Set<string>();
  for (const y of input) {
    const s = String(y ?? '').trim();
    if (/^\d{4}[Ee]?$/.test(s)) set.add(s);
  }
  return [...set].sort();
}

/** 允许进入引擎的假设键 */
const ASSUMPTION_NUM_KEYS = [
  'forecast_years',
  'window',
  'revenue_growth',
  'gross_margin',
  'tax_rate',
  'depreciation_rate',
  'interest_rate',
  'dividend_payout',
  'discount_rate',
  'terminal_growth',
  'capex_ratio',
] as const;

/** 假设里允许取 'auto' 的键 */
const ASSUMPTION_AUTO_KEYS = [
  'revenue_growth',
  'gross_margin',
  'tax_rate',
] as const;

/**
 * 清洗合规敞口输入
 *
 * ⚠ 只放行四个键, 且金额必须是非负有限数:
 *   - annual_exposure: 年化敞口(必填, <= 0 直接丢弃整个对象)
 *   - remediation: 一次性整改投入(可选; 0 是合法值 —— 「整改不花钱」)
 *   - label / source_report_id: 文本, 截断
 *
 * 这层是**用户输入进入系统的唯一入口**, 不能让任意键混进 assumptionsJson。
 */
export function sanitizeCompliance(
  input: unknown,
): FinanceComplianceInput | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const src = input as Record<string, unknown>;

  const exposure = toFiniteNumber(src.annual_exposure);
  if (exposure == null || exposure <= 0) return undefined;

  const out: FinanceComplianceInput = { annual_exposure: exposure };

  const remediation = toFiniteNumber(src.remediation);
  if (remediation != null && remediation >= 0) out.remediation = remediation;

  if (typeof src.label === 'string') {
    const t = src.label.trim();
    if (t) out.label = t.slice(0, 80);
  }
  if (typeof src.source_report_id === 'string') {
    const t = src.source_report_id.trim();
    if (t) out.source_report_id = t.slice(0, 40);
  }

  return out;
}

/** 任意输入 → 有限数字(不是数字 / 空 / NaN 一律 null) */
function toFiniteNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 清洗「年份 → 数字」的小映射(驱动线的 qty/price 兼容结构) */
function sanitizeYearMap(input: unknown): Record<string, number> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const out: Record<string, number> = {};
  for (const [year, v] of Object.entries(input as Record<string, unknown>)) {
    if (!year || year.length > 16) continue;
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'boolean') continue;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) continue;
    out[year] = n;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * 清洗收入驱动线(量价拆解)
 *
 * 白名单字段: name / baseQty / basePrice / qty / price / periodFactor /
 *             qtyGrowth / priceGrowth
 * 约束:
 *   - 最多 50 条(正常业务 3~5 条; 上限是防「传 1 万条把库撑爆」)
 *   - baseQty / basePrice 必须 ≥ 0(负的量价没有业务含义)
 *   - periodFactor 必须 > 0 —— **0 会让整条线的收入变成 0**, 静默把预测打穿
 *   - 增长率限在 -100% ~ +1000%
 *   - 名称空着就补一个序号名(而不是把这一行丢掉 —— 丢行会让用户正在填的内容消失)
 */
export function sanitizeRevenueLines(input: unknown): FinanceRevenueLine[] {
  if (!Array.isArray(input)) return [];
  const out: FinanceRevenueLine[] = [];
  for (const raw of input.slice(0, 50)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const src = raw as Record<string, unknown>;
    const nameRaw = typeof src.name === 'string' ? src.name.trim() : '';
    const line: FinanceRevenueLine = {
      name: nameRaw ? nameRaw.slice(0, 40) : `驱动线 ${out.length + 1}`,
    };

    const baseQty = toFiniteNumber(src.baseQty);
    if (baseQty != null && baseQty >= 0) line.baseQty = baseQty;
    const basePrice = toFiniteNumber(src.basePrice);
    if (basePrice != null && basePrice >= 0) line.basePrice = basePrice;

    const qty = sanitizeYearMap(src.qty);
    if (qty) line.qty = qty;
    const price = sanitizeYearMap(src.price);
    if (price) line.price = price;

    const factor = toFiniteNumber(src.periodFactor);
    line.periodFactor = factor != null && factor > 0 && factor <= 1000 ? factor : 1;

    const qtyGrowth = toFiniteNumber(src.qtyGrowth);
    if (qtyGrowth != null && qtyGrowth >= -1 && qtyGrowth <= 10) line.qtyGrowth = qtyGrowth;
    const priceGrowth = toFiniteNumber(src.priceGrowth);
    if (priceGrowth != null && priceGrowth >= -1 && priceGrowth <= 10) line.priceGrowth = priceGrowth;

    out.push(line);
  }
  return out;
}

/**
 * 清洗假设: 只保留引擎认识的键, 数值必须有限。
 * 'auto' 只对少数几个键有意义(比率类)。
 */
export function sanitizeAssumptions(input: unknown): FinanceAssumptions {
  const out: Record<string, unknown> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out as FinanceAssumptions;
  const src = input as Record<string, unknown>;

  for (const k of ASSUMPTION_NUM_KEYS) {
    const v = src[k];
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') {
      const t = v.trim();
      if (!t) continue;
      // 'auto' 只在白名单键上放行
      if (t.toLowerCase() === 'auto') {
        if ((ASSUMPTION_AUTO_KEYS as readonly string[]).includes(k)) out[k] = 'auto';
        continue;
      }
      // 数字字符串("3")按数字处理, 与 sanitizeValues 保持一致
      const n = Number(t);
      if (!Number.isFinite(n)) continue;
      out[k] = n;
      continue;
    }
    if (typeof v === 'boolean') continue;
    const n = Number(v);
    if (!Number.isFinite(n)) continue;
    out[k] = n;
  }

  // 显式的 'auto'(不是通过上面的数字分支)
  for (const k of ASSUMPTION_AUTO_KEYS) {
    if (src[k] === 'auto') out[k] = 'auto';
  }

  // 合规敞口: 走单独的白名单清洗(它是嵌套对象, 不能跟标量假设一个套路)
  const compliance = sanitizeCompliance(src.compliance);
  if (compliance) out.compliance = compliance;

  // 收入驱动线: 数组结构, 同样单独清洗
  const lines = sanitizeRevenueLines(src.revenue_lines);
  if (lines.length) out.revenue_lines = lines;

  // 行业适配(方法论第六章): 白名单 slug, 非法值直接丢掉(不报错, 静默回落通用口径)
  if (isIndustryOption(src.industry)) out.industry = src.industry;

  return out as FinanceAssumptions;
}

/** 一年的关键指标 */
export interface FinanceMetrics {
  revenue: number | null;
  grossMargin: number | null;
  netMargin: number | null;
  netProfit: number | null;
  operatingCashFlow: number | null;
  freeCashFlow: number | null;
  debtRatio: number | null;
  cashBalance: number | null;
}

export interface FinanceSummary {
  /** 最后**历史**年(客户已知的真实经营数据) */
  latestYear: string | null;
  /** 最后**预测**年(没有预测则为 null) */
  latestForecastYear: string | null;
  /** 主指标: 优先取最后预测年, 没有预测则取最后历史年 */
  revenue: number | null;
  grossMargin: number | null;
  netMargin: number | null;
  netProfit: number | null;
  operatingCashFlow: number | null;
  freeCashFlow: number | null;
  debtRatio: number | null;
  cashBalance: number | null;
  /** 最后历史年的指标(用于「实际 vs 预测」对照) */
  history: FinanceMetrics;
  errorCount: number;
  warnCount: number;
  infoCount: number;
  balanceOk: boolean;
}

/** 取某一行的关键指标 */
function metricsOf(row: FinanceResult['rows'][number] | undefined): FinanceMetrics {
  const ind = (key: string): number | null => {
    const v = row?.indicators?.[key];
    return typeof v === 'number' ? v : null;
  };
  const inc = (key: string): number | null => {
    const v = row?.income?.[key];
    return typeof v === 'number' ? v : null;
  };
  return {
    revenue: inc('revenue'),
    grossMargin: ind('gross_margin'),
    netMargin: ind('net_margin'),
    netProfit: inc('net_profit'),
    operatingCashFlow: ind('operating_cash_flow'),
    freeCashFlow: ind('free_cash_flow'),
    debtRatio: ind('debt_ratio'),
    cashBalance: ind('cash_balance'),
  };
}

/** 引擎结果 → 看板摘要 */
export function summarize(result: FinanceResult): FinanceSummary {
  const rows = result.rows ?? [];
  const historyRows = rows.filter((r) => !r.forecast);
  const forecastRows = rows.filter((r) => r.forecast);
  const lastHistory = historyRows[historyRows.length - 1];
  const lastForecast = forecastRows[forecastRows.length - 1];
  const focus = lastForecast ?? lastHistory;
  const m = metricsOf(focus);
  const d = result.diagnostics ?? [];

  return {
    latestYear: lastHistory?.year ?? null,
    latestForecastYear: lastForecast?.year ?? null,
    revenue: m.revenue,
    grossMargin: m.grossMargin,
    netMargin: m.netMargin,
    netProfit: m.netProfit,
    operatingCashFlow: m.operatingCashFlow,
    freeCashFlow: m.freeCashFlow,
    debtRatio: m.debtRatio,
    cashBalance: m.cashBalance,
    history: metricsOf(lastHistory),
    errorCount: d.filter((x) => x.level === 'error').length,
    warnCount: d.filter((x) => x.level === 'warn').length,
    infoCount: d.filter((x) => x.level === 'info').length,
    balanceOk: Object.values(result.checks?.balance ?? {}).every((v) => Math.abs(v) < 0.01),
  };
}
