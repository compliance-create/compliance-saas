// =====================================================
// 财务模型 · 计算引擎 (2026-11-14)
// =====================================================
// 纯函数: 输入客户录入的原始经营数据 → 输出三表预测 + 经营指标 + 风险诊断。
// 不碰数据库、不发网络请求, 所以可以脱离数据库实跑验证。
//
// 公式范式全部来自《财务模型逻辑架构与跨行业建模方法论》(2026-11-12):
//   P1  收入驱动: 量 × 价 × 期间系数
//   P2  假设外推: 滚动窗口均值回归 (窗口右端停在预测年前一年)
//   P3  比率假设的历史倒推 (费用率 / 毛利率 / 占用率)
//   P4  成本费用: 收入 × 费率
//   P5/P6 营运资金: 期末余额 = 驱动基数 × 占用率  ← 有意规范化, 见下方说明
//   P7  长期资产: 期初 + 资本开支 − 折旧 = 期末
//   P10 有息债务与利息: 期初 × 利率
//   P11 所有者权益: 期初 + 净利润 − 分红 = 期末
//   P12 现金流量桥: 净利润 − Δ营运资金 − 资本开支 + 利息净额
//   P13 货币资金轧差: 资产端与负债权益端的差额由现金吸收
//   P15 三表闭环校验: 资产 − 负债 − 权益 = 0
//
// ⚠ 符号约定(有意规范化, 见方法论 6.3 第 11 步):
//   **客户按中国利润表原样录入** —— 收入/收益类为正, 成本费用类为正(表示金额大小),
//   引擎算营业利润时按「收入 − 成本费用」逐项减, 与财报阅读习惯一致。
//   例外是**财务费用**: 保留原符号。负数 = 利息收入大于利息支出(净利息收入),
//   照原样减才对(中国移动历年财务费用都是负数)。
//   源模型里「历史正数、预测负数」两套并存, 是它自己被诊断出的结构性问题。
//   Excel 导入层会把除财务费用外的负数费用统一折算成正数金额。
//
// ⚠ 与源模型的一处**有意**差异 (方法论 6.3 第 11 步要求规范化):
//   源模型的营运资金是「累计原值 + 累计减值准备」口径(会计原值),
//   小微企业拿得到的是**净额**。这里改成余额驱动的占用率模型:
//     期末应收 = 营业收入 × 应收占收比
//     期末存货 = 营业成本 × 存货占成本比   ← 分母用成本, 与源模型一致
//     期末应付 = 营业收入 × 应付占收比
//   结果可直接解释成「周转天数」, 也让小微企业录得动。
// =====================================================

import {
  ACCOUNT_MAP,
  ASSET_KEYS,
  EQUITY_KEYS,
  LIABILITY_KEYS,
  type FinanceAccount,
} from './accounts';
import { getIndustry, INDUSTRY_FORECAST_INPUT_KEYS } from './industry';

// ---------------- 类型 ----------------

export interface FinanceRevenueLine {
  name: string;
  /** 各年销量(旧结构, 按年份存) */
  qty?: Record<string, number>;
  /** 各年单价(旧结构, 按年份存) */
  price?: Record<string, number>;
  /**
   * 基年销量 —— **不依赖年份**。
   *
   * 为什么不用 qty[lastHistory] 就完事:
   *   引擎只取「最后一个历史年」的量价当基数(外推的起点)。
   *   如果把它绑死在年份上, 用户改了历史年范围(多录一年 / 删一年),
   *   那条线的基数就取不到了 → 引擎算出 null → **整张预测表变成空白**,
   *   而且**不报任何错**(静默失效, 最难查的一类)。
   *   所以新录入一律存 baseQty/basePrice; qty/price 按年记录保留兼容。
   */
  baseQty?: number;
  /** 基年单价(同上) */
  basePrice?: number;
  /** 期间系数: 把「元/月/人」换算成年度, 默认 1 */
  periodFactor?: number;
  /** 量的年增长率(用于外推) */
  qtyGrowth?: number;
  /** 价的年增长率(用于外推) */
  priceGrowth?: number;
}

export interface FinanceInput {
  /** 科目 key → 年份 → 金额 */
  values: Record<string, Record<string, number>>;
  /** 收入驱动线(P1 量价拆解), 可选 */
  revenueLines?: FinanceRevenueLine[];
}

/**
 * 合规敞口输入 —— 把「风险量化」的金额接进财务模型
 *
 * 单位与模型一致(元 / 万元 / 亿元), **不做换算** —— 跟引擎里其它金额一个口径。
 *
 * ⚠ 这两个数必须是**用户填的真实数**, 平台不编造:
 *   - annual_exposure: 不整改的话, 每年会发生的合规损失(年化金额)
 *   - remediation: 一次性整改投入(律师费 / 补签合同 / 社保补缴 …)
 *   没有依据就留空 —— 引擎不给结论, 只给「你还没填」这一事实。
 */
export interface FinanceComplianceInput {
  /** 年化合规敞口(模型单位) */
  annual_exposure: number;
  /** 一次性整改投入(模型单位) */
  remediation?: number;
  /** 敞口来源标签(如「劳动合规审核 · 2026-03」) */
  label?: string;
  /** 来源审核报告 id */
  source_report_id?: string;
}

export interface FinanceAssumptions {
  /** 预测年数, 默认 3 */
  forecast_years?: number;
  /** P2 滚动窗口, 默认取 min(5, 历史年数) */
  window?: number;
  /** 收入增长率: 数字 = 固定值; 'auto' = 滚动均值回归(P2); undefined = auto */
  revenue_growth?: number | 'auto';
  /** 毛利率: 同上 */
  gross_margin?: number | 'auto';
  /** 所得税率 */
  tax_rate?: number | 'auto';
  /** 折旧率(占期初固定资产) */
  depreciation_rate?: number | 'auto';
  /** 有息负债年利率 */
  interest_rate?: number | 'auto';
  /** 股利支付率 0~1 */
  dividend_payout?: number;
  /** 资本开支(占收入比), undefined = 用历史滚动均值 */
  capex_ratio?: number | 'auto';
  /** 合规敞口(把审核量化的损失接进财务推演) */
  compliance?: FinanceComplianceInput;
  /**
   * 收入驱动线(量价拆解) —— 填了之后, **预测年**的收入改由「量 × 价」算出,
   * 不再单纯按历史增长率外推。
   * 历史年不受影响(历史年永远用用户录入的真实数)。
   */
  revenue_lines?: FinanceRevenueLine[];
  /**
   * 行业适配(方法论第六章 6.2「行业适配对照表」)
   *
   * 选了行业之后, 引擎会按该行业的「关键科目」检查录入完整度:
   *   - 直接参与外推的科目(存货/应收/应付/固定资产/有息负债)没录 → warn
   *     (缺了只能用兜底假设, 预测结果不能直接用)
   *   - 只影响资产负债勾稽的科目(合同负债/预付/应付票据/无形资产…)没录 → info
   *   - 行业「特别注意」的口径提醒 → info
   *
   * 'generic' 或不填 = 通用口径, 不做行业检查。
   */
  industry?: string;
}

export type DiagnosticLevel = 'info' | 'warn' | 'error';

export interface Diagnostic {
  level: DiagnosticLevel;
  code: string;
  title: string;
  detail: string;
  /** 可跳转的合规模块(与平台既有能力联动) */
  module?: 'labour' | 'contract' | 'tax' | null;
}

/** 某个情景下某一年的结果 */
export interface FinanceScenarioYear {
  /** 该年的经营现金流 */
  cfo: number | null;
  /** 该年的期末现金 */
  cash: number | null;
  /** 需要外部补足的现金缺口(期末现金为负时的绝对值, 否则 0) */
  gap: number;
}

/** 某一年的合规对照(只有预测年有) */
export interface FinanceYearCompliance {
  /** 不整改情景下, 本年的合规支出(= 年化敞口) */
  exposureCost: number;
  /** 整改后情景下, 本年的合规支出(只有第一个预测年有值 = 一次性整改投入) */
  remediationCost: number;
  /** 不整改情景 */
  unmitigated: FinanceScenarioYear;
  /** 整改后情景 */
  mitigated: FinanceScenarioYear;
  /** 相对基准情景的期末现金差额(负数 = 现金更少) */
  deltaUnmitigated: number | null;
  deltaMitigated: number | null;
}

/** 一个情景在整个预测期的汇总 */
export interface FinanceScenarioSummary {
  /** 各年期末现金 */
  cashByYear: Record<string, number>;
  /** 各年经营现金流 */
  cfoByYear: Record<string, number>;
  /** 各年现金缺口 */
  gapByYear: Record<string, number>;
  /** 第一个出现现金缺口的年份(没有则 null) */
  firstGapYear: string | null;
  /** 预测期内最大缺口 */
  maxGap: number;
  /** 相对基准情景的期末现金差额(逐年) */
  deltaByYear: Record<string, number>;
  /**
   * 各年「资产 − 负债 − 所有者权益」的差额。
   * 情景推演后这个数应该和基准情景一样(= 0 或同样的缺科目差额),
   * 用来证明**敞口没有把三表闭环打破**。
   */
  balanceCheck: Record<string, number>;
}

/** 合规敞口的完整推演结果 */
export interface FinanceComplianceResult {
  /** 年化合规敞口(模型单位) */
  annualExposure: number;
  /** 一次性整改投入(没填则 null) */
  remediation: number | null;
  /** 敞口来源标签 */
  label: string | null;
  /** 来源审核报告 id */
  sourceReportId: string | null;
  /** 不整改情景 */
  unmitigated: FinanceScenarioSummary;
  /** 整改后情景 */
  mitigated: FinanceScenarioSummary;
  /**
   * 整改投入的回本年数(1 = 第一个预测年)。
   * 判定口径: 整改后累计现金追平「不整改」累计现金的那一年 ——
   * 也就是说, 到这一年为止, 少付的敞口已经把整改投入赚回来了。
   * 预测期内追不平则 null。
   */
  paybackYears: number | null;
  /** 预测期最后一年, 整改相对不整改的累计现金差额(负数 = 没赚回来) */
  cumulativeSaving: number;
}

export interface FinanceYearRow {
  year: string;
  forecast: boolean;
  income: Record<string, number>;
  balance: Record<string, number>;
  cashflow: Record<string, number>;
  indicators: Record<string, number | null>;
  /** 合规对照(只有预测年、且填了敞口时才有) */
  compliance?: FinanceYearCompliance;
}

export interface FinanceResult {
  /** light = 只有利润表(简表分析); full = 有资产负债表(三表联动) */
  mode: 'light' | 'full';
  historyYears: string[];
  forecastYears: string[];
  rows: FinanceYearRow[];
  diagnostics: Diagnostic[];
  checks: {
    /** 资产 − 负债 − 权益, 必须为 0 */
    balance: Record<string, number>;
    /** 现金流量表推出的期末现金 − 资产负债表货币资金, 必须为 0 */
    cashTie: Record<string, number>;
  };
  /** P3 倒推出来的历史比率(给客户看「引擎是怎么算的」) */
  historyRatios: Record<string, Record<string, number | null>>;
  /** 预测期采用的假设值 */
  forecastRatios: Record<string, Record<string, number | null>>;
  assumptionsUsed: Record<string, number | string>;
  /** 缺失的关键科目(给录入页提示) */
  missingAccounts: string[];
  /**
   * 各预测年按驱动线算出的收入(没有驱动线时为空)。
   *
   * 导出表要拿它跟「引擎预测营业收入」做勾稽 ——
   * 两者必须逐格相等, 才能证明「屏幕上的量价拆解」和「引擎实际用的收入」是同一个数。
   * 所以这里**由引擎吐出来**, 不让导出层自己再算一遍(那会漂移)。
   */
  revenueByLines?: Record<string, number>;
  /**
   * 预测收入的实际口径:
   *   - 'lines'  = 全部预测年都按量价拆解算的
   *   - 'growth' = 全部预测年都按历史增长率外推
   *   - 'mixed'  = 有几年用驱动线、有几年回落到增长率(驱动线数据不全)
   * 界面上要**如实显示**用的是哪一种 —— 不然用户以为在用驱动线, 其实是默认增长率。
   */
  revenueSource?: 'lines' | 'growth' | 'mixed';
  /** 合规敞口推演(填了敞口才有) */
  compliance?: FinanceComplianceResult;
}

// ---------------- 小工具 ----------------

const DAYS = 365;
/** 金额校验容差(元) */
const TOL = 0.01;

/**
 * 进入 full 模式所需的最小资产负债表科目集。
 * 少一个就只能做简表分析 —— 原因: 三表联动要求资产端和负债权益端都够完整,
 * 否则预测出的资产负债表会因为缺项而失真, 资产负债率/现金流指标会误导客户。
 */
const FULL_MODE_REQUIRED = [
  'cash',
  'accounts_receivable',
  'accounts_payable',
  'share_capital',
  'retained_earnings',
] as const;

function avg(xs: number[]): number | null {
  const valid = xs.filter((x) => Number.isFinite(x));
  if (!valid.length) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function safeDiv(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return a / b;
}

function isNum(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

/** 按年份取某科目的值; 没有返回 null */
function val(input: FinanceInput, key: string, year: string): number | null {
  const row = input.values[key];
  if (!row) return null;
  const v = row[year];
  return isNum(v) ? v : null;
}

/** 取某科目在所有年份里的值序列(按 years 顺序) */
function series(input: FinanceInput, key: string, years: string[]): (number | null)[] {
  return years.map((y) => val(input, key, y));
}

/**
 * P2 滚动窗口均值回归
 *
 * 首个预测年 = 最后 W 个历史值的平均; 之后窗口逐步左移,
 * 把已算出的预测值纳入平均(与源模型 H=AVERAGE(C:G) → I=AVERAGE(D:H) 一致)。
 */
function rollingForecast(
  history: (number | null)[],
  count: number,
  window: number,
): (number | null)[] {
  const out: (number | null)[] = [];
  const pool: (number | null)[] = [...history];
  for (let t = 0; t < count; t++) {
    const w = Math.max(1, Math.min(window, pool.length));
    const slice = pool.slice(pool.length - w);
    const v = avg(slice.filter((x): x is number => isNum(x)));
    out.push(v);
    pool.push(v);
  }
  return out;
}

/**
 * 固定值或 auto 两种来源
 *
 * @param fallback 拿不到历史值时的兜底
 * @param fallbackEverywhere 兜底对**所有**预测年生效(默认只对第一年)。
 *   ⚠ 只有「税率」用 true: 历史里完全没录所得税时, 兜底税率必须年年一致 ——
 *   否则第 1 年按 25% 算、第 2/3 年按 0% 算, 预测期利润率和现金流会自己打架。
 */
function resolveSeries(
  assumption: number | 'auto' | undefined,
  history: (number | null)[],
  count: number,
  window: number,
  fallback: number | null = null,
  fallbackEverywhere = false,
): (number | null)[] {
  if (isNum(assumption)) {
    return new Array(count).fill(assumption);
  }
  const auto = rollingForecast(history, count, window);
  return auto.map((v, i) => {
    if (isNum(v)) return v;
    if (i === 0) return fallback;
    return fallbackEverywhere && fallback != null ? fallback : null;
  });
}

// ---------------- 引擎主流程 ----------------

/**
 * 一个合规情景: 每个预测年扣多少、第一个预测年额外扣多少。
 *
 * 敞口(annual)走**营业外支出**口径 —— 合规赔偿/罚款/补缴在会计上确实不进营业利润,
 * 只压利润总额 → 所得税 → 净利润 → 经营现金流 → 现金。
 * 于是敞口天然带着「税盾」和「利息收入减少」的二阶反馈, 不用另造公式。
 */
interface ComplianceScenario {
  /** 每个预测年扣的合规支出 */
  annual: number;
  /** 第一个预测年额外扣的一次性支出 */
  firstYearExtra: number;
}

/**
 * 核心推演(纯函数)
 *
 * @param scenario 合规情景; 传 null = 不带合规敞口(基准情景)
 * @param withDiagnostics 是否生成诊断结论(情景推演不需要, 免得重复生成)
 */
function computeCore(
  input: FinanceInput,
  assumptions: FinanceAssumptions,
  scenario: ComplianceScenario | null,
  withDiagnostics: boolean,
): FinanceResult {
  const years = collectYears(input);
  const historyYears = [...years];
  const forecastCount = Math.max(0, Math.min(10, Math.floor(assumptions.forecast_years ?? 3)));

  // 预测年份标签: 最后历史年 + 1 起, 加 E 后缀
  const lastYearNum = historyYears.length ? Number(historyYears[historyYears.length - 1]) : NaN;
  const forecastYears: string[] = [];
  if (Number.isFinite(lastYearNum)) {
    for (let i = 1; i <= forecastCount; i++) forecastYears.push(`${lastYearNum + i}E`);
  }

  const window = Math.max(1, Math.min(
    assumptions.window ?? 5,
    Math.max(1, historyYears.length),
  ));

  // ---- 模式判定: 资产负债表核心科目够不够 ----
  const hasBalance = ASSET_KEYS.some((k) => series(input, k, historyYears).some(isNum));
  const missingFullMode = FULL_MODE_REQUIRED.filter(
    (k) => !series(input, k, historyYears).some(isNum),
  );
  const mode: 'light' | 'full' = missingFullMode.length === 0 ? 'full' : 'light';

  // ============ P3: 历史比率倒推 ============
  const rev = series(input, 'revenue', historyYears);
  const cogs = series(input, 'cogs', historyYears);
  const grossMarginHist: (number | null)[] = historyYears.map((_, i) => {
    const r = rev[i];
    const c = cogs[i];
    if (!isNum(r) || !isNum(c) || r === 0) return null;
    return (r - c) / r;
  });

  const rateOf = (key: string) =>
    historyYears.map((_, i) => {
      const e = val(input, key, historyYears[i]);
      return safeDiv(e, rev[i]);
    });

  const expenseRateHist: Record<string, (number | null)[]> = {
    tax_surcharge: rateOf('tax_surcharge'),
    selling_expense: rateOf('selling_expense'),
    admin_expense: rateOf('admin_expense'),
    rd_expense: rateOf('rd_expense'),
    finance_expense: rateOf('finance_expense'),
    other_income: rateOf('other_income'),
    non_operating_income: rateOf('non_operating_income'),
    non_operating_expense: rateOf('non_operating_expense'),
  };

  const revenueGrowthHist: (number | null)[] = historyYears.map((_, i) => {
    if (i === 0) return null;
    const prev = rev[i - 1];
    const cur = rev[i];
    if (!isNum(prev) || !isNum(cur) || prev === 0) return null;
    return cur / prev - 1;
  });

  // 占用率(余额 ÷ 基数)
  const arRatioHist = historyYears.map((_, i) => safeDiv(val(input, 'accounts_receivable', historyYears[i]), rev[i]));
  const invRatioHist = historyYears.map((_, i) => safeDiv(val(input, 'inventory', historyYears[i]), cogs[i])); // 存货分母用成本
  const apRatioHist = historyYears.map((_, i) => safeDiv(val(input, 'accounts_payable', historyYears[i]), rev[i]));
  const taxRateHist = historyYears.map((_, i) => {
    const tax = val(input, 'income_tax', historyYears[i]);
    const pretax = val(input, 'pretax_profit', historyYears[i]);
    if (!isNum(tax) || !isNum(pretax) || pretax === 0) return null;
    return tax / pretax;
  });
  const capexRatioHist = historyYears.map((_, i) => safeDiv(val(input, 'capex', historyYears[i]), rev[i]));

  // ============ 预测期假设 (P2) ============
  const growthForecast = resolveSeries(assumptions.revenue_growth, revenueGrowthHist, forecastCount, window);
  const grossMarginForecast = resolveSeries(assumptions.gross_margin, grossMarginHist, forecastCount, window);
  const expenseForecast: Record<string, (number | null)[]> = {};
  for (const [k, hist] of Object.entries(expenseRateHist)) {
    expenseForecast[k] = resolveSeries(undefined, hist, forecastCount, window);
  }
  const arRatioForecast = resolveSeries(undefined, arRatioHist, forecastCount, window);
  const invRatioForecast = resolveSeries(undefined, invRatioHist, forecastCount, window);
  const apRatioForecast = resolveSeries(undefined, apRatioHist, forecastCount, window);
  // 所得税率: 兜底 25% 必须**年年一致**(历史里完全没录所得税时尤其重要)
  const taxRateForecast = resolveSeries(assumptions.tax_rate, taxRateHist, forecastCount, window, 0.25, true);
  const capexRatioForecast = resolveSeries(assumptions.capex_ratio, capexRatioHist, forecastCount, window, 0);

  // 折旧率: 历史折旧不可得时, 用 (期初固定资产 - 期末固定资产 + capex) 反推, 实在没有给默认 10%
  const depreciationRateHist = historyYears.map((y, i) => {
    if (i === 0) return null;
    const begin = val(input, 'fixed_assets', historyYears[i - 1]);
    const end = val(input, 'fixed_assets', y);
    const cx = val(input, 'capex', y);
    if (!isNum(begin) || !isNum(end) || !isNum(cx)) return null;
    return safeDiv(begin + cx - end, begin);
  });
  const depreciationRateForecast = resolveSeries(
    assumptions.depreciation_rate,
    depreciationRateHist,
    forecastCount,
    window,
    0.1,
  );

  // 有息负债利率: 历史利息费用 ÷ 期初有息负债, 拿不到就用利息保障的粗口径
  const interestRateHist = historyYears.map((y, i) => {
    if (i === 0) return null;
    const fin = val(input, 'finance_expense', y);
    const beginDebt =
      (val(input, 'short_term_debt', historyYears[i - 1]) ?? 0) +
      (val(input, 'long_term_debt', historyYears[i - 1]) ?? 0);
    if (!isNum(fin) || beginDebt <= 0) return null;
    return fin / beginDebt;
  });
  const interestRateForecast = resolveSeries(
    assumptions.interest_rate,
    interestRateHist,
    forecastCount,
    window,
    0.05,
  );

  // ============ 逐年推演 ============
  const allYears = [...historyYears, ...forecastYears];
  const rows: FinanceYearRow[] = [];

  // 滚动状态
  let prevRevenue: number | null = null;
  let prevAr: number | null = null;
  let prevInv: number | null = null;
  let prevAp: number | null = null;
  let prevFixed: number | null = null;
  let prevCash: number | null = null;
  let prevEquity: number | null = null;
  let prevDebt: number | null = null;
  let prevRetained: number | null = null;
  /** 各预测年按驱动线算出的收入(导出表拿它做勾稽) */
  const revenueByLines: Record<string, number> = {};

  // 驱动线参与情况 —— 「用的是哪种口径」按**有几条线真正参与了计算**判定:
  //   一条都没填全量价 → 'growth'(全部回落到历史增长率外推)
  //   全部填全         → 'lines'(预测年收入完全由量价决定)
  //   填了一部分       → 'mixed'(有量价线参与, 也有被跳过的)
  // ⚠ 不能只看「有没有驱动线」—— 用户填了 3 条、只填全 1 条时,
  //   引擎用的是那 1 条, 另外 2 条被静默跳过。不如实说, 用户会以为 3 条都在算。
  const allLines = input.revenueLines ?? [];
  const lastHistYear = historyYears[historyYears.length - 1] ?? '';
  const lineStats = (() => {
    let complete = 0;
    for (const l of allLines) {
      const q = isNum(l.baseQty) ? l.baseQty : pickBase(l.qty, lastHistYear);
      const p = isNum(l.basePrice) ? l.basePrice : pickBase(l.price, lastHistYear);
      if (isNum(q) && isNum(p)) complete += 1;
    }
    return { total: allLines.length, complete };
  })();
  /** 历史年份「现金流量表推出的期末现金」与「资产负债表货币资金」的差额 */
  const cashTieByYear: Record<string, number> = {};

  for (let idx = 0; idx < allYears.length; idx++) {
    const year = allYears[idx];
    const isForecast = idx >= historyYears.length;
    const fi = isForecast ? idx - historyYears.length : -1;

    // ---------- 收入 (P1) ----------
    let revenue: number | null;
    if (!isForecast) {
      revenue = val(input, 'revenue', year);
    } else {
      const g = growthForecast[fi];
      const byGrowth: number | null =
        isNum(prevRevenue) && isNum(g) ? prevRevenue * (1 + g) : null;
      if (input.revenueLines && input.revenueLines.length) {
        const byLines = forecastRevenueFromLines(input, historyYears, forecastYears, fi);
        // ⚠ 驱动线算不出数(只填了名称没填量价 / 数据不全)→ **回落到默认增长率**,
        //   而不是让 revenue 变 null —— 那会让整张预测表变成一片空白, 而且**不报错**,
        //   用户只会看到「表没了」。宁可退回默认口径, 也不能静默失效。
        if (isNum(byLines)) {
          revenue = byLines;
          revenueByLines[year] = byLines;
        } else {
          revenue = byGrowth;
        }
      } else {
        revenue = byGrowth;
      }
    }

    // ---------- 成本费用 (P4) ----------
    let cogsV: number | null;
    if (!isForecast) {
      cogsV = val(input, 'cogs', year);
    } else {
      const gm = grossMarginForecast[fi];
      cogsV = isNum(revenue) && isNum(gm) ? revenue * (1 - gm) : null;
    }

    const rateExpense = (key: string): number | null => {
      if (!isForecast) return val(input, key, year);
      const r = expenseForecast[key]?.[fi];
      return isNum(revenue) && isNum(r) ? revenue * r : null;
    };

    const taxSurcharge = rateExpense('tax_surcharge') ?? (isForecast ? 0 : null);
    const selling = rateExpense('selling_expense') ?? (isForecast ? 0 : null);
    const admin = rateExpense('admin_expense') ?? (isForecast ? 0 : null);
    const rd = rateExpense('rd_expense') ?? (isForecast ? 0 : null);
    const otherIncome = rateExpense('other_income') ?? (isForecast ? 0 : null);
    const nonOpIncome = rateExpense('non_operating_income') ?? (isForecast ? 0 : null);

    // ---------- 合规情景支出 ----------
    // 只作用在**预测年**: 历史年是客户已经发生的真实经营数据, 不能篡改。
    // 不整改情景 = 每个预测年都扣敞口; 整改后情景 = 只有第一年扣一次性投入。
    const complianceCost = isForecast
      ? (scenario?.annual ?? 0) + (fi === 0 ? (scenario?.firstYearExtra ?? 0) : 0)
      : 0;
    const nonOpExpenseBase =
      rateExpense('non_operating_expense') ?? (isForecast ? 0 : null);
    const nonOpExpense = isNum(nonOpExpenseBase)
      ? nonOpExpenseBase + complianceCost
      : complianceCost > 0
        ? complianceCost
        : nonOpExpenseBase;

    // ---------- 营运资金 (P5/P6, 余额驱动规范化) ----------
    let ar: number | null;
    let inv: number | null;
    let ap: number | null;
    if (!isForecast) {
      ar = val(input, 'accounts_receivable', year);
      inv = val(input, 'inventory', year);
      ap = val(input, 'accounts_payable', year);
    } else {
      ar = isNum(revenue) && isNum(arRatioForecast[fi]) ? revenue * arRatioForecast[fi] : prevAr;
      inv = isNum(cogsV) && isNum(invRatioForecast[fi]) ? cogsV * invRatioForecast[fi] : prevInv;
      ap = isNum(revenue) && isNum(apRatioForecast[fi]) ? revenue * apRatioForecast[fi] : prevAp;
    }

    // ---------- 长期资产 (P7) ----------
    const capexRatio = capexRatioForecast[fi];
    let capex: number | null;
    if (!isForecast) {
      capex = val(input, 'capex', year);
    } else {
      capex = isNum(revenue) && isNum(capexRatio) ? revenue * capexRatio : null;
    }
    let fixed: number | null;
    let depreciation: number | null;
    if (!isForecast) {
      fixed = val(input, 'fixed_assets', year);
      depreciation = null;
    } else {
      const dr = depreciationRateForecast[fi];
      depreciation = isNum(prevFixed) && isNum(dr) ? prevFixed * dr : null;
      fixed = isNum(prevFixed)
        ? prevFixed + (capex ?? 0) - (depreciation ?? 0)
        : null;
    }

    // ---------- 债务与利息 (P10) ----------
    const debtNow: number | null = isForecast
      ? null
      : (val(input, 'short_term_debt', year) ?? 0) + (val(input, 'long_term_debt', year) ?? 0);
    const debtForecast: number | null = isForecast ? prevDebt : debtNow;
    let financeExpense: number | null;
    if (!isForecast) {
      financeExpense = val(input, 'finance_expense', year);
    } else {
      const ir = interestRateForecast[fi];
      const interestExpense = isNum(prevDebt) && isNum(ir) ? prevDebt * ir : null;
      // 利息收入按期初现金 × 1.5% 估(活期水平), 净额进财务费用
      const interestIncome = isNum(prevCash) ? prevCash * 0.015 : null;
      financeExpense = isNum(interestExpense)
        ? interestExpense - (interestIncome ?? 0)
        : (isNum(revenue) && isNum(expenseForecast.finance_expense?.[fi])
            ? revenue * expenseForecast.finance_expense[fi]
            : null);
    }

    // ---------- 权益 (P11) ----------
    const payout = clampRatio(assumptions.dividend_payout ?? 0);
    let retained: number | null;
    let equityTotal: number | null;
    if (!isForecast) {
      retained = val(input, 'retained_earnings', year);
      equityTotal = sumEquity(input, year);
    } else {
      const netProfit = computeProfit({
        revenue, cogs: cogsV, taxSurcharge, selling, admin, rd,
        financeExpense, otherIncome, nonOpIncome, nonOpExpense,
        taxRate: taxRateForecast[fi],
      }).netProfit;
      const dividend = isNum(netProfit) ? netProfit * payout : 0;
      retained = isNum(prevRetained) && isNum(netProfit)
        ? prevRetained + netProfit - dividend
        : prevRetained;
      equityTotal = isNum(prevEquity) && isNum(netProfit)
        ? prevEquity + netProfit - dividend
        : prevEquity;
    }

    // ---------- 利润表 ----------
    const profit = computeProfit({
      revenue, cogs: cogsV, taxSurcharge, selling, admin, rd,
      financeExpense, otherIncome, nonOpIncome, nonOpExpense,
      taxRate: isForecast ? taxRateForecast[fi] : null,
    });

    // 历史年份: 营业利润/利润总额/所得税/净利润**直接采用录入值**,
    // 不能用引擎重算 —— 重算会把「投资收益」「减值损失」等本字典未覆盖的科目算丢,
    // 导致历史利润率和 Excel/财报对不上。
    const histOperating = isForecast ? null : val(input, 'operating_profit', year);
    const histTax = isForecast ? null : val(input, 'income_tax', year);
    const histPretax = isForecast ? null : val(input, 'pretax_profit', year);
    const histNet = isForecast ? null : val(input, 'net_profit', year);
    const effectiveOperating = isForecast
      ? profit.operatingProfit
      : (histOperating ?? profit.operatingProfit);
    const effectiveTax = isForecast ? profit.incomeTax : (histTax ?? profit.incomeTax);
    const effectivePretax = isForecast ? profit.pretaxProfit : (histPretax ?? profit.pretaxProfit);
    const effectiveNet = isForecast
      ? profit.netProfit
      : (histNet ?? (isNum(effectivePretax) ? effectivePretax - (effectiveTax ?? 0) : null));

    const income: Record<string, number> = {};
    const put = (k: string, v: number | null) => { if (isNum(v)) income[k] = v; };
    put('revenue', revenue);
    put('cogs', cogsV);
    put('tax_surcharge', taxSurcharge);
    put('selling_expense', selling);
    put('admin_expense', admin);
    put('rd_expense', rd);
    put('finance_expense', financeExpense);
    put('other_income', otherIncome);
    put('non_operating_income', nonOpIncome);
    put('non_operating_expense', nonOpExpense);
    put('gross_profit', profit.grossProfit);
    put('operating_profit', effectiveOperating);
    put('pretax_profit', effectivePretax);
    put('income_tax', effectiveTax);
    put('net_profit', effectiveNet);
    put('ebitda', isNum(effectiveOperating)
      ? effectiveOperating + (depreciation ?? 0)
      : null);

    // ---------- 资产负债表 (full 模式) ----------
    const balance: Record<string, number> = {};
    if (mode === 'full') {
      const lastHistYear = historyYears[historyYears.length - 1];
      for (const k of ASSET_KEYS) {
        if (k === 'accounts_receivable') put2(balance, k, ar);
        else if (k === 'inventory') put2(balance, k, inv);
        else if (k === 'fixed_assets') put2(balance, k, fixed);
        else if (k === 'cash') {
          // 历史年份直接用录入的货币资金; 预测年份留给 P13 轧差填
          if (!isForecast) put2(balance, k, val(input, 'cash', year));
        } else if (isForecast) put2(balance, k, val(input, k, lastHistYear));
        else put2(balance, k, val(input, k, year));
      }
      for (const k of LIABILITY_KEYS) {
        if (k === 'accounts_payable') put2(balance, k, ap);
        else if (isForecast) put2(balance, k, val(input, k, lastHistYear));
        else put2(balance, k, val(input, k, year));
      }
      for (const k of EQUITY_KEYS) {
        if (k === 'retained_earnings') put2(balance, k, retained);
        else if (isForecast) put2(balance, k, val(input, k, lastHistYear));
        else put2(balance, k, val(input, k, year));
      }
      if (isForecast && isNum(equityTotal)) {
        // 权益合计口径: 用滚存值, 但科目明细仍按上期结转
        const equityDetailSum = EQUITY_KEYS.reduce((s, k) => s + (balance[k] ?? 0), 0);
        const diff = equityTotal - equityDetailSum;
        balance.retained_earnings = (balance.retained_earnings ?? 0) + diff;
      }
    }

    // ---------- 现金流量 (P12) ----------
    const dAr = isNum(ar) && isNum(prevAr) ? ar - prevAr : 0;
    const dInv = isNum(inv) && isNum(prevInv) ? inv - prevInv : 0;
    const dAp = isNum(ap) && isNum(prevAp) ? ap - prevAp : 0;
    const deltaWorkingCapital = dAr + dInv - dAp;

    const cashflow: Record<string, number> = {};
    let operatingCashFlow: number | null;
    let freeCashFlow: number | null;
    if (!isForecast) {
      operatingCashFlow = val(input, 'cfo', year);
      freeCashFlow = null;
      if (isNum(capex)) cashflow.capex = capex;
    } else {
      operatingCashFlow = isNum(effectiveNet)
        ? effectiveNet + (depreciation ?? 0) - deltaWorkingCapital
        : null;
      const interestNet = isNum(financeExpense) ? financeExpense : 0;
      freeCashFlow = isNum(operatingCashFlow)
        ? operatingCashFlow - (capex ?? 0) + interestNet
        : null;
      if (isNum(capex)) cashflow.capex = capex;
      if (isNum(depreciation)) cashflow.depreciation = depreciation;
    }
    if (isNum(operatingCashFlow)) cashflow.cfo = operatingCashFlow;
    if (isNum(freeCashFlow)) cashflow.fcf = freeCashFlow;
    if (isNum(deltaWorkingCapital)) cashflow.delta_working_capital = deltaWorkingCapital;

    // ---------- P13 货币资金轧差 ----------
    let cashEnd: number | null = null;
    let cashTie: number | null = null;
    if (!isForecast) {
      cashEnd = val(input, 'cash', year);
      // 历史校验: 期初现金 + 经营现金流 − 资本开支 应等于期末货币资金。
      // 这是对**用户录入数据**的真实勾稽, 能抓出「现金流表和资产负债表对不上」。
      if (isNum(cashEnd) && isNum(prevCash) && isNum(operatingCashFlow)) {
        const implied = prevCash + operatingCashFlow - (capex ?? 0);
        cashTie = cashEnd - implied;
      }
      if (isNum(cashTie)) cashTieByYear[year] = round6(cashTie);
      prevCash = cashEnd;
    } else {
      // 现金 = 期初现金 + 经营现金流 − 资本开支 − 分红 + 债务净变动
      const dividend = isNum(effectiveNet) ? effectiveNet * payout : 0;
      const debtDelta = isNum(prevDebt) && isNum(debtForecast) ? debtForecast - prevDebt : 0;
      cashEnd = isNum(prevCash)
        ? prevCash + (operatingCashFlow ?? 0) - (capex ?? 0) - dividend + debtDelta
        : null;
      if (mode === 'full') balance.cash = cashEnd ?? 0;
    }
    if (isNum(cashEnd)) cashflow.cash_end = cashEnd;

    // ---------- 校验 (P15) ----------
    const totalAssets = sumKeys(balance, ASSET_KEYS);
    const totalLiab = sumKeys(balance, LIABILITY_KEYS);
    const totalEquity = sumKeys(balance, EQUITY_KEYS);
    const balanceCheck = isNum(totalAssets) && isNum(totalLiab) && isNum(totalEquity)
      ? totalAssets - totalLiab - totalEquity
      : null;

    // ---------- 指标 ----------
    const indicators: Record<string, number | null> = {
      gross_margin: safeDiv(profit.grossProfit, revenue),
      operating_margin: safeDiv(effectiveOperating, revenue),
      net_margin: safeDiv(effectiveNet, revenue),
      ebitda_margin: safeDiv(income.ebitda ?? null, revenue),
      revenue_growth: isNum(prevRevenue) && isNum(revenue) && prevRevenue !== 0
        ? revenue / prevRevenue - 1
        : null,
      dso: isNum(ar) && isNum(revenue) ? (ar / revenue) * DAYS : null,
      dio: isNum(inv) && isNum(cogsV) && cogsV !== 0 ? (inv / cogsV) * DAYS : null,
      dpo: isNum(ap) && isNum(cogsV) && cogsV !== 0 ? (ap / cogsV) * DAYS : null,
      cash_cycle: null,
      debt_ratio: safeDiv(totalLiab, totalAssets),
      // 利息保障倍数只在**净利息支出**时才有意义。
      // 财务费用为负(利息收入 > 利息支出)说明企业是「净利息收入方」,
      // 这时除以 abs(财务费用) 会得出一个毫无意义的极小数, 造成误判。
      interest_coverage: isNum(financeExpense) && financeExpense > 0
        ? safeDiv(effectiveOperating, financeExpense)
        : null,
      roe: safeDiv(effectiveNet, totalEquity),
      roa: safeDiv(effectiveNet, totalAssets),
      operating_cash_flow: operatingCashFlow,
      free_cash_flow: freeCashFlow,
      cash_balance: cashEnd,
    };
    if (isNum(indicators.dso) && isNum(indicators.dio) && isNum(indicators.dpo)) {
      indicators.cash_cycle = indicators.dso! + indicators.dio! - indicators.dpo!;
    }

    rows.push({
      year,
      forecast: isForecast,
      income,
      balance,
      cashflow,
      indicators,
    });

    // 滚动状态更新
    if (isNum(revenue)) prevRevenue = revenue;
    if (isNum(ar)) prevAr = ar;
    if (isNum(inv)) prevInv = inv;
    if (isNum(ap)) prevAp = ap;
    if (isNum(fixed)) prevFixed = fixed;
    if (isNum(retained)) prevRetained = retained;
    if (isNum(equityTotal)) prevEquity = equityTotal;
    if (isNum(debtForecast)) prevDebt = debtForecast;
    // 期初现金: 预测年之间必须逐期滚动, 否则第 2 个预测年起的现金桥会错,
    // 表现为「资产 ≠ 负债 + 权益」逐年漂移。
    if (isNum(cashEnd)) prevCash = cashEnd;
  }

  // ============ 缺失科目 ============
  const missingAccounts: string[] = [];
  for (const key of ['revenue', 'cogs']) {
    if (!series(input, key, historyYears).some(isNum)) {
      const acc = ACCOUNT_MAP.get(key);
      missingAccounts.push(acc ? acc.label : key);
    }
  }
  if (missingFullMode.length) {
    for (const k of missingFullMode) {
      const acc = ACCOUNT_MAP.get(k);
      missingAccounts.push(acc ? acc.label : k);
    }
  }

  // ============ 诊断 ============
  // 情景推演不生成诊断(基准情景生成一次就够了, 免得同一条结论出现三遍)
  const baseDiagnostics = withDiagnostics
    ? buildDiagnostics(rows, mode, { hasBalance, missingFullMode, cashTieByYear })
    : [];

  // 收入口径提示: 用了驱动线就说清楚。
  // 不说的话, 用户看到预测收入跟历史趋势不一样, 只会以为引擎算错了。
  const revenueSource: 'lines' | 'growth' | 'mixed' =
    lineStats.total === 0 || lineStats.complete === 0
      ? 'growth'
      : lineStats.complete === lineStats.total
        ? 'lines'
        : 'mixed';
  const diagnostics: Diagnostic[] = [...baseDiagnostics];

  // 行业适配检查(方法论第六章 6.2): 选了行业就按该行业的关键科目查录入完整度。
  // ⚠ 不选行业时一条都不报 —— 通用口径下没有「该行业必须录」这回事。
  if (withDiagnostics) {
    diagnostics.push(...buildIndustryDiagnostics(assumptions.industry, input, historyYears));
  }
  if (withDiagnostics && revenueSource !== 'growth') {
    diagnostics.unshift({
      level: 'info',
      code: 'REVENUE_FROM_LINES',
      title:
        revenueSource === 'lines'
          ? '预测收入按「量价拆解」计算'
          : '预测收入部分按「量价拆解」计算',
      detail:
        revenueSource === 'lines'
          ? `共 ${lineStats.total} 条驱动线参与推演(量 × 价 × 期间系数), 预测年收入不再按历史增长率外推。`
          : `${lineStats.total} 条驱动线里有 ${lineStats.complete} 条填全了量价, 其余 ${lineStats.total - lineStats.complete} 条被跳过(不参与计算) —— 把缺的量价补齐就能全部用上驱动线。`,
      module: null,
    });
  } else if (withDiagnostics && lineStats.total > 0) {
    diagnostics.unshift({
      level: 'warn',
      code: 'REVENUE_LINES_INCOMPLETE',
      title: '收入驱动线还没填全, 预测收入仍按历史增长率外推',
      detail: `模型里有 ${lineStats.total} 条收入驱动线, 但没有一条填全了量价, 引擎无法按量价推算, 预测收入回落到按历史增长率外推。`,
      module: null,
    });
  }

  // ============ 校验汇总 ============
  const balanceChecks: Record<string, number> = {};
  for (const r of rows) {
    const ta = sumKeys(r.balance, ASSET_KEYS);
    const tl = sumKeys(r.balance, LIABILITY_KEYS);
    const te = sumKeys(r.balance, EQUITY_KEYS);
    if (isNum(ta) && isNum(tl) && isNum(te)) balanceChecks[r.year] = round6(ta - tl - te);
  }
  const cashTie: Record<string, number> = { ...cashTieByYear };

  const historyRatios: Record<string, Record<string, number | null>> = {};
  const addHist = (name: string, arr: (number | null)[]) => {
    const o: Record<string, number | null> = {};
    historyYears.forEach((y, i) => { o[y] = arr[i] ?? null; });
    historyRatios[name] = o;
  };
  addHist('gross_margin', grossMarginHist);
  addHist('revenue_growth', revenueGrowthHist);
  for (const [k, arr] of Object.entries(expenseRateHist)) addHist(k, arr);
  addHist('accounts_receivable_ratio', arRatioHist);
  addHist('inventory_ratio', invRatioHist);
  addHist('accounts_payable_ratio', apRatioHist);
  addHist('tax_rate', taxRateHist);
  addHist('capex_ratio', capexRatioHist);

  const forecastRatios: Record<string, Record<string, number | null>> = {};
  const addFc = (name: string, arr: (number | null)[]) => {
    const o: Record<string, number | null> = {};
    forecastYears.forEach((y, i) => { o[y] = arr[i] ?? null; });
    forecastRatios[name] = o;
  };
  addFc('revenue_growth', growthForecast);
  addFc('gross_margin', grossMarginForecast);
  for (const [k, arr] of Object.entries(expenseForecast)) addFc(k, arr);
  addFc('accounts_receivable_ratio', arRatioForecast);
  addFc('inventory_ratio', invRatioForecast);
  addFc('accounts_payable_ratio', apRatioForecast);
  addFc('tax_rate', taxRateForecast);
  addFc('capex_ratio', capexRatioForecast);
  addFc('depreciation_rate', depreciationRateForecast);
  addFc('interest_rate', interestRateForecast);

  return {
    mode,
    historyYears,
    forecastYears,
    rows,
    diagnostics,
    checks: { balance: balanceChecks, cashTie },
    historyRatios,
    forecastRatios,
    assumptionsUsed: {
      forecast_years: forecastCount,
      window,
      mode,
      ...(isNum(assumptions.revenue_growth) ? { revenue_growth: assumptions.revenue_growth } : { revenue_growth: 'auto' }),
      ...(isNum(assumptions.gross_margin) ? { gross_margin: assumptions.gross_margin } : { gross_margin: 'auto' }),
      ...(getIndustry(assumptions.industry)
        ? { industry: getIndustry(assumptions.industry)!.name }
        : {}),
    },
    missingAccounts,
    revenueSource,
    ...(Object.keys(revenueByLines).length ? { revenueByLines } : {}),
  };
}

/**
 * 引擎入口 —— 带合规敞口时跑「不整改 / 整改后」两个情景
 *
 * ⚠ 为什么必须整跑两遍, 不能事后相减:
 *   敞口会改变利润 → 净利润 → 经营现金流 → 期末现金 → **下一年的利息收入**
 *   (引擎按「期初现金 × 1.5%」估利息收入), 也就是说敞口的影响是**跨年累积**的。
 *   拿基准结果直接减一个敞口, 得到的是错的数。
 *
 * 两个情景:
 *   不整改: 每个预测年扣年化敞口 → 看现金什么时候撑不住
 *   整改后: 第一个预测年扣一次性整改投入, 之后不再有敞口 → 看回本要几年
 */
export function runFinanceModel(
  input: FinanceInput,
  assumptions: FinanceAssumptions = {},
): FinanceResult {
  const base = computeCore(input, assumptions, null, true);
  const compliance = assumptions.compliance;
  const exposure = compliance?.annual_exposure;
  if (!compliance || !isNum(exposure) || exposure <= 0) return base;

  const hasRemediation =
    isNum(compliance.remediation) && (compliance.remediation as number) >= 0;
  const remediation = hasRemediation ? (compliance.remediation as number) : null;

  const unmitigated = computeCore(
    input,
    assumptions,
    { annual: exposure, firstYearExtra: 0 },
    false,
  );
  const mitigated = computeCore(
    input,
    assumptions,
    { annual: 0, firstYearExtra: remediation ?? 0 },
    false,
  );

  const baseSummary = summarizeScenario(base);
  const unmitigatedSummary = summarizeScenario(unmitigated, baseSummary);
  const mitigatedSummary = summarizeScenario(mitigated, baseSummary);

  // ---------------- 回本年数 ----------------
  // 口径: 第一个「整改后累计现金 ≥ 不整改累计现金」的预测年 ——
  // 到这一年为止, 少付的敞口已经把整改投入赚回来了。
  const forecastYears = base.forecastYears ?? [];
  let paybackYears: number | null = null;
  let cumulativeSaving = 0;
  for (let i = 0; i < forecastYears.length; i++) {
    const y = forecastYears[i];
    const diff =
      (mitigatedSummary.cashByYear[y] ?? 0) - (unmitigatedSummary.cashByYear[y] ?? 0);
    cumulativeSaving = diff;
    if (hasRemediation && paybackYears === null && diff >= 0) paybackYears = i + 1;
  }

  const complianceResult: FinanceComplianceResult = {
    annualExposure: exposure,
    remediation,
    label: compliance.label?.trim() || null,
    sourceReportId: compliance.source_report_id?.trim() || null,
    unmitigated: unmitigatedSummary,
    mitigated: mitigatedSummary,
    paybackYears,
    cumulativeSaving,
  };

  // ---------------- 挂到基准结果的预测年上 ----------------
  for (const row of base.rows) {
    if (!row.forecast) continue;
    const fi = forecastYears.indexOf(row.year);
    if (fi < 0) continue;
    const u = unmitigated.rows.find((r) => r.year === row.year);
    const m = mitigated.rows.find((r) => r.year === row.year);
    if (!u || !m) continue;

    const baseCash = indicatorOf(row, 'cash_balance');
    const uCash = indicatorOf(u, 'cash_balance');
    const mCash = indicatorOf(m, 'cash_balance');

    row.compliance = {
      exposureCost: exposure,
      remediationCost: fi === 0 ? (remediation ?? 0) : 0,
      unmitigated: {
        cfo: indicatorOf(u, 'operating_cash_flow'),
        cash: uCash,
        gap: uCash != null && uCash < 0 ? -uCash : 0,
      },
      mitigated: {
        cfo: indicatorOf(m, 'operating_cash_flow'),
        cash: mCash,
        gap: mCash != null && mCash < 0 ? -mCash : 0,
      },
      deltaUnmitigated:
        uCash != null && baseCash != null ? uCash - baseCash : null,
      deltaMitigated: mCash != null && baseCash != null ? mCash - baseCash : null,
    };
  }

  base.compliance = complianceResult;

  // ---------------- 诊断 ----------------
  const diag = buildComplianceDiagnostic(complianceResult);
  if (diag) base.diagnostics = [...base.diagnostics, diag];

  return base;
}

// ---------------- 内部辅助 ----------------

/** 取某行的指标值(只接受有限数字) */
function indicatorOf(
  row: FinanceYearRow,
  key: string,
): number | null {
  const v = row.indicators?.[key];
  return isNum(v) ? v : null;
}

/**
 * 一个情景在整个预测期的汇总
 *
 * @param base 基准情景的汇总; 传了就算「相对基准的现金差额」
 */
function summarizeScenario(
  result: FinanceResult,
  base?: FinanceScenarioSummary,
): FinanceScenarioSummary {
  const cashByYear: Record<string, number> = {};
  const cfoByYear: Record<string, number> = {};
  const gapByYear: Record<string, number> = {};
  const deltaByYear: Record<string, number> = {};
  const balanceCheck: Record<string, number> = {};
  let firstGapYear: string | null = null;
  let maxGap = 0;

  for (const row of result.rows ?? []) {
    if (!row.forecast) continue;
    const cash = indicatorOf(row, 'cash_balance');
    if (cash == null) continue;
    cashByYear[row.year] = cash;

    const cfo = indicatorOf(row, 'operating_cash_flow');
    if (cfo != null) cfoByYear[row.year] = cfo;

    const gap = cash < 0 ? -cash : 0;
    gapByYear[row.year] = gap;
    if (gap > 0 && firstGapYear === null) firstGapYear = row.year;
    if (gap > maxGap) maxGap = gap;

    if (base) {
      const baseCash = base.cashByYear[row.year];
      deltaByYear[row.year] = baseCash == null ? 0 : cash - baseCash;
    }

    const diff = result.checks?.balance?.[row.year];
    if (typeof diff === 'number' && Number.isFinite(diff)) {
      balanceCheck[row.year] = diff;
    }
  }

  return {
    cashByYear,
    cfoByYear,
    gapByYear,
    firstGapYear,
    maxGap,
    deltaByYear,
    balanceCheck,
  };
}

/**
 * 合规敞口的诊断结论
 *
 * ⚠ 金额一律用**模型单位下的原值**输出(引擎不知道单位, 不做换算),
 *   「金额单位同模型设定」由界面/导出层说明。
 */
function buildComplianceDiagnostic(
  c: FinanceComplianceResult,
): Diagnostic | null {
  const label = c.label ? `（来源：${c.label}）` : '';

  if (c.unmitigated.firstGapYear) {
    const year = c.unmitigated.firstGapYear;
    const gap = c.unmitigated.gapByYear[year] ?? 0;
    const stillGap = c.mitigated.firstGapYear;
    const level: DiagnosticLevel = stillGap ? 'error' : 'warn';
    const remediationText =
      c.remediation != null
        ? `若一次性整改投入 ${fmt(c.remediation)}，${stillGap ? `到 ${stillGap} 仍会出现缺口` : '预测期内现金不再转负'}。`
        : '填入「一次性整改投入」后可以测算整改的回本时间。';
    return {
      level,
      code: 'COMPLIANCE_CASH_GAP',
      title: `不整改情景下 ${year} 出现现金缺口 ${fmt(gap)}`,
      detail: `按年化合规敞口 ${fmt(c.annualExposure)} 推演${label}：${year} 期末现金为 ${fmt(c.unmitigated.cashByYear[year] ?? 0)}，需要外部补足 ${fmt(gap)}。${remediationText}`,
      module: null,
    };
  }

  if (c.remediation != null && c.cumulativeSaving < 0) {
    return {
      level: 'warn',
      code: 'COMPLIANCE_PAYBACK_GAP',
      title: '整改投入在预测期内回不了本',
      detail: `一次性整改投入 ${fmt(c.remediation)}，而年化合规敞口只有 ${fmt(c.annualExposure)}${label}。按当前推演, 到预测期最后一年, 整改相比不整改仍少 ${fmt(Math.abs(c.cumulativeSaving))} 的现金 —— 敞口金额或整改范围需要再核一遍。`,
      module: null,
    };
  }

  const lastYear = lastKey(c.unmitigated.deltaByYear);
  const erosion =
    lastYear != null ? Math.abs(c.unmitigated.deltaByYear[lastYear] ?? 0) : 0;

  return {
    level: 'info',
    code: 'COMPLIANCE_APPLIED',
    title: `已把年化合规敞口 ${fmt(c.annualExposure)} 计入推演`,
    detail: `${label}不整改情景下, 预测期内现金没有转负; 到预测期最后一年, 敞口累计侵蚀现金 ${fmt(erosion)}。`,
    module: null,
  };
}

/** 取一个 Record 的最后一个键(按插入顺序) */
function lastKey(rec: Record<string, number>): string | null {
  const keys = Object.keys(rec);
  return keys.length ? keys[keys.length - 1] : null;
}

function put2(target: Record<string, number>, key: string, v: number | null) {
  if (isNum(v)) target[key] = v;
}

function round6(x: number): number {
  return Math.abs(x) < 1e-6 ? 0 : Number(x.toFixed(6));
}

function clampRatio(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

function sumKeys(rec: Record<string, number>, keys: string[]): number | null {
  let sum = 0;
  let any = false;
  for (const k of keys) {
    if (isNum(rec[k])) { sum += rec[k]; any = true; }
  }
  return any ? sum : null;
}

function sumEquity(input: FinanceInput, year: string): number | null {
  let sum = 0;
  let any = false;
  for (const k of EQUITY_KEYS) {
    const v = val(input, k, year);
    if (isNum(v)) { sum += v; any = true; }
  }
  return any ? sum : null;
}

function collectYears(input: FinanceInput): string[] {
  const set = new Set<string>();
  for (const row of Object.values(input.values ?? {})) {
    for (const y of Object.keys(row ?? {})) set.add(y);
  }
  return [...set].sort();
}

interface ProfitInput {
  revenue: number | null;
  cogs: number | null;
  taxSurcharge: number | null;
  selling: number | null;
  admin: number | null;
  rd: number | null;
  financeExpense: number | null;
  otherIncome: number | null;
  nonOpIncome: number | null;
  nonOpExpense: number | null;
  taxRate: number | null;
}

function computeProfit(p: ProfitInput) {
  const grossProfit = isNum(p.revenue) && isNum(p.cogs) ? p.revenue - p.cogs : null;
  const operatingProfit = isNum(grossProfit)
    ? grossProfit
      - (p.taxSurcharge ?? 0)
      - (p.selling ?? 0)
      - (p.admin ?? 0)
      - (p.rd ?? 0)
      - (p.financeExpense ?? 0)
      + (p.otherIncome ?? 0)
    : null;
  const pretaxProfit = isNum(operatingProfit)
    ? operatingProfit + (p.nonOpIncome ?? 0) - (p.nonOpExpense ?? 0)
    : null;
  const incomeTax = isNum(pretaxProfit) && isNum(p.taxRate) ? pretaxProfit * p.taxRate : null;
  const netProfit = isNum(pretaxProfit) ? pretaxProfit - (incomeTax ?? 0) : null;
  return { grossProfit, operatingProfit, pretaxProfit, incomeTax, netProfit };
}

/**
 * 取一条驱动线的基年量/价
 *
 * 优先用显式的 baseQty/basePrice(新录入, 不依赖年份);
 * 没有就退回按年记录: 先取最后一个历史年, 取不到就取该记录里**最新**的有值年份
 * —— 这样用户改了历史年范围, 驱动线也不会整个失效。
 */
function pickBase(
  record: Record<string, number> | undefined,
  lastHistory: string,
): number | null {
  if (!record) return null;
  const direct = record[lastHistory];
  if (isNum(direct)) return direct;
  const years = Object.keys(record)
    .filter((y) => isNum(record[y]))
    .sort();
  if (!years.length) return null;
  const v = record[years[years.length - 1]];
  return isNum(v) ? v : null;
}

/** P1: 收入驱动线外推 */
function forecastRevenueFromLines(
  input: FinanceInput,
  historyYears: string[],
  _forecastYears: string[],
  fi: number,
): number | null {
  const lines = input.revenueLines ?? [];
  let total = 0;
  let any = false;
  const lastHistory = historyYears[historyYears.length - 1];

  for (const line of lines) {
    const factor = line.periodFactor ?? 1;
    let qty = isNum(line.baseQty) ? line.baseQty : pickBase(line.qty, lastHistory);
    let price = isNum(line.basePrice) ? line.basePrice : pickBase(line.price, lastHistory);
    // 从最后历史年往后逐年外推 fi+1 次
    for (let t = 0; t <= fi; t++) {
      if (isNum(qty) && isNum(line.qtyGrowth)) qty = qty * (1 + line.qtyGrowth);
      if (isNum(price) && isNum(line.priceGrowth)) price = price * (1 + line.priceGrowth);
    }
    if (isNum(qty) && isNum(price)) {
      total += qty * price * factor;
      any = true;
    }
  }
  return any ? total : null;
}

// ---------------- 诊断 ----------------

interface DiagnosticContext {
  hasBalance: boolean;
  missingFullMode: readonly string[];
  cashTieByYear: Record<string, number>;
}

function buildDiagnostics(
  rows: FinanceYearRow[],
  mode: 'light' | 'full',
  ctx: DiagnosticContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const last = rows[rows.length - 1];
  const hist = rows.filter((r) => !r.forecast);
  const fc = rows.filter((r) => r.forecast);

  if (!rows.length) {
    return [{
      level: 'error',
      code: 'NO_DATA',
      title: '还没有录入任何数据',
      detail: '至少需要「营业收入」和「营业成本」两个科目的历史数据, 才能算出经营状况。',
      module: null,
    }];
  }

  // 1. 现金为负 → 资金缺口
  const negCash = fc.find((r) => isNum(r.indicators.cash_balance) && r.indicators.cash_balance! < 0);
  if (negCash) {
    out.push({
      level: 'error',
      code: 'CASH_NEGATIVE',
      title: `${negCash.year} 预计现金余额为负`,
      detail: `按当前假设推演, ${negCash.year} 期末货币资金为 ${fmt(negCash.indicators.cash_balance!)}。资金缺口意味着经营现金流撑不住, 需要压降应收/存货、增加融资, 或调整增长假设。`,
      module: null,
    });
  }

  // 2. 经营现金流连续为负
  const negCfo = fc.filter((r) => isNum(r.indicators.operating_cash_flow) && r.indicators.operating_cash_flow! < 0);
  if (negCfo.length >= 2) {
    out.push({
      level: 'warn',
      code: 'NEG_CFO_STREAK',
      title: `连续 ${negCfo.length} 年经营现金流为负`,
      detail: `${negCfo.map((r) => r.year).join('、')} 的经营现金流都为负, 收入增长没有转化成现金, 常见原因是应收账款或存货占用过高。`,
      module: 'contract',
    });
  }

  // 3. 毛利率下滑
  const firstHist = hist[0];
  if (firstHist && last) {
    const gm0 = firstHist.indicators.gross_margin;
    const gm1 = last.indicators.gross_margin;
    if (isNum(gm0) && isNum(gm1) && gm1 < gm0 - 0.03) {
      out.push({
        level: 'warn',
        code: 'GROSS_MARGIN_DOWN',
        title: '毛利率较期初明显下滑',
        detail: `毛利率从 ${pct(gm0)} 降到 ${pct(gm1)}, 相差 ${((gm0 - gm1) * 100).toFixed(1)} 个百分点。建议核对采购成本、售价与产品结构。`,
        module: 'tax',
      });
    }
  }

  // 4. 应收周转天数恶化
  if (hist.length >= 2) {
    const d0 = hist[0].indicators.dso;
    const d1 = last.indicators.dso;
    if (isNum(d0) && isNum(d1) && d1 > d0 + 10) {
      out.push({
        level: 'warn',
        code: 'DSO_UP',
        title: '应收账款周转明显变慢',
        detail: `应收周转天数从 ${d0.toFixed(0)} 天升到 ${d1.toFixed(0)} 天。钱回不来会直接压住现金流, 建议核对账期与催收条款。`,
        module: 'contract',
      });
    }
  }

  // 5. 资产负债率过高
  const dr = last.indicators.debt_ratio;
  if (isNum(dr) && dr > 0.7) {
    out.push({
      level: 'warn',
      code: 'HIGH_LEVERAGE',
      title: '资产负债率偏高',
      detail: `期末资产负债率 ${pct(dr)}, 超过 70% 的安全线。抗风险能力弱, 建议核对借款结构与还款安排。`,
      module: null,
    });
  }

  // 6. 利息保障倍数不足(只在净利息支出的前提下才有意义)
  const ic = last.indicators.interest_coverage;
  if (isNum(ic) && ic < 2) {
    out.push({
      level: 'warn',
      code: 'LOW_INTEREST_COVER',
      title: '利息保障倍数不足 2 倍',
      detail: `当前 ${ic.toFixed(2)} 倍, 利润勉强够付利息, 收入一旦下滑就会亏损。建议核对借款利率与经营负债。`,
      module: null,
    });
  }

  // 7. 校验行不为 0
  if (mode === 'full') {
    const bad = fc.filter((r) => {
      const ta = sumKeys(r.balance, ASSET_KEYS);
      const tl = sumKeys(r.balance, LIABILITY_KEYS);
      const te = sumKeys(r.balance, EQUITY_KEYS);
      return isNum(ta) && isNum(tl) && isNum(te) && Math.abs(ta - tl - te) > TOL;
    });
    if (bad.length) {
      const gaps = bad
        .map((r) => `${r.year} 差 ${fmt(Math.abs(balanceGapOf(r)))}`)
        .join('; ');
      out.push({
        level: 'warn',
        code: 'BALANCE_MISMATCH',
        title: '资产负债未完全平衡',
        detail: `${gaps}。常见原因是漏填了某个科目。若你的报表里有本工具未覆盖的科目, 可把它们的合计填进「其他资产(汇总)」「其他负债(汇总)」或「其他权益(汇总)」来配平。`,
        module: null,
      });
    }
  } else {
    const missingLabels = ctx.missingFullMode
      .map((k) => ACCOUNT_MAP.get(k)?.label ?? k)
      .join('、');
    out.push({
      level: 'info',
      code: 'LIGHT_MODE',
      title: '当前是简表分析模式',
      detail: ctx.hasBalance
        ? `还缺 ${missingLabels} 才能升级为三表联动。补齐后可进一步得到资产负债率、现金缺口与自由现金流。`
        : '仅凭利润表数据即可看出盈利结构与利润率趋势。若补充「货币资金 / 应收账款 / 应付账款 / 实收资本 / 未分配利润」, 可进一步得到营运资金占用、偿债能力与现金流预测。',
      module: null,
    });
  }

  // 8. 收入负增长
  const negGrowth = fc.filter((r) => isNum(r.indicators.revenue_growth) && r.indicators.revenue_growth! < 0);
  if (negGrowth.length >= 2) {
    out.push({
      level: 'info',
      code: 'REVENUE_DECLINE',
      title: `预测期收入连续 ${negGrowth.length} 年下滑`,
      detail: `${negGrowth.map((r) => r.year).join('、')} 收入负增长。可在「预测假设」里调高增长率或改用量价驱动。`,
      module: null,
    });
  }

  // 9. 现金流量表与资产负债表对不上(录入数据自检)
  const tieBad = Object.entries(ctx.cashTieByYear).filter(([, v]) => Math.abs(v) > TOL);
  if (tieBad.length) {
    const detail = tieBad.map(([y, v]) => `${y} 年差 ${fmt(v)}`).join('; ');
    out.push({
      level: 'warn',
      code: 'CASH_TIE_MISMATCH',
      title: '现金流量表与资产负债表对不上',
      detail: `${detail}。通常是因为「经营活动现金流净额」或「资本开支」填错/漏填, 或者中间有现金分红、借款等未录入项。`,
      module: null,
    });
  }

  return out;
}

/**
 * 行业适配诊断(方法论第六章 6.2「关键科目替换」)
 *
 * 选行业不是标签, 是一份**录入完整性检查**:
 *   该行业的关键科目没录, 引擎就会用兜底假设硬推 —— 预测能出数, 但那个数不能直接用。
 *   这种「能算但算错了」最危险, 所以要明确报出来。
 *
 * ⚠ 不选行业(generic / 不填)时**一条都不报** ——
 *   通用口径下没有「该行业必须录」这回事, 不能凭空造缺失项。
 */
function buildIndustryDiagnostics(
  industry: unknown,
  input: FinanceInput,
  historyYears: string[],
): Diagnostic[] {
  const ind = getIndustry(industry);
  if (!ind) return [];

  const out: Diagnostic[] = [];
  const missingForecast: string[] = [];
  const missingBalance: string[] = [];

  for (const ka of ind.keyAccounts) {
    if (series(input, ka.key, historyYears).some(isNum)) continue;
    const label = ACCOUNT_MAP.get(ka.key)?.label ?? ka.key;
    const item = `${label}(${ka.note})`;
    if (INDUSTRY_FORECAST_INPUT_KEYS.has(ka.key)) missingForecast.push(item);
    else missingBalance.push(item);
  }

  if (missingForecast.length) {
    out.push({
      level: 'warn',
      code: 'INDUSTRY_ACCOUNT_MISSING',
      title: `「${ind.name}」行业的关键科目还没录, 预测会失真`,
      detail: `缺: ${missingForecast.join('、')}。这些科目直接参与预测外推(占用率 / 周转), 缺了引擎只能用兜底假设把数硬推出来 —— 预测能出数, 但那个数不能直接拿去用。`,
      module: null,
    });
  }

  if (missingBalance.length) {
    out.push({
      level: 'info',
      code: 'INDUSTRY_ACCOUNT_MISSING_INFO',
      title: `「${ind.name}」行业还有科目没录, 资产负债可能对不上`,
      detail: `缺: ${missingBalance.join('、')}。这些科目不直接参与外推, 但会计入资产负债合计 —— 不填会让「资产 = 负债 + 权益」对不上。`,
      module: null,
    });
  }

  if (ind.cautions.length) {
    out.push({
      level: 'info',
      code: 'INDUSTRY_CAUTION',
      title: `「${ind.name}」行业的口径提醒`,
      detail: `${ind.cautions.join('; ')}。`,
      module: null,
    });
  }

  return out;
}

/**
 * 诊断里的金额 —— **原值输出, 不做缩写**
 *
 * ⚠ 2026-11-15 修: 以前是「>= 1 万就写成 X 万」, 但引擎根本不知道模型单位
 *   (元 / 万元 / 亿元 都可能), 于是「3400 万元」会被写成「0.34 万」—— 差 1 万倍。
 *   跟展示层那天修掉的是同一个坑。
 *   引擎只管原值; 单位由界面和导出层说明(「金额单位同模型设定」)。
 */
function fmt(x: number): string {
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}

/** 某一行的资产负债差额(资产 − 负债 − 权益) */
function balanceGapOf(r: FinanceYearRow): number {
  const ta = sumKeys(r.balance, ASSET_KEYS);
  const tl = sumKeys(r.balance, LIABILITY_KEYS);
  const te = sumKeys(r.balance, EQUITY_KEYS);
  if (!isNum(ta) || !isNum(tl) || !isNum(te)) return 0;
  return ta - tl - te;
}
