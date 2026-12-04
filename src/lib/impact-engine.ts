// =====================================================
// 行业方法论量化引擎
//
// 输入: 审核点回答 + 行业假设
// 输出: 折算的"年化现金流损失"(单位:分)
//
// 方法论基础: DCF + 自由现金流 + 折现率(详见 lib/data/method.ts)
// 量化逻辑: 把每一项合规风险折算为"对年度自由现金流的扣减项"
//
// 为后期新模块(税法/数据合规)预留: 只要新增 impactRule 注册即可
// =====================================================

// ⚠ 税务规则的税率/门槛一律取自 tax-engine.ts —— **单一事实源**。
//   两处各写一份数字, 迟早分叉(印花税运输合同 0.05% vs 0.03% 就是这么来的)。
import {
  calcStampDuty,
  VAT_THRESHOLD_MONTHLY_CENTS,
  VAT_SMALL_SCALE_REDUCED_RATE,
  MICRO_ACTUAL_RATE,
  MICRO_LIMITS,
  CIT_STATUTORY_RATE,
  STAMP_DUTY_RATES,
} from './tax-engine';

// ⚠ 劳动规则的法定常量一律取自 labour-engine.ts —— **单一事实源**。
//   个保法第57条的罚款上限曾被写成 5,000,000 分(= 5 万元), 注释却写「5000 万」——
//   差 1000 倍。法定数字必须有一个被守卫钉死的来源。
import {
  PIPL_ART57_MAX_FINE_CENTS,
  PIPL_ART57_SEVERE_MAX_FINE_CENTS,
  LABOUR_DISMISSAL_COMPENSATION_MULTIPLIER,
  LABOUR_ECONOMIC_COMPENSATION_MULTIPLIER,
  LABOUR_UNWRITTEN_CONTRACT_MULTIPLIER,
  LABOUR_OVERTIME_MIN_GAP_RATIO,
} from './labour-engine';

// =====================================================
// 敞口分组: 同组**取最高档**, 不累加 (2026-12-04 第二十五版)
// =====================================================
//
// ⚠ 为什么需要(这是第9章拆规则后的必然结果):
//   劳动第9章拆成「经济补偿 N」与「违法解除赔偿 2N」两条规则后, 同一批被解除的
//   劳动者可能在 9/2、9/4、9/5、9/8(N)与 9/9(2N)几项里都被填了人数与工龄 ——
//   客户是按审核点逐项作答的, 这很正常。
//   依《劳动合同法》第87条, 违法解除的赔偿金是经济补偿标准的**二倍**,
//   **取代**经济补偿(N), 不是 N + 2N ——
//   直接相加等于把同一批人算成 3N, 敞口虚高 50%。
//   → 这几项同属一个 exposureGroup, 结算时**只取最高的一笔**,
//     其余项金额归零, 并在文案里注明「本项不重复计入总额」。
//
// ⚠ 为什么取「最高的一笔」而不是「相加」或「取最小」:
//   · 相加 → 同一笔敞口被算 N 次(合同模块历史上踩过这个坑, 报告金额直接失真);
//   · 取最小 → 刻意低估客户的法定责任, 对合规服务是危险的;
//   · 取最高 → 既不重复计, 也不低估敞口, 且规则可用一句话讲清楚。
//
// ⚠ 取最高也意味着一种取舍(写在这里, 免得以后有人以为是 bug):
//   如果客户在 9/2(5人)与 9/4(2人)里填的**确实是两批不同的人**,
//   真实敞口是 N(5) + N(2), 而本规则只计 N(5) —— 少计 N(2)。
//   平台无法从作答里判断两批人是否重叠(也没有权威依据可判),
//   所以选择「同一笔敞口只计一次」这条与合同/税务模块一致的口径。
// =====================================================

/**
 * 敞口分组的中文名 —— 客户可见文案里**不许**出现机器 key。
 * ⚠ 每个 exposureGroup 都必须在这里有名字, 否则守卫会报红
 *   (分组名会原样印进报告的「不重复计入」说明里)。
 */
export const EXPOSURE_GROUP_LABELS: Record<string, string> = {
  labour_termination_compensation: '解除/终止劳动合同的经济补偿',
};

export type ExposureGroupInput = {
  /** 这一项的金额(分) */
  impactCents: number;
  /** 敞口分组; 空 = 不参与分组 */
  exposureGroup?: string | null;
};

export type ExposureGroupResolved<T> = {
  row: T;
  /** 实际计入总额的金额(分) */
  countedCents: number;
  /** 是否被同组更高的一笔取代 */
  superseded: boolean;
  /** 客户可见的说明(被取代时才有) */
  note: string | null;
};

/**
 * 同组敞口**取最高档** —— 返回每一项实际计入总额的金额。
 *
 * ⚠ 纯函数: 数据进、结果出, 不读全局状态 —— 守卫能直接对它做变异反证。
 */
export function reconcileExposureGroups<T extends ExposureGroupInput>(
  rows: T[],
): ExposureGroupResolved<T>[] {
  const groups = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const g = row.exposureGroup;
    if (!g) return;
    const list = groups.get(g);
    if (list) list.push(i);
    else groups.set(g, [i]);
  });

  const out: ExposureGroupResolved<T>[] = rows.map((row) => ({
    row,
    countedCents: row.impactCents,
    superseded: false,
    note: null,
  }));

  for (const [group, idxs] of groups) {
    // 金额为正的项才参与「取最高档」
    let bestIdx = -1;
    let bestCents = 0;
    for (const i of idxs) {
      const c = rows[i].impactCents;
      if (c > bestCents) {
        bestCents = c;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) continue; // 全组都没钱 → 不用写任何说明
    const label = EXPOSURE_GROUP_LABELS[group] ?? group;
    for (const i of idxs) {
      if (i === bestIdx) continue;
      if (rows[i].impactCents <= 0) continue; // 本来就没金额, 不必写说明
      out[i].countedCents = 0;
      out[i].superseded = true;
      out[i].note = `（与同组其他项属同一笔「${label}」敞口, 报告总额按该组最高的一笔计入, 本项不重复计入总额）`;
    }
  }
  return out;
}

/** 取某条量化规则所属的敞口分组(没有分组 → null) */
export function getExposureGroup(impactKey: string | null | undefined): string | null {
  if (!impactKey) return null;
  return getRule(impactKey)?.exposureGroup ?? null;
}

export type IndustryAssumption = {
  revenueCents: number; // 年营收
  grossMargin: number; // 0~1
  headcount: number; // 员工数
  avgSalaryCents: number; // 平均月薪(分)
  industryCode: string; // 行业代码
  // 衍生指标
  estimatedGrossProfitCents: number; // 毛利 = 营收 * 毛利率
  estimatedNetProfitCents: number; // 净利(粗估:毛利 * 0.4)
};

export const FOLD = {
  // 估算公司净利率:毛利 * 净利率系数
  // 来源: 行业方法论第十二部分 - 自由现金流估算框架
  netMarginOfGross: 0.4,
  // 折现率(行业方法论推荐 8-9%)
  discountRate: 0.09,
  // 永续增长率(对应方法论"净产出的稳定增长率")
  perpetualGrowth: 0.03,
};

export function deriveAssumptions(input: {
  revenueCents: number;
  grossMargin: number;
  headcount: number;
  avgSalaryCents: number;
  industryCode: string;
}): IndustryAssumption {
  const grossProfit = Math.round(input.revenueCents * input.grossMargin);
  const netProfit = Math.round(grossProfit * FOLD.netMarginOfGross);
  return {
    revenueCents: input.revenueCents,
    grossMargin: input.grossMargin,
    headcount: input.headcount,
    avgSalaryCents: input.avgSalaryCents,
    industryCode: input.industryCode,
    estimatedGrossProfitCents: grossProfit,
    estimatedNetProfitCents: netProfit,
  };
}

export type AnswerInput = Record<string, unknown>;

/**
 * 用户没填 → 用的是默认值 → 必须在 narrative 里标明是假设值。
 *
 * ⚠ 口径纪律(2026-12-01, 第十八版):
 *   默认值是**典型值假设**, 不是事实 —— 报告里印出来的是「平台假设」,
 *   不是「客户的事实」。不标 = 平台替客户陈述业务事实。
 */
function markAssumption(answer: AnswerInput, key: string): string {
  return answer[key] === undefined || answer[key] === null ? '(默认值假设)' : '';
}

/** 基数没填 → 不出金额, 也不要把默认的比率印成客户的数据 */
function isBlank(v: unknown): boolean {
  return v === undefined || v === null || v === '';
}

/** 数字输入取值: 未填 → 用默认值(劳动规则一律 0) */
function numInput(v: unknown, fallback: number): number {
  if (isBlank(v)) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 找出**第一个没填的输入** —— 基数(人数/金额/件数)不填就不该有任何数字。
 *
 * ⚠ 基数填 0 也按「没填」处理:
 *   「涉及 0 人」与「没填涉及人数」在报告里长得一样, 而两者都不该产生金额。
 *   写成 0 反而是在替客户断言「没有敞口」。
 * ⚠ 比例填 0 是**合法值**(如「差额比例 0」= 没少付), 所以比例只判「未填」。
 */
function firstMissingInput(
  inputs: ImpactRule['inputs'],
  answer: AnswerInput,
  defaults: Record<string, number>,
): { key: string; label: string } | null {
  for (const inp of inputs || []) {
    const raw = answer[inp.key];
    if (inp.base) {
      if (isBlank(raw) || !numInput(raw, 0)) return { key: inp.key, label: inp.label };
    } else if (isBlank(raw)) {
      return { key: inp.key, label: inp.label };
    }
  }
  return null;
}

/** 「分」→ 「元」, 带千分位(报告里所有金额都走这里) */
function yuan(cents: number): string {
  return `¥${(cents / 100).toLocaleString('en-US')}`;
}

/**
 * 经济补偿月数(《劳动合同法》第47条 + 《劳动合同法实施条例》第27条)
 *
 * ⚠ 法定折算, 不是四舍五入:
 *   · 每满一年支付一个月工资;
 *   · 六个月以上不满一年的, 按一年计算;
 *   · 不满六个月的, 支付半个月工资。
 *   → 工龄 3 年 → 3 个月; 3.5 年 → 4 个月; 3.2 年 → 3.5 个月。
 *
 * ⚠ 为什么不用 Math.round(工龄):
 *   3.2 年按 3 个月算就少赔了半个月工资, 而报告印的是「客户要赔多少」——
 *   少算的那半个月不会有人来补。
 */
export function economicCompensationMonths(tenureYears: number): number {
  if (!Number.isFinite(tenureYears) || tenureYears <= 0) return 0;
  const full = Math.floor(tenureYears);
  const rest = tenureYears - full;
  return full + (rest >= 0.5 ? 1 : rest > 0 ? 0.5 : 0);
}

export type ImpactContext = {
  assumption: IndustryAssumption;
  answer: AnswerInput;
  riskLevel: 'HIGH' | 'MID' | 'LOW';
};

export type ImpactResult = {
  impactCents: number; // 年化损失(分),正数表示"损失"
  narrative: string; // 文字解释
  // 折算到公司层面(基于方法论第十四部分公式)
  revenueImpactPct: number; // 占营收比
  profitImpactPct: number; // 占净利比
  /**
   * 敞口分组 —— 与本项同一组的多项, 总额**取最高档不累加**(见 reconcileExposureGroups)。
   * ⚠ 2026-12-04(第二十五版) 新增。
   */
  exposureGroup?: string;
};

export type ImpactRule = {
  key: string;
  module: string; // labour | contract | tax | ...
  description: string;
  formula: string; // 公式展示
  /**
   * 定性识别项 —— **不折算金额**(2026-11-27 行业风险类型化改造新增)
   *
   * ⚠ 为什么需要这个标记:
   *   computeImpact 在「找不到规则」时**不产出金额**(2026-12-03 起兜底公式已删除),
   *   但挂一条恒返回 0 的定性规则有两个好处:
   *     ① 报告里有一句明确的定性说明, 而不是「未配置量化公式」这种
   *        看起来像**漏配**的措辞 —— 前者是说「这项是识别项, 本来就不折算」,
   *        后者是说「这项没配公式, 是个坑」;
   *     ② 守卫能机械判定「每项都挂了规则」(无空 impactKey), 不用猜。
   */
  qualitative?: boolean;
  /**
   * 法定金额 —— **不套用风险等级折算系数**(2026-12-02, 第十九版)
   *
   * ⚠ 为什么需要这个标记:
   *   computeImpact 默认对非定性规则套「风险等级系数」(HIGH 全额 / MID 半额 / LOW 四分之一)。
   *   那是劳动/合同的「敞口 × 发生概率」折算 —— 但税务算的是**法定应纳税额**:
   *   印花税 10 万元 × 0.03% = ¥30, 客户要么贴 ¥30, 要么一分不贴,
   *   **不存在「按风险等级打五折」这回事**。
   *   套上系数后报告金额印成 ¥15, 而同一行文案还写着「应贴花 ¥30」——
   *   **金额与文案自相矛盾**, 等于告诉客户「少贴一半也是合规的」。
   *   → 税务的 5 条定量规则一律标 statutoryAmount: 不折算, 文案也不追加「风险等级 … 系数」。
   */
  statutoryAmount?: boolean;
  /**
   * 敞口分组 —— 同一组内的多项**取最高档计入总额**, 不累加(2026-12-04 第二十五版)
   *
   * ⚠ 为什么需要这个字段:
   *   劳动第9章拆成「经济补偿 N」与「违法解除赔偿 2N」两条规则后, 同一批被解除的
   *   劳动者可能在 9/2、9/4、9/5、9/8(N)与 9/9(2N)几项里都被填数。
   *   依《劳动合同法》第87条, 违法解除的赔偿金是经济补偿标准的**二倍**,
   *   **取代**经济补偿(N), 不是 N + 2N —— 直接相加等于把同一批人算成 3N, 敞口虚高 50%。
   *   → 这几项同属一个 exposureGroup, 结算时只取**最高的一笔**,
   *     其余项金额归零并在文案里注明「本项不重复计入总额」。
   *
   * ⚠ 为什么不能靠「让客户只填一项」来防重复:
   *   客户是按审核点逐项作答的, 同一批人在「经济补偿计算」和「违法解除赔偿」两项
   *   都填人数是很自然的事 —— 平台不能假设客户只填一项, 也不能替客户判断哪项填错。
   */
  exposureGroup?: string;
  /**
   * 本规则读取的输入(answer 里的键) —— **给守卫用的元数据**(2026-12-01, 第十八版)
   *
   * ⚠ 为什么要有它:
   *   「formula 漏了预期违约率」「同一笔敞口被挂了好几项各算一遍」这类错,
   *   光靠人读是守不住的 —— 必须让守卫能机械判定:
   *     ① compute 确实读了每个 key(不然 formula 写了一个不存在的输入);
   *     ② formula 里逐项提到了每个 label(不然客户按 formula 复算得不到报告里的数);
   *     ③ 清单里挂了这条规则的项, answerSchema 必须声明了全部 key
   *        (不然用户没有输入的入口, 规则永远算不出东西);
   *     ④ 挂载项声明的字段必须 ⊆ 本规则读的 key
   *        (不然表单里挂着根本用不上的字段, 客户填了以为有影响)。
   */
  inputs?: Array<{ key: string; label: string; base?: boolean }>;
  /**
   * 本规则的默认输入值 —— **给守卫用的元数据**(2026-12-01, 第十八版)
   *
   * ⚠ 机械保障的两条硬规则(守卫会判红):
   *   ① **基数输入(base)的默认值必须是 0** —— 基数是「金额/件数」这类
   *      不填就不该有任何数字的东西。基数默认值 > 0 = 平台替客户编一个数,
   *      这正是 `unclear_jurisdiction` 零输入造出 ¥8,400 的成因。
   *   ② **非基数输入的默认值必须在 narrative 里标明「(默认值假设)」** ——
   *      默认值是典型值假设, 不是客户的事实。
   */
  defaults?: Record<string, number>;
  compute: (ctx: ImpactContext) => { impactCents: number; narrative: string };
};

// 行业方法论引擎核心:
// V = Σ(Dt / (1+r)^t)
// 把"一年损失"折现成"对当期净产出的影响"

// =====================================================
// 劳动合规模块的量化规则
// =====================================================
//
// ⚠ 2026-12-03(第二十一版) 按合同模块(第十八版)的同一套口径纪律重写:
//   ① **基数输入默认值必须是 0** —— 基数是「金额/件数」这类不填就不该有数字的东西。
//      原来 `collective_contract_missing` 零输入就造出 ¥4,000;
//      `social_insurance_shortfall` 默认欠缴 1 年、缴费比 0.3;
//      `overtime_underpay` 默认月加班 20 小时、少付 50%;
//      `illegal_dismissal` 默认工龄 3 年; `probation_violation` 默认试用期 1 个月、差 20%。
//      这些默认值都是**平台替客户编的业务事实**, 不是法定值。
//   ② **比例输入不设假设值** —— 除非它是法定下限(如加班工资法定差额 50%),
//      否则一律默认 0, 并且在 narrative 里标「(默认值假设)」。
//   ③ **基数没填就不出金额**, 也不要把默认的比率印成客户的数据 ——
//      narrative 要如实说「未填写 X, 未估算金额」。
//   ④ 法定数字一律取自 labour-engine.ts, 不在引擎里现写。
//
// ⚠ 默认值与输入表集中在这里, 同时供 `inputs`/`defaults` 元数据与 compute 使用 ——
//   两处各写一份的话, 守卫查的默认值和真正生效的默认值会对不上。
//
// ⚠⚠ 2026-12-03 的两条硬口径(劳动模块 9 条定量规则全部适用):
//   ① **默认值一律 0** —— 基数(人数/金额/件数)与比例(率)都不设"典型值假设"。
//      原来 `collective_contract_missing` 默认 2 起/年 × 5000 元/案 × 40% 败诉率,
//      零输入就造出 ¥4,000; `social_insurance_shortfall` 默认欠缴 1 年、缴费比 0.3;
//      `overtime_underpay` 默认月加班 20 小时、少付 50%; `illegal_dismissal` 默认工龄 3 年;
//      `probation_violation` 默认试用期 1 个月、差 20%。**全是平台替客户编的业务事实。**
//   ② **输入没填就不出金额**, narrative 如实说「未填写 X, 未估算金额」。
//      法定数字(加班 50% 差额、二倍工资、2N 赔偿)一律取自 labour-engine.ts, 不在引擎里现写。
const LABOUR_CONTRACT_INPUTS = [
  { key: 'monthsWithoutContract', label: '未签合同月数', base: true },
  { key: 'affectedHeadcount', label: '涉及人数', base: true },
];
const LABOUR_SOCIAL_INSURANCE_INPUTS = [
  { key: 'yearsUnpaid', label: '欠缴年数', base: true },
  { key: 'shortfallRatio', label: '缴费基数差额比例' },
  { key: 'affectedHeadcount', label: '涉及人数', base: true },
];
const LABOUR_OVERTIME_INPUTS = [
  { key: 'monthlyOvertimeHours', label: '月均加班小时数', base: true },
  { key: 'underpayRatio', label: '差额比例' },
  { key: 'affectedHeadcount', label: '涉及人数', base: true },
];
/**
 * ⚠ 2026-12-04(第二十五版): 解除/终止补偿的**统一输入**。
 *   N(经济补偿)与 2N(违法解除赔偿)两条规则读的是同一组基数 ——
 *   同一批人、同一个工龄, 只是法定倍数不同(第47条 vs 第87条)。
 */
const LABOUR_TERMINATION_INPUTS = [
  { key: 'affectedHeadcount', label: '涉及人数', base: true },
  { key: 'avgTenureYears', label: '平均工龄', base: true },
];
const LABOUR_INJURY_INPUTS = [
  { key: 'annualInjuryRate', label: '工伤年发生率' },
  { key: 'avgCompensationCents', label: '人均赔付', base: true },
  { key: 'affectedHeadcount', label: '涉及人数', base: true },
];
const LABOUR_PROBATION_INPUTS = [
  { key: 'probationMonths', label: '试用期月数', base: true },
  { key: 'wageGapRatio', label: '工资差额比例' },
  { key: 'affectedHeadcount', label: '涉及人数', base: true },
];
const LABOUR_PROCEDURE_INPUTS = [
  { key: 'expectedCasesPerYear', label: '年案件数', base: true },
  { key: 'avgLossPerCaseCents', label: '单案平均赔偿', base: true },
  { key: 'loseProbability', label: '败诉概率' },
];
const LABOUR_PERSONAL_DATA_INPUTS = [
  { key: 'possiblePenaltyCents', label: '可能处罚金额', base: true },
  { key: 'enforcementProbability', label: '触发概率' },
  { key: 'affectedHeadcount', label: '涉及人数', base: true },
];

const LABOUR_CONTRACT_DEFAULTS = { monthsWithoutContract: 0, affectedHeadcount: 0 };
const LABOUR_SOCIAL_INSURANCE_DEFAULTS = { yearsUnpaid: 0, shortfallRatio: 0, affectedHeadcount: 0 };
const LABOUR_OVERTIME_DEFAULTS = { monthlyOvertimeHours: 0, underpayRatio: 0, affectedHeadcount: 0 };
const LABOUR_TERMINATION_DEFAULTS = { affectedHeadcount: 0, avgTenureYears: 0 };
const LABOUR_PROBATION_DEFAULTS = { probationMonths: 0, wageGapRatio: 0, affectedHeadcount: 0 };
const LABOUR_PROCEDURE_DEFAULTS = { expectedCasesPerYear: 0, avgLossPerCaseCents: 0, loseProbability: 0 };
const LABOUR_PERSONAL_DATA_DEFAULTS = {
  possiblePenaltyCents: 0,
  enforcementProbability: 0,
  affectedHeadcount: 0,
};
const LABOUR_INJURY_DEFAULTS = { annualInjuryRate: 0, avgCompensationCents: 0, affectedHeadcount: 0 };

export const labourImpactRules: ImpactRule[] = [
  {
    key: 'no_written_contract',
    module: 'labour',
    description: '未签/超期未签书面劳动合同, 需支付二倍工资',
    formula: 'impact = 涉及人数 × 月薪 × 未签合同月数(二倍工资差额, 依《劳动合同法》第82条)',
    inputs: LABOUR_CONTRACT_INPUTS,
    defaults: LABOUR_CONTRACT_DEFAULTS,
    compute: ({ assumption, answer }) => {
      const missing = firstMissingInput(LABOUR_CONTRACT_INPUTS, answer, LABOUR_CONTRACT_DEFAULTS);
      if (missing) {
        return {
          impactCents: 0,
          narrative: `未签书面劳动合同的二倍工资差额(依《劳动合同法》第82条): 未填写${missing.label}, 未估算金额`,
        };
      }
      const months = numInput(answer.monthsWithoutContract, 0);
      const headcount = numInput(answer.affectedHeadcount, 0);
      const impact = Math.round(
        assumption.avgSalaryCents * months * headcount * (LABOUR_UNWRITTEN_CONTRACT_MULTIPLIER - 1),
      );
      return {
        impactCents: impact,
        narrative: `未签书面合同 ${months} 个月 × ${headcount} 人 × 月薪, 需支付二倍工资差额`,
      };
    },
  },
  {
    key: 'social_insurance_shortfall',
    module: 'labour',
    description: '未足额缴纳社会保险, 补缴+滞纳金+罚款',
    formula: 'impact = 涉及人数(其中未足额缴纳社会保险的人数) × 月薪 × 缴费基数差额比例 × 欠缴年数 × 12',
    inputs: LABOUR_SOCIAL_INSURANCE_INPUTS,
    defaults: LABOUR_SOCIAL_INSURANCE_DEFAULTS,
    compute: ({ assumption, answer }) => {
      const missing = firstMissingInput(
        LABOUR_SOCIAL_INSURANCE_INPUTS,
        answer,
        LABOUR_SOCIAL_INSURANCE_DEFAULTS,
      );
      if (missing) {
        return {
          impactCents: 0,
          narrative: `未足额缴纳社会保险的补缴敞口: 未填写${missing.label}, 未估算金额`,
        };
      }
      const yearsUnpaid = numInput(answer.yearsUnpaid, 0);
      const baseRatio = numInput(answer.shortfallRatio, 0);
      const headcount = numInput(answer.affectedHeadcount, 0);
      const impact = Math.round(
        assumption.avgSalaryCents * 12 * baseRatio * yearsUnpaid * headcount,
      );
      return {
        impactCents: impact,
        narrative: `社保欠缴 ${yearsUnpaid} 年 × ${headcount} 人 × 月薪基数 × ${baseRatio * 100}% 缴费比`,
      };
    },
  },
  {
    key: 'overtime_underpay',
    module: 'labour',
    description: '加班工资未足额支付(150%/200%/300%)',
    formula:
      'impact = 涉及人数 × 月薪 ÷ 174h × 月均加班小时数 × 法定最低差额 50% × 差额比例 × 12',
    inputs: LABOUR_OVERTIME_INPUTS,
    defaults: LABOUR_OVERTIME_DEFAULTS,
    compute: ({ assumption, answer }) => {
      const missing = firstMissingInput(LABOUR_OVERTIME_INPUTS, answer, LABOUR_OVERTIME_DEFAULTS);
      if (missing) {
        return {
          impactCents: 0,
          narrative: `加班工资未足额支付的差额: 未填写${missing.label}, 未估算金额`,
        };
      }
      const monthlyOvertimeHours = numInput(answer.monthlyOvertimeHours, 0);
      const underpayRatio = numInput(answer.underpayRatio, 0);
      const headcount = numInput(answer.affectedHeadcount, 0);
      const hourlyRate = assumption.avgSalaryCents / 174; // 月薪 / 174h(月均工时)
      // ⚠ 50% 是**法定下限**(工作日 150% − 实发 100%), 不是典型值假设。
      const monthlyLoss =
        monthlyOvertimeHours * hourlyRate * LABOUR_OVERTIME_MIN_GAP_RATIO * underpayRatio * headcount;
      const impact = Math.round(monthlyLoss * 12);
      return {
        impactCents: impact,
        narrative: `月均加班 ${monthlyOvertimeHours}h × ${headcount} 人 × 时薪 × 法定最低差额 50% × 差额比例 ${underpayRatio * 100}%, 年度累计`,
      };
    },
  },
  {
    // ⚠⚠ 2026-12-04(第二十五版) **拆成 N 与 2N 两条规则**。
    //
    //   原来只有一条 `illegal_dismissal`, 劳动第9章 6 项全挂它,
    //   而它的公式是「月薪 × 平均工龄 × **2**」——
    //   也就是说: 劳动者被迫解除(第38、46条)、非过错性辞退(第40条)、
    //   经济性裁员(第41条)、经济补偿计算(第47条)这些**依法只赔 N** 的情形,
    //   全被按「违法解除的 2N」算了 —— **法定口径错**, 敞口虚高一倍。
    //   依《劳动合同法》第87条, 只有**违法**解除/终止才按经济补偿标准的二倍赔偿;
    //   依第46、47条, 合法解除/终止只付 N(每满一年一个月工资)。
    //   → 拆成下面两条: `economic_compensation`(N)与 `illegal_dismissal_compensation`(2N)。
    //
    //   ⚠ 两条规则同属 exposureGroup「解除/终止劳动合同的经济补偿」:
    //     同一批被解除的劳动者, 2N **取代** N(不是 N + 2N)——
    //     结算时同组只取最高的一笔, 避免把同一批人算成 3N(见 reconcileExposureGroups)。
    key: 'economic_compensation',
    module: 'labour',
    description:
      '解除/终止劳动合同的经济补偿(《劳动合同法》第46、47条): 按工作年限每满一年支付一个月工资(N)',
    formula:
      '敞口 = 涉及人数 × 经济补偿月数 × 月薪  [经济补偿 N(依《劳动合同法》第46、47条): 每满一年支付一个月工资; 六个月以上不满一年的按一年计算, 不满六个月的支付半个月工资; 月工资按解除或终止前 12 个月平均工资计算, 且不高于本地区上年度职工月平均工资三倍(《劳动合同法实施条例》第27条); 经济补偿月数按平均工龄(年)折算 —— 每满一年 1 个月, 余数满 6 个月按 1 个月, 不足 6 个月按 0.5 个月]',
    inputs: LABOUR_TERMINATION_INPUTS,
    defaults: LABOUR_TERMINATION_DEFAULTS,
    exposureGroup: 'labour_termination_compensation',
    compute: ({ assumption, answer }) => {
      const missing = firstMissingInput(LABOUR_TERMINATION_INPUTS, answer, LABOUR_TERMINATION_DEFAULTS);
      if (missing) {
        return {
          impactCents: 0,
          narrative: `经济补偿(N, 依《劳动合同法》第46、47条): 未填写${missing.label}, 未估算金额`,
        };
      }
      // ⚠ 被解除的是**少数人**, 不用企业全员人数当默认(会严重高估) → 基数默认 0, 客户自己填。
      const headcount = numInput(answer.affectedHeadcount, 0);
      const tenureYears = numInput(answer.avgTenureYears, 0);
      const months = economicCompensationMonths(tenureYears);
      const impact = Math.round(
        assumption.avgSalaryCents * months * LABOUR_ECONOMIC_COMPENSATION_MULTIPLIER * headcount,
      );
      return {
        impactCents: impact,
        narrative: `经济补偿 N(《劳动合同法》第46、47条): ${headcount} 人 × 平均工龄 ${tenureYears} 年 → ${months} 个月工资 × 月薪`,
      };
    },
  },
  {
    // ⚠⚠ 2026-12-04(第二十五版) 新增: 违法解除/终止的赔偿金 = 经济补偿标准的**二倍**。
    //   依《劳动合同法》第87条: 「用人单位违反本法规定解除或者终止劳动合同, 由劳动行政部门
    //   责令限期支付赔偿金……赔偿金为劳动合同法第四十七条规定的经济补偿标准的二倍。」
    //   ⚠ 关键口径: 2N **取代** N, 不是 N + 2N —— 所以本规则与 N 规则同组,
    //     结算时同组只取最高的一笔(见 reconcileExposureGroups)。
    key: 'illegal_dismissal_compensation',
    module: 'labour',
    description:
      '违法解除/终止劳动合同的赔偿金(《劳动合同法》第87条): 按经济补偿标准的二倍支付(2N)',
    formula:
      '敞口 = 涉及人数 × 经济补偿月数 × 月薪 × 2  [违法解除/终止赔偿金 = 经济补偿标准的二倍(依《劳动合同法》第87条); 赔偿金取代经济补偿(N), 同一批被解除的劳动者不重复计 N —— 报告总额按该组最高的一笔计入; 经济补偿月数按平均工龄(年)折算 —— 每满一年 1 个月, 余数满 6 个月按 1 个月, 不足 6 个月按 0.5 个月(《劳动合同法》第47条)]',
    inputs: LABOUR_TERMINATION_INPUTS,
    defaults: LABOUR_TERMINATION_DEFAULTS,
    exposureGroup: 'labour_termination_compensation',
    compute: ({ assumption, answer }) => {
      const missing = firstMissingInput(LABOUR_TERMINATION_INPUTS, answer, LABOUR_TERMINATION_DEFAULTS);
      if (missing) {
        return {
          impactCents: 0,
          narrative: `违法解除/终止的赔偿金(2N, 依《劳动合同法》第87条): 未填写${missing.label}, 未估算金额`,
        };
      }
      const headcount = numInput(answer.affectedHeadcount, 0);
      const tenureYears = numInput(answer.avgTenureYears, 0);
      const months = economicCompensationMonths(tenureYears);
      const impact = Math.round(
        assumption.avgSalaryCents * months * LABOUR_DISMISSAL_COMPENSATION_MULTIPLIER * headcount,
      );
      return {
        impactCents: impact,
        narrative: `违法解除/终止赔偿金 2N(《劳动合同法》第87条): ${headcount} 人 × 平均工龄 ${tenureYears} 年 → ${months} 个月工资 × 月薪 × 2`,
      };
    },
  },
  {
    key: 'workplace_injury',
    module: 'labour',
    description: '工伤待遇支付责任(未参保/未认定/未支付), 工伤赔付敞口',
    formula: 'impact = 涉及人数 × 工伤年发生率 × 人均赔付',
    inputs: LABOUR_INJURY_INPUTS,
    defaults: LABOUR_INJURY_DEFAULTS,
    compute: ({ answer }) => {
      const missing = firstMissingInput(LABOUR_INJURY_INPUTS, answer, LABOUR_INJURY_DEFAULTS);
      if (missing) {
        return {
          impactCents: 0,
          narrative: `工伤待遇赔付敞口(未参保/未认定/未支付): 未填写${missing.label}, 未估算金额`,
        };
      }
      // ⚠ 年发生率是**比例**: 0 是合法值(没有工伤), 但"未填"不能当成 0 —— 上面已拦。
      const injuryRate = numInput(answer.annualInjuryRate, 0);
      const avgCompensation = numInput(answer.avgCompensationCents, 0);
      const headcount = numInput(answer.affectedHeadcount, 0);
      const impact = Math.round(headcount * injuryRate * avgCompensation);
      return {
        impactCents: impact,
        narrative: `${headcount} 人 × 工伤年发生率 ${injuryRate * 100}% × 人均赔付 ${yuan(avgCompensation)}`,
      };
    },
  },
  {
    key: 'probation_violation',
    module: 'labour',
    description: '试用期约定违法(超期/低于 80% 工资)',
    formula: 'impact = 涉及人数(处于试用期的员工人数, 同一员工只计一次) × 月薪 × 工资差额比例 × 试用期月数',
    inputs: LABOUR_PROBATION_INPUTS,
    defaults: LABOUR_PROBATION_DEFAULTS,
    compute: ({ assumption, answer }) => {
      const missing = firstMissingInput(LABOUR_PROBATION_INPUTS, answer, LABOUR_PROBATION_DEFAULTS);
      if (missing) {
        return {
          impactCents: 0,
          narrative: `试用期约定违法的工资差额敞口: 未填写${missing.label}, 未估算金额`,
        };
      }
      const probationMonths = numInput(answer.probationMonths, 0);
      const wageGapRatio = numInput(answer.wageGapRatio, 0);
      const headcount = numInput(answer.affectedHeadcount, 0);
      const impact = Math.round(
        assumption.avgSalaryCents * wageGapRatio * probationMonths * headcount,
      );
      return {
        impactCents: impact,
        narrative: `试用期 ${probationMonths} 月 × ${headcount} 人 × 月薪 ${wageGapRatio * 100}% 差额`,
      };
    },
  },
  {
    key: 'collective_contract_missing',
    module: 'labour',
    description: '规章制度未经民主程序, 仲裁/诉讼中可能被认定无效',
    formula: 'impact = 年案件数 × 单案平均赔偿 × 败诉概率',
    inputs: LABOUR_PROCEDURE_INPUTS,
    defaults: LABOUR_PROCEDURE_DEFAULTS,
    compute: ({ answer }) => {
      const missing = firstMissingInput(LABOUR_PROCEDURE_INPUTS, answer, LABOUR_PROCEDURE_DEFAULTS);
      if (missing) {
        return {
          impactCents: 0,
          narrative: `规章制度未经民主程序(《劳动合同法》第4条)导致的争议败诉敞口: 未填写${missing.label}, 未估算金额`,
        };
      }
      // ⚠ 原来这三个输入**都不在表单里**, 引擎却各自给了默认值
      //   (2 起/年 × 5000 元/案 × 40% 败诉率) → 零输入就造出 ¥4,000。
      //   现在默认值全为 0, 且表单里补上了这三个可采集字段。
      const expectedCases = numInput(answer.expectedCasesPerYear, 0);
      const avgLoss = numInput(answer.avgLossPerCaseCents, 0);
      const probability = numInput(answer.loseProbability, 0);
      const impact = Math.round(expectedCases * avgLoss * probability);
      return {
        impactCents: impact,
        narrative: `年 ${expectedCases} 起案件 × 单案平均赔偿 ${yuan(avgLoss)} × 败诉概率 ${probability * 100}%`,
      };
    },
  },
  {
    key: 'personal_data_violation',
    module: 'labour',
    description: '员工个人信息违规处理(个保法), 行政处罚+赔偿',
    formula:
      'impact = 可能处罚金额 × 触发概率(涉及人数仅说明影响范围, 不进公式; 法定上限见《个人信息保护法》第57条)',
    inputs: LABOUR_PERSONAL_DATA_INPUTS,
    defaults: LABOUR_PERSONAL_DATA_DEFAULTS,
    compute: ({ answer }) => {
      const missing = firstMissingInput(
        LABOUR_PERSONAL_DATA_INPUTS,
        answer,
        LABOUR_PERSONAL_DATA_DEFAULTS,
      );
      // ⚠ 法定上限(《个人信息保护法》第57条): 罚款五千万元以下, 情节严重五千万元以上一亿元以下。
      //   这两个数字**只作参考写进文案**, 金额由客户自己填, 缺省 0 ——
      //   平台不替客户断定「你会罚多少」。
      const ceiling = `法定上限 ${yuan(PIPL_ART57_MAX_FINE_CENTS)}, 情节严重 ${yuan(PIPL_ART57_SEVERE_MAX_FINE_CENTS)}`;
      if (missing) {
        return {
          impactCents: 0,
          narrative: `员工个人信息违规处理的处罚期望值(《个人信息保护法》第57条): 未填写${missing.label}, 未估算金额(${ceiling})`,
        };
      }
      const penalty = numInput(answer.possiblePenaltyCents, 0);
      const probability = numInput(answer.enforcementProbability, 0);
      const headcount = numInput(answer.affectedHeadcount, 0);
      const impact = Math.round(penalty * probability);
      return {
        impactCents: impact,
        narrative: `覆盖 ${headcount} 名员工, 个保法处罚期望值 = 可能处罚金额 ${yuan(penalty)} × 触发概率 ${probability * 100}%(${ceiling})`,
      };
    },
  },
  {
    // ⚠ 2026-11-27 行业风险类型化改造新增。
    //   行业专属审核项统一挂这个 key: 它只做风险识别, **不折算金额**。
    //
    //   为什么不给行业项挂现成的 key(如 no_written_contract):
    //     同一笔损失会被计两次 —— 通用项已经算过一遍, 行业项再算一遍金额翻倍。
    //   为什么不让它留空 impactKey:
    //     留空会走兜底公式(净利 × 0.5%/0.1%/0.02%),
    //     54 项凭空多出净利 10% 左右的金额。
    //     (2026-12-03 起兜底公式已删除 —— 留空不再造钱,
    //      但报告里会印「未配置量化公式」, 看起来像漏配, 仍然不专业。)
    //   两条路都是编造金额, 所以走第三条: 注册一条恒返回 0 的定性规则。
    key: 'industry_qualitative',
    module: 'labour',
    // ⚠ 2026-12-03(第二十四版): 原文案写「未配置量化公式」——
    //   客户看到的是「**没配公式**」, 像是个坑。
    //   现在每一项都在 src/lib/data/quant-basis-*.ts 里登记了**具体**量化公式,
    //   报告「计算依据」栏会逐项印出来。这里只说明「本项不折算金额」。
    description: '行业专属风险识别项 —— 本项不折算金额, 具体量化公式见「计算依据」',
    formula: '不折算金额 —— 行业专属识别项, 金额以专项评估/实际发生额为准',
    qualitative: true,
    compute: () => ({
      impactCents: 0,
      narrative: '行业专属风险识别项 —— 本项不折算金额, 具体量化公式见「计算依据」',
    }),
  },
  {
    // ⚠ 2026-12-03(第二十一版) 新增。
    //   劳动模块 65 个通用审核项原来**没挂 impactKey**, 全部落进 computeImpact
    //   的兜底公式(净利 × 0.5%/0.1%/0.02%) —— 也就是**凭空的金额**。
    //   现在兜底公式已被删除(找不到规则 → 金额 0 + 如实说明),
    //   这 65 项统一挂到本条定性规则上: 风险照识别, 金额恒为 0。
    //
    //   为什么不挂现成的量化 key(如 no_written_contract):
    //     同一笔损失会被重复计算 —— 通用项已经算过, 被挂的项再算一遍金额翻倍。
    //   为什么不用 industry_qualitative:
    //     那条是**行业专属项**专用; 通用项与行业项混用会让报告分不清来源。
    key: 'labour_qualitative',
    module: 'labour',
    // ⚠ 2026-12-03(第二十四版): 原文案写「未配置量化公式」——
    //   客户看到的是「**没配公式**」。现在每一项都登记了具体量化公式
    //   (src/lib/data/quant-basis-labour.ts), 报告「计算依据」栏逐项印出。
    description: '劳动合规风险识别项 —— 本项不折算金额, 具体量化公式见「计算依据」',
    formula: '不折算金额 —— 劳动合规识别项, 金额以专项评估/实际发生额为准',
    qualitative: true,
    compute: () => ({
      impactCents: 0,
      narrative: '劳动合规风险识别项 —— 本项不折算金额, 具体量化公式见「计算依据」',
    }),
  },
];

// =====================================================
// 合同审核模块的量化规则
// =====================================================
// ⚠ 2026-12-01(第十八版): 这一整块按现行法重写, 修掉六类硬缺陷
//   (依据: 6 个 worker 的官方源核实报告):
//   ① **法律定性错**: 原来只有一条 `invalid_contract_subject`「合同无效风险」,
//      挂在越权代表(民法典504条: **原则有效**)、超经营范围(505条: **不得仅以
//      超经营范围认定无效**)、可撤销事由(147-151条: **可撤销 ≠ 无效**)、
//      形式瑕疵(502条: **不影响效力**)等 13 项上 —— 报告里印「合同无效风险」,
//      而清单自己写着「原则上对法人发生效力」, **同一份报告两套口径打架**。
//      → 拆成 `contract_effect_flaw`(效力瑕疵: 待定/表见代理/可撤销/形式)
//        与 `contract_invalid`(真正会被认定无效)两条。
//   ② **零输入凭空造金额**: `unclear_jurisdiction` 不以金额为基数, 用户什么都不填,
//      7 个 HIGH 项**每项照样出 ¥1,200**, 合计 ¥8,400, 报告还印「年 1 起」「概率 40%」。
//      → 预期案件数默认改 0: 用户不填就不出金额。
//   ③ **单位错 10 倍**: costPerCase 写 200000 分 = **2,000 元**, 注释却写「2 万/案」。
//   ④ **formula 与 compute 不一致**: unclear_jurisdiction 的 formula 漏了
//      「单案额外损失」与「触发概率」; penalty_too_low 的 formula 漏了「预期违约率」。
//      客户按 formula 复算, 得不到报告里的数。
//      → 每条规则新增 `inputs` 元数据, 守卫**机械校验** formula 提到了每个输入。
//   ⑤ **同一笔敞口被乘 N 倍**: 原规则一律拿「合同金额 × 一个编出来的概率」当基数,
//      而同一类风险往往横跨好几项(效力瑕疵 8 项、管辖 6 项、举证 5 项、违约金 6 项),
//      每项各算一遍 → 合同金额的 2~3 倍, 报告上的损失额直接失真。
//      → 定性识别项统一挂 `contract_qualitative`(金额恒 0, 复用劳动模块
//        `industry_qualitative` 的做法); 真正要折算金额的, **每类只挂一个承载项**
//        (挂载表见 contract-items.ts, 守卫会机械校验「每条定量规则恰好 1 个载体」)。
//   ⑥ **申请执行期间 ≠ 诉讼时效**: 民诉法第250条(2年)与民法典第188条(3年)
//      是两个制度, 起算点与失效后果都不同, 不能共用一个「失效率」。
//      → 拆出独立的 `enforcement_period`。
//
// ⚠ 口径纪律(与劳动模块一致): 默认值是**典型值假设**, 不是事实 ——
//   所以 narrative 里必须标出哪些数字是用户填的、哪些是默认值假设;
//   基数没填就**不出金额**, 也不把默认比率印成客户的数据。
// ⚠ 默认值集中在这里, 同时供 `defaults` 元数据与 compute 使用 ——
//   两处各写一份的话, 守卫查的默认值和真正生效的默认值会对不上。
const PENALTY_DEFAULTS = { contractAmountCents: 0, expectedBreachRate: 0.1, actualLossRatio: 0.5, currentPenaltyCoverage: 0.1 };
const JURISDICTION_DEFAULTS = { expectedCasesPerYear: 0, costPerCaseCents: 2000000, extraLossPerCaseCents: 1000000, jurisdictionIssueRate: 0.4 };
const EVIDENCE_DEFAULTS = { contractAmountCents: 0, evidenceLossRate: 0.2 };
const LIMITATION_DEFAULTS = { receivableCents: 0, expectedLossRate: 0.05 };

export const contractImpactRules: ImpactRule[] = [
  {
    key: 'contract_effect_flaw',
    module: 'contract',
    description:
      '签约主体或意思表示存在效力瑕疵(越权代表、无权代理、可撤销事由、形式瑕疵), 合同效力待定或被撤销的风险',
    formula:
      '定性识别项 —— 不折算金额。效力瑕疵是**或然风险**, 平台不预设发生概率(无权威依据); 金额以专项评估/实际发生额为准',
    qualitative: true,
    compute: () => ({
      impactCents: 0,
      narrative:
        '效力瑕疵风险识别项(定性, 不折算金额): 越权代表/无权代理属效力待定或表见代理, 欺诈胁迫重大误解显失公平属**可撤销**, 形式瑕疵不影响效力 —— 均**不等于「合同无效」**; 金额以专项评估为准',
    }),
  },
  {
    key: 'contract_invalid',
    module: 'contract',
    description:
      '合同因违反强制性规定、违背公序良俗或缺失资质而被认定无效的风险(民法典第153条、第144条等)',
    formula:
      '定性识别项 —— 不折算金额。合同无效的后果是返还财产/折价补偿, 不是损失全部合同金额',
    qualitative: true,
    compute: () => ({
      impactCents: 0,
      narrative:
        '合同无效风险识别项(定性, 不折算金额): 违反强制性规定/违背公序良俗/无资质经营可致合同无效; 依法的后果是返还财产或折价补偿, 非合同全额; 金额以专项评估为准',
    }),
  },
  {
    key: 'contract_qualitative',
    module: 'contract',
    // ⚠ 2026-12-03(第二十四版): 原文案写「未配置量化公式」——
    //   客户看到的是「**没配公式**」。现在每一项都登记了具体量化公式
    //   (src/lib/data/quant-basis-contract.ts), 报告「计算依据」栏逐项印出。
    description: '合同合规风险识别项 —— 本项不折算金额, 具体量化公式见「计算依据」',
    formula: '不折算金额 —— 风险识别项, 金额以专项评估/实际发生额为准',
    qualitative: true,
    compute: () => ({
      impactCents: 0,
      narrative: '合同合规风险识别项 —— 本项不折算金额, 具体量化公式见「计算依据」',
    }),
  },
  {
    key: 'penalty_too_low',
    module: 'contract',
    description:
      '违约金约定不足以弥补实际违约损失(依民法典第585条可请求增加), 或约定过分高于损失(超损失30%, 依合同编通则解释第65条可请求减少)',
    formula:
      'impact = 合同金额 × 预期违约率 × max(0, 实际损失率 − 违约金覆盖率)   [低于损失方向; 调整须当事人依《合同编通则解释》第64条主张, 损失由主张方举证; 「过分高于损失」以超损失 30% 为界(第65条)]',
    inputs: [
      { key: 'contractAmountCents', label: '合同金额', base: true },
      { key: 'expectedBreachRate', label: '预期违约率' },
      { key: 'actualLossRatio', label: '实际损失率' },
      { key: 'currentPenaltyCoverage', label: '违约金覆盖率' },
    ],
    defaults: PENALTY_DEFAULTS,
    compute: ({ answer }) => {
      const contractAmount = Number(answer.contractAmountCents ?? PENALTY_DEFAULTS.contractAmountCents);
      const expectedBreachRate = Number(answer.expectedBreachRate ?? PENALTY_DEFAULTS.expectedBreachRate);
      const actualLossRatio = Number(answer.actualLossRatio ?? PENALTY_DEFAULTS.actualLossRatio);
      const penaltyCoverage = Number(answer.currentPenaltyCoverage ?? PENALTY_DEFAULTS.currentPenaltyCoverage);
      const gap = Math.max(0, actualLossRatio - penaltyCoverage);
      const impact = Math.round(contractAmount * expectedBreachRate * gap);
      if (!contractAmount) {
        return {
          impactCents: 0,
          narrative:
            '违约金不足的敞口(依《民法典》第585条可请求增加): 未填写合同金额, 未估算金额',
        };
      }
      return {
        impactCents: impact,
        narrative: `合同金额 ${yuan(contractAmount)} × 预期违约率 ${expectedBreachRate * 100}%${markAssumption(answer, 'expectedBreachRate')} × (实际损失率 ${actualLossRatio * 100}%${markAssumption(answer, 'actualLossRatio')} − 违约金覆盖率 ${penaltyCoverage * 100}%${markAssumption(answer, 'currentPenaltyCoverage')})`,
      };
    },
  },
  {
    key: 'unclear_jurisdiction',
    module: 'contract',
    description:
      '争议解决条款约定不明或与强制性规定冲突, 导致管辖权异议、移送审理或仲裁条款无效的额外成本',
    formula: 'impact = 预计年案件数 × (单案成本 + 单案额外损失) × 触发概率',
    inputs: [
      { key: 'expectedCasesPerYear', label: '预计年案件数', base: true },
      { key: 'costPerCaseCents', label: '单案成本' },
      { key: 'extraLossPerCaseCents', label: '单案额外损失' },
      { key: 'jurisdictionIssueRate', label: '触发概率' },
    ],
    defaults: JURISDICTION_DEFAULTS,
    compute: ({ answer }) => {
      // ⚠ 预期案件数默认 **0** —— 这条规则不以金额为基数, 若默认给 1,
      //   用户什么都不填也会凭空出 ¥1,200/项(7 个 HIGH 项 = ¥8,400)。
      const expectedCases = Number(answer.expectedCasesPerYear ?? JURISDICTION_DEFAULTS.expectedCasesPerYear);
      const costPerCase = Number(answer.costPerCaseCents ?? JURISDICTION_DEFAULTS.costPerCaseCents); // 2 万元/案(律师费+差旅)
      const extraLoss = Number(answer.extraLossPerCaseCents ?? JURISDICTION_DEFAULTS.extraLossPerCaseCents); // 1 万元/案
      const probability = Number(answer.jurisdictionIssueRate ?? JURISDICTION_DEFAULTS.jurisdictionIssueRate);
      const impact = Math.round(expectedCases * (costPerCase + extraLoss) * probability);
      if (!expectedCases) {
        return {
          impactCents: 0,
          narrative:
            '争议解决条款约定不明的额外成本(管辖权异议/移送审理/仲裁条款无效): 未填写预计年案件数, 未估算金额',
        };
      }
      return {
        impactCents: impact,
        narrative: `预计年案件数 ${expectedCases} 起${markAssumption(answer, 'expectedCasesPerYear')} × (单案成本 ${yuan(costPerCase)}${markAssumption(answer, 'costPerCaseCents')} + 单案额外损失 ${yuan(extraLoss)}${markAssumption(answer, 'extraLossPerCaseCents')}) × 触发概率 ${probability * 100}%${markAssumption(answer, 'jurisdictionIssueRate')}`,
      };
    },
  },
  {
    key: 'missing_performance_evidence',
    module: 'contract',
    description:
      '履行证据链缺失或证据未按期提交, 导致相应权利主张得不到支持的风险(依民诉法第67、68条)',
    formula:
      'impact = 权利金额 × 举证不能比例(举证不能导致该权利不被支持的比例, 不得以合同全额为基数)',
    inputs: [
      { key: 'contractAmountCents', label: '权利金额', base: true },
      { key: 'evidenceLossRate', label: '举证不能比例' },
    ],
    defaults: EVIDENCE_DEFAULTS,
    compute: ({ answer }) => {
      const claimAmount = Number(answer.contractAmountCents ?? EVIDENCE_DEFAULTS.contractAmountCents);
      const evidenceLossRate = Number(answer.evidenceLossRate ?? EVIDENCE_DEFAULTS.evidenceLossRate);
      const impact = Math.round(claimAmount * evidenceLossRate);
      if (!claimAmount) {
        return {
          impactCents: 0,
          narrative:
            '举证不能导致权利主张得不到支持(依《民事诉讼法》第67、68条): 未填写权利金额, 未估算金额',
        };
      }
      return {
        impactCents: impact,
        narrative: `权利金额 ${yuan(claimAmount)} × 举证不能导致该权利不被支持的比例 ${evidenceLossRate * 100}%${markAssumption(answer, 'evidenceLossRate')}`,
      };
    },
  },
  {
    key: 'statute_of_limitations',
    module: 'contract',
    description:
      '诉讼时效(3年)管理缺失, 义务人提出时效抗辩后权利可能无法实现的风险(法院不得主动适用, 民法典第193条)',
    formula:
      'impact = 应收账款余额 × 失效率(因未主张时效抗辩而实际无法收回的比例; 时效届满本身不直接产生损失; 法院不得主动适用诉讼时效)',
    inputs: [
      { key: 'receivableCents', label: '应收账款余额', base: true },
      { key: 'expectedLossRate', label: '失效率' },
    ],
    defaults: LIMITATION_DEFAULTS,
    compute: ({ answer }) => {
      const receivableCents = Number(answer.receivableCents ?? LIMITATION_DEFAULTS.receivableCents);
      const lossRate = Number(answer.expectedLossRate ?? LIMITATION_DEFAULTS.expectedLossRate);
      const impact = Math.round(receivableCents * lossRate);
      if (!receivableCents) {
        return {
          impactCents: 0,
          narrative:
            '诉讼时效(3年)届满后义务人提出抗辩, 权利可能无法实现(法院不得主动适用): 未填写应收账款余额, 未估算金额',
        };
      }
      return {
        impactCents: impact,
        narrative: `应收账款余额 ${yuan(receivableCents)} × 因未主张时效抗辩而实际无法收回的比例 ${lossRate * 100}%${markAssumption(answer, 'expectedLossRate')}`,
      };
    },
  },
  {
    key: 'enforcement_period',
    module: 'contract',
    description:
      '申请执行期间(2年, 民事诉讼法第250条)管理缺失, 判决确定的债权未及时申请执行而丧失强制执行机会的风险',
    formula:
      'impact = 申请执行标的 × 未能实现比例(因未在申请执行期间内申请执行而实际无法实现的比例; 申请执行期间为 2 年, 与 3 年诉讼时效是两个制度)',
    inputs: [
      { key: 'receivableCents', label: '申请执行标的', base: true },
      { key: 'expectedLossRate', label: '未能实现比例' },
    ],
    defaults: LIMITATION_DEFAULTS,
    compute: ({ answer }) => {
      const enforcementCents = Number(answer.receivableCents ?? LIMITATION_DEFAULTS.receivableCents);
      const lossRate = Number(answer.expectedLossRate ?? LIMITATION_DEFAULTS.expectedLossRate);
      const impact = Math.round(enforcementCents * lossRate);
      if (!enforcementCents) {
        return {
          impactCents: 0,
          narrative:
            '申请执行期间(2年, 《民事诉讼法》第250条)内未申请执行, 判决债权可能无法实现: 未填写申请执行标的, 未估算金额',
        };
      }
      return {
        impactCents: impact,
        narrative: `申请执行标的 ${yuan(enforcementCents)} × 因未在申请执行期间内申请执行而实际无法实现的比例 ${lossRate * 100}%${markAssumption(answer, 'expectedLossRate')}`,
      };
    },
  },
];

// =====================================================
// 税务合规模块的量化规则 (第 2 步 · 建表归一, 2026-12-02)
// =====================================================
//
// ⚠⚠⚠ 2026-12-02 之前的现状(实测, 不是推测):
//   税务模块 20 项在规则表里**一条规则都没有** ——
//     · 6 个 impactKey(vat_exemption_check / small_micro_check / cit_actual_rate /
//       stamp_duty_purchase_sale / stamp_duty_loan / stamp_duty_others)是**悬空引用**
//       (getRule 返回 null);
//     · 另外 14 项根本没挂 impactKey。
//   → 20/20 全部落进 computeImpact 的兜底公式(净利 × 0.5%/0.1%/0.02%),
//     报告里印的是「按风险等级粗估(未配置具体量化公式)」。
//   也就是说: **tax-engine.ts 里那三个真计算器从来没接进审核报告** ——
//   税务模块明明是最能算清的模块(税率、门槛都是法定数字), 印出来的却是兜底粗估。
//
// ⚠ 敞口口径(税务与劳动/合同的关键区别, 别照抄):
//   劳动/合同算的是「若这笔损失发生, 客户要赔多少」—— 敞口客观存在, 与是否被查无关。
//   税务算的是「**该交的税**」—— 客户合规经营时这笔钱**本来就要交**,
//   它是成本, 不是敞口。若直接把它印成「合规损失」, 等于告诉合规客户"你亏了这么多"。
//   所以税务的口径是:
//     · **只有审核人判定为「不合规」时才计敞口**(answer.compliant === false);
//     · 判定为合规、或未判定 → 金额恒为 0。
//   (AuditRunner 对未填写的项默认提交 compliant: true, 所以没做的税务审核不产生金额。)
//
// ⚠ 每类只估一次钱(与合同模块同一条纪律):
//   小微利「资格判定」与「实际税率」指向**同一笔税** → 资格判定挂定性规则(恒 0),
//   金额由「实际税率判定」单点承载, 绝不重复计。
//
// ⚠ 税率与门槛一律取 tax-engine.ts 导出的常量 —— 单一事实源,
//   两处各写一份数字, 迟早分叉(印花税运输合同 0.05% vs 0.03% 就是这么来的)。

const TAX_VAT_DEFAULTS = { monthly_sales_cents: 0 };
const TAX_CIT_DEFAULTS = { annual_taxable_income_cents: 0 };
const TAX_STAMP_DEFAULTS = { contract_amount_cents: 0 };

export const taxImpactRules: ImpactRule[] = [
  {
    key: 'tax_qualitative',
    module: 'tax',
    // ⚠ 2026-12-03(第二十四版): 原文案写「未配置量化公式」——
    //   客户看到的是「**没配公式**」。现在每一项都登记了具体量化公式
    //   (src/lib/data/quant-basis-tax.ts), 报告「计算依据」栏逐项印出。
    description: '税务合规风险识别项 —— 本项不折算金额, 具体量化公式见「计算依据」',
    formula: '不折算金额 —— 税务风险识别项, 金额以专项评估/实际发生额为准',
    qualitative: true,
    compute: () => ({
      impactCents: 0,
      narrative: '税务合规风险识别项 —— 本项不折算金额, 具体量化公式见「计算依据」',
    }),
  },
  {
    key: 'small_micro_check',
    module: 'tax',
    description: '小型微利企业资格判定(定性) —— 三项条件是否符合, 不折算金额',
    formula:
      '定性识别项 —— 不折算金额。资格判定与税率测算指向**同一笔税**, 由「实际税率判定」单点承载, 避免重复计同一笔税款',
    qualitative: true,
    compute: () => ({
      impactCents: 0,
      narrative:
        '小型微利企业资格判定项(定性, 不折算金额): 三项条件(年应纳税所得额≤300万 / 从业人数≤300 / 资产总额≤5000万)是否符合; 金额由「实际税率判定」承载, 避免重复计同一笔税',
    }),
  },
  {
    key: 'vat_exemption_check',
    module: 'tax',
    // 法定应纳税额: 不按风险等级折算(见 ImpactRule.statutoryAmount)
    statutoryAmount: true,
    description:
      '增值税起征点与减按征收率适用不合规造成的少缴税款(《增值税法》第23条; 3% 减按 1% 见财政部 税务总局公告2026年第10号)',
    formula:
      'impact = 月均销售额 × 减按后征收率 1%  [月均销售额: 按季申报的填「季度销售额 ÷ 3」; 纳税人类型: 一般纳税人按适用税率, 平台不测算; 3% 征收率减按 1%, 政策期 2026-01-01 至 2027-12-31; 未达 10 万元起征点免征、不计敞口; 仅在审核判定为不合规时计; 法定应纳税额, 不按风险等级折算]',
    inputs: [
      { key: 'monthly_sales_cents', label: '月均销售额', base: true },
      { key: 'taxpayer_type', label: '纳税人类型' },
    ],
    defaults: TAX_VAT_DEFAULTS,
    compute: ({ answer }) => {
      if (answer.compliant !== false) {
        return {
          impactCents: 0,
          narrative:
            '增值税起征点与减按征收率适用: 审核判定为合规/未判定, 不计敞口(合规经营该交的税是成本, 不是损失)',
        };
      }
      const monthly = Number(answer.monthly_sales_cents ?? TAX_VAT_DEFAULTS.monthly_sales_cents);
      if (!monthly) {
        return {
          impactCents: 0,
          narrative: '增值税起征点与减按征收率适用: 未填写月均销售额, 未估算金额',
        };
      }
      if (answer.taxpayer_type === 'general') {
        return {
          impactCents: 0,
          narrative:
            '一般纳税人按适用税率(13%/9%/6%)纳税, 平台不测算其少缴额; 请按实际适用税率自行核对',
        };
      }
      if (monthly < VAT_THRESHOLD_MONTHLY_CENTS) {
        return {
          impactCents: 0,
          narrative: `月均销售额 ${yuan(monthly)} 未达 10 万元起征点, 免征增值税, 无少缴税款`,
        };
      }
      const impact = Math.round(monthly * VAT_SMALL_SCALE_REDUCED_RATE);
      return {
        impactCents: impact,
        narrative: `月均销售额 ${yuan(monthly)} 已达 10 万元起征点, 3% 征收率减按 1%(政策期 2026-01-01 至 2027-12-31), 未按期申报的应纳增值税 ${yuan(impact)}(未计滞纳金与罚款)`,
      };
    },
  },
  {
    key: 'cit_actual_rate',
    module: 'tax',
    // 法定应纳税额: 不按风险等级折算(见 ImpactRule.statutoryAmount)
    statutoryAmount: true,
    description:
      '符合小型微利企业条件却未享受优惠造成的税负差额(法定税率 25% 与实际税负 5% 之差)',
    formula:
      'impact = 年应纳税所得额 × 20%  [年应纳税所得额 / 从业人数 / 资产总额 三项同时满足才测算(法定税率 25% 与小微利实际税负 5% 之差); 按填报数据不满足三项条件时不测算; **缺少从业人数或资产总额数据时无法判定**, 同样不测算; 仅在审核判定为不合规时计; 法定应纳税额, 不按风险等级折算]',
    inputs: [
      { key: 'annual_taxable_income_cents', label: '年应纳税所得额', base: true },
      { key: 'headcount', label: '从业人数' },
      { key: 'total_assets_cents', label: '资产总额' },
    ],
    defaults: TAX_CIT_DEFAULTS,
    compute: ({ answer }) => {
      if (answer.compliant !== false) {
        return {
          impactCents: 0,
          narrative:
            '小型微利企业实际税率: 审核判定为合规/未判定, 不计敞口(合规经营该交的税是成本, 不是损失)',
        };
      }
      const income = Number(
        answer.annual_taxable_income_cents ?? TAX_CIT_DEFAULTS.annual_taxable_income_cents,
      );
      if (!income) {
        return {
          impactCents: 0,
          narrative: '小型微利企业实际税率: 未填写年应纳税所得额, 未估算金额',
        };
      }
      const headcount = Number(answer.headcount);
      const assets = Number(answer.total_assets_cents);
      // ⚠ 2026-12-02(第十九版): **「没填」不等于「不满足」**。
      //   原实现里 `NaN <= 5000万` 是 false → 资产总额那一栏空着, 报告就印
      //   「按填报数据**不满足**小型微利企业三项条件」—— 客户会以为自己不符合小微利,
      //   实际只是那一栏没填(表单的 number 输入框被清空时存的是 0, 没碰过则是 undefined)。
      //   → 缺数据就说「**无法判定**」; 填了且确实超过阈值才说「不满足」。
      const missing: string[] = [];
      if (!Number.isFinite(headcount) || headcount <= 0) missing.push('从业人数');
      if (!Number.isFinite(assets) || assets <= 0) missing.push('资产总额');
      if (missing.length) {
        return {
          impactCents: 0,
          narrative: `小型微利企业实际税率: 缺少${missing.join('、')}数据, 无法判定是否满足三项条件, 不测算税负差额(需按实际适用税率与优惠资格自行核对; 行业限制请自行核对国家限制和禁止行业目录)`,
        };
      }
      const qualifies =
        income <= MICRO_LIMITS.annualTaxableIncomeCents &&
        headcount <= MICRO_LIMITS.headcount &&
        assets <= MICRO_LIMITS.totalAssetsCents;
      if (!qualifies) {
        return {
          impactCents: 0,
          narrative:
            '按填报数据不满足小型微利企业三项条件, 平台不测算税负差额(需按实际适用税率与优惠资格核对; 行业限制请自行核对国家限制和禁止行业目录)',
        };
      }
      const gap = CIT_STATUTORY_RATE - MICRO_ACTUAL_RATE;
      const impact = Math.round(income * gap);
      return {
        impactCents: impact,
        narrative: `年应纳税所得额 ${yuan(income)} × 税率差 ${gap * 100}%(法定 25% 与小微利实际 5% 之差); 行业限制需自行核对国家限制和禁止行业目录`,
      };
    },
  },
  {
    key: 'stamp_duty_purchase_sale',
    module: 'tax',
    // 法定应纳税额: 不按风险等级折算(见 ImpactRule.statutoryAmount)
    statutoryAmount: true,
    description: '购销合同未按规定贴花造成的漏缴印花税(《印花税法》第4条、第5条、第8条)',
    formula:
      'impact = 合同金额 × 万分之三(0.03%)  [据实计税; 合同列明增值税税额的按不含税金额计税(《印花税法》第5条); 仅在审核判定为不合规时计; 法定应纳税额, 不按风险等级折算]',
    inputs: [{ key: 'contract_amount_cents', label: '合同金额', base: true }],
    defaults: TAX_STAMP_DEFAULTS,
    compute: ({ answer }) => {
      if (answer.compliant !== false) {
        return {
          impactCents: 0,
          narrative: '购销合同印花税: 审核判定为合规/未判定, 不计敞口',
        };
      }
      const amount = Number(answer.contract_amount_cents ?? TAX_STAMP_DEFAULTS.contract_amount_cents);
      if (!amount) {
        return { impactCents: 0, narrative: '购销合同印花税: 未填写合同金额, 未估算金额' };
      }
      const r = calcStampDuty({ contract_type: 'purchase_sale', contract_amount_cents: amount });
      if ('error' in r) return { impactCents: 0, narrative: '购销合同印花税: 未知合同类型, 未估算金额' };
      return {
        impactCents: r.tax_cents,
        narrative: `合同金额 ${yuan(amount)} × 购销合同 ${r.rate_label}(${STAMP_DUTY_RATES.purchase_sale.rateLabel}) = 应贴花 ${yuan(r.tax_cents)}(据实计税; 合同列明增值税税额的按不含税金额计税)`,
      };
    },
  },
  {
    key: 'stamp_duty_loan',
    module: 'tax',
    // 法定应纳税额: 不按风险等级折算(见 ImpactRule.statutoryAmount)
    statutoryAmount: true,
    description: '借款合同未按规定贴花造成的漏缴印花税(《印花税法》第4条、第8条、第12条)',
    formula:
      'impact = 合同金额 × 万分之零点五(0.005%)  [据实计税; 银行业金融机构与其他单位或个人订立的借款合同适用(《印花税法》第12条); 仅在审核判定为不合规时计; 法定应纳税额, 不按风险等级折算]',
    inputs: [{ key: 'contract_amount_cents', label: '合同金额', base: true }],
    defaults: TAX_STAMP_DEFAULTS,
    compute: ({ answer }) => {
      if (answer.compliant !== false) {
        return { impactCents: 0, narrative: '借款合同印花税: 审核判定为合规/未判定, 不计敞口' };
      }
      const amount = Number(answer.contract_amount_cents ?? TAX_STAMP_DEFAULTS.contract_amount_cents);
      if (!amount) {
        return { impactCents: 0, narrative: '借款合同印花税: 未填写合同金额, 未估算金额' };
      }
      const r = calcStampDuty({ contract_type: 'loan', contract_amount_cents: amount });
      if ('error' in r) return { impactCents: 0, narrative: '借款合同印花税: 未知合同类型, 未估算金额' };
      return {
        impactCents: r.tax_cents,
        narrative: `合同金额 ${yuan(amount)} × 借款合同 ${r.rate_label}(${STAMP_DUTY_RATES.loan.rateLabel}) = 应贴花 ${yuan(r.tax_cents)}(据实计税)`,
      };
    },
  },
  {
    key: 'stamp_duty_others',
    module: 'tax',
    // 法定应纳税额: 不按风险等级折算(见 ImpactRule.statutoryAmount)
    statutoryAmount: true,
    description:
      '财产租赁 / 财产保险 / 运输合同未按规定贴花造成的漏缴印花税(《印花税法》第4条、第8条、第12条)',
    formula:
      'impact = 合同金额 × 适用税率(财产租赁 1‰ / 财产保险 1‰ / 运输 0.3%)  [合同类型: 财产租赁合同 / 财产保险合同 / 运输合同; 据实计税; 运输合同自 2022-07-01 起为万分之三, 万分之五是已废止条例的旧口径; 仅在审核判定为不合规时计; 法定应纳税额, 不按风险等级折算]',
    inputs: [
      { key: 'contract_amount_cents', label: '合同金额', base: true },
      { key: 'contract_type', label: '合同类型' },
    ],
    defaults: TAX_STAMP_DEFAULTS,
    compute: ({ answer }) => {
      if (answer.compliant !== false) {
        return {
          impactCents: 0,
          narrative: '财产租赁/保险/运输合同印花税: 审核判定为合规/未判定, 不计敞口',
        };
      }
      const amount = Number(answer.contract_amount_cents ?? TAX_STAMP_DEFAULTS.contract_amount_cents);
      if (!amount) {
        return { impactCents: 0, narrative: '财产租赁/保险/运输合同印花税: 未填写合同金额, 未估算金额' };
      }
      const type = String(answer.contract_type ?? '');
      const meta = STAMP_DUTY_RATES[type];
      if (!meta || type === 'purchase_sale' || type === 'loan') {
        return {
          impactCents: 0,
          narrative: '财产租赁/保险/运输合同印花税: 未选择合同类型(财产租赁/财产保险/运输), 未估算金额',
        };
      }
      const r = calcStampDuty({
        contract_type: type as 'property_lease' | 'property_insurance' | 'cargo_transport',
        contract_amount_cents: amount,
      });
      if ('error' in r) return { impactCents: 0, narrative: '财产租赁/保险/运输合同印花税: 未知合同类型, 未估算金额' };
      return {
        impactCents: r.tax_cents,
        narrative: `合同金额 ${yuan(amount)} × ${meta.label} ${r.rate_label}(${meta.rateLabel}) = 应贴花 ${yuan(r.tax_cents)}(据实计税)`,
      };
    },
  },
];

// =====================================================
// 注册中心 - 后期加新模块(税法/数据合规)只需 push 到这里
// =====================================================
export const impactRegistry: Record<string, ImpactRule> = [
  ...labourImpactRules,
  ...contractImpactRules,
  ...taxImpactRules,
].reduce((acc, r) => {
  acc[r.key] = r;
  return acc;
}, {} as Record<string, ImpactRule>);

export function getRule(impactKey: string | null | undefined): ImpactRule | null {
  if (!impactKey) return null;
  return impactRegistry[impactKey] ?? null;
}

// =====================================================
// 单点计算
// =====================================================
export function computeImpact(
  impactKey: string | null,
  riskLevel: 'HIGH' | 'MID' | 'LOW',
  assumption: IndustryAssumption,
  answer: AnswerInput,
): ImpactResult {
  const rule = getRule(impactKey);
  if (!rule) {
    // ⚠⚠⚠ 2026-12-03(第二十一版) **删除兜底公式**。
    //   原来这里是 fallbackByRisk(riskLevel, a) = 净利 × 0.5% / 0.1% / 0.02%,
    //   报告里印「按风险等级粗估(未配置具体量化公式)」。
    //   那不是「粗估」, 是**凭空造钱**: 客户什么都没填, 平台替他假设一个净利比例,
    //   然后把这个数字当成「合规损失」印进报告。线上实测有 149 项落在这条路径上
    //   (合同 84 + 劳动 65)。
    //   → 找不到规则 = 金额 0, 并如实说明「未挂载量化规则, 不计入金额估算」。
    //   → 与定性规则的口径一致: 风险照识别, 钱一分都不编。
    //   ⚠ 文案里「未挂载量化规则」是**唯一标记**: 定性规则说的是
    //     「未配置量化公式」—— 两者差一个词, 但意义完全不同:
    //       「未挂载量化规则」= 这项**漏了**规则(要修);
    //       「未配置量化公式」= 这项**本来就是**识别项(不用修)。
    //     守卫按这个标记判红, 所以这个字串不能被任何其他文案占用。
    return {
      impactCents: 0,
      narrative: '未挂载量化规则, 不计入金额估算(需专项评估或以实际发生额为准)',
      revenueImpactPct: 0,
      profitImpactPct: 0,
    };
  }
  const { impactCents, narrative } = rule.compute({ assumption, answer, riskLevel });
  // ⚠ 2026-11-27 定性识别项: 金额恒为 0, 也不套用风险等级系数。
  //   0 × 系数 还是 0, 但 narrative 里会多出「风险系数 1 (HIGH)」这种
  //   对定性项毫无意义的描述 —— 出现在报告里会让人以为这笔算过。
  if (rule.qualitative) {
    return {
      impactCents: 0,
      narrative,
      revenueImpactPct: 0,
      profitImpactPct: 0,
      exposureGroup: rule.exposureGroup,
    };
  }
  // 风险等级系数: HIGH 全额, MID 折半, LOW 四分之一
  // ⚠ 2026-12-02(第十九版): **法定金额(税务)不套这个系数**。
  //   风险等级系数是劳动/合同的「敞口 × 发生概率」折算; 税务算的是法定应纳税额 ——
  //   印花税 ¥30 的合同要么贴 ¥30 要么不贴, 不存在「按 MID 打五折 = 贴 ¥15」。
  //   套上系数会让**报告金额与同一行的文案自相矛盾**(文案写「应贴花 ¥30」, 金额印 ¥15)。
  if (rule.statutoryAmount) {
    return {
      impactCents,
      narrative,
      revenueImpactPct: safeDiv(impactCents, assumption.revenueCents),
      profitImpactPct: safeDiv(impactCents, assumption.estimatedNetProfitCents),
      exposureGroup: rule.exposureGroup,
    };
  }
  const factor = riskLevel === 'HIGH' ? 1 : riskLevel === 'MID' ? 0.5 : 0.25;
  const adjusted = Math.round(impactCents * factor);
  // ⚠ 2026-12-01(第十八版): 原措辞是「风险系数 1 (HIGH)」——
  //   那个 1 是**平台自己的折算系数**, 印在客户报告里极易被读成「损失系数 1(=全额损失)」。
  //   → 改成明示「这是平台按风险等级取的折算系数」。
  const factorText = factor === 1 ? '全额' : factor === 0.5 ? '半额' : '四分之一';
  return {
    impactCents: adjusted,
    narrative: `${narrative}; 风险等级 ${riskLevel}(按方法论取${factorText}系数)`,
    revenueImpactPct: safeDiv(adjusted, assumption.revenueCents),
    profitImpactPct: safeDiv(adjusted, assumption.estimatedNetProfitCents),
    exposureGroup: rule.exposureGroup,
  };
}

function safeDiv(a: number, b: number): number {
  if (!b) return 0;
  return a / b;
}

// =====================================================
// 汇总: AuditRun 一次跑完所有审核点
// =====================================================
export type SummaryInput = {
  assumption: IndustryAssumption;
  items: Array<{
    impactKey: string | null;
    riskLevel: 'HIGH' | 'MID' | 'LOW';
    answer: AnswerInput;
    /**
     * ⚠ 2026-12-03(第二十四版) 逐项「计算依据」登记项算出的敞口(分)。
     *   登记表(src/lib/data/quant-basis-*.ts)给定性项配了**具体公式**,
     *   其中「企业自报敞口」类会算出金额 —— 这笔金额必须并进总额,
     *   否则报告里「这一项 ¥X」和「合计 ¥Y」对不上。
     */
    quantAmountCents?: number;
    /**
     * 登记项的口径说明 —— 替代定性规则默认的 narrative。
     * ⚠ 必须并进 breakdown.result.narrative(而不是另开一个字段):
     *   付费墙的脱敏(redactSummaryJson)只清 result.impactCents / result.narrative,
     *   另开字段 = 金额从后门漏出去。
     */
    quantNarrative?: string;
  }>;
};

export function summarizeRun(input: SummaryInput) {
  let high = 0;
  let mid = 0;
  let low = 0;
  const rows: Array<{ impactKey: string | null; riskLevel: string; result: ImpactResult }> = [];
  for (const it of input.items) {
    const result = computeImpact(it.impactKey, it.riskLevel, input.assumption, it.answer);
    // ⚠ 2026-12-03(第二十四版): 把登记项算出的敞口并进来。
    //   登记项挂的是**定性规则**(金额恒 0), 所以这里是「加上」而不是「覆盖」。
    if (it.quantAmountCents) {
      result.impactCents += it.quantAmountCents;
      result.revenueImpactPct = safeDiv(result.impactCents, input.assumption.revenueCents);
      result.profitImpactPct = safeDiv(result.impactCents, input.assumption.estimatedNetProfitCents);
    }
    if (it.quantNarrative) {
      result.narrative = it.quantNarrative;
    }
    if (it.riskLevel === 'HIGH') high++;
    else if (it.riskLevel === 'MID') mid++;
    else low++;
    rows.push({ impactKey: it.impactKey, riskLevel: it.riskLevel, result });
  }

  // ⚠⚠ 2026-12-04(第二十五版) **同组取最高档**, 不累加。
  //   劳动第9章的 N 与 2N 两项(或多项 N 项)指向同一笔敞口:
  //   2N 取代 N(《劳动合同法》第87条), 相加等于把同一批人算成 3N。
  //   被取代的那几项金额归零, 并在文案里注明「本项不重复计入总额」——
  //   否则报告里「这一项 ¥X」与「合计 ¥Y」对不上。
  const resolved = reconcileExposureGroups(rows.map((r) => r.result));
  let total = 0;
  const breakdown = rows.map((r, i) => {
    const res = resolved[i];
    if (res.superseded) {
      r.result.impactCents = res.countedCents;
      if (res.note) r.result.narrative = `${r.result.narrative}${res.note}`;
      r.result.revenueImpactPct = safeDiv(r.result.impactCents, input.assumption.revenueCents);
      r.result.profitImpactPct = safeDiv(r.result.impactCents, input.assumption.estimatedNetProfitCents);
    }
    total += r.result.impactCents;
    return { impactKey: r.impactKey, riskLevel: r.riskLevel, result: r.result };
  });

  return {
    totalImpactCents: total,
    highRiskCount: high,
    midRiskCount: mid,
    lowRiskCount: low,
    revenueImpactPct: safeDiv(total, input.assumption.revenueCents),
    profitImpactPct: safeDiv(total, input.assumption.estimatedNetProfitCents),
    breakdown,
  };
}
