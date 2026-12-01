// =====================================================
// 税务计算引擎 (tax-engine.ts)
// 三个核心计算器:
//   1. 增值税免征判定 (小规模纳税人起征点 + 3% 减按 1%)
//   2. 小型微利企业实际税率 (统一 5%)
//   3. 印花税计算 (5 类合同)
//
// 政策依据 (2026-12-01 逐条核实官方来源后更新):
//   · 《增值税法》第二十三条(起征点)、第十一条(简易计税征收率 3%)
//     +《财政部 税务总局公告2026年第10号》第一条(起征点标准)、
//      第三条第(三)项第6点(3% 减按 1%)
//   · 《企业所得税法》第二十八条 +《财政部 税务总局公告2023年第12号》第三条
//   · 《印花税法》第四条 + 所附《印花税税目税率表》
//
// ⚠⚠ 2026-12-01 修正了 4 处**计算口径**错误(不只是文案)——
//   每一处都会让客户看到**错的税额**:
//   ① 小微利按「≤100万 5% / 100-300万 10%」分段 —— 那是 2021-2022 年的旧口径,
//      现行是**统一 5%**(减按25%计算应纳税所得额 × 按20%的税率)。
//      原口径把 100~300 万那档的税额**算高一倍**。
//   ② 小规模超过起征点后按 3% 全额算 —— 现行是 **3% 减按 1%**
//      (2026-01-01 至 2027-12-31), 原口径把税额**算高 3 倍**。
//   ③ 起征点判定用 `<=` —— 《增值税法》第二十三条是"销售额**未达到**起征点的免征",
//      正好等于 10 万属于"达到", 要计税。原口径在边界上少算了一次税。
//   ④ 印花税运输合同按 0.05% —— 2022-07-01 起已降为 **0.03%**;
//      且"应纳税额不足 1 角免征"已被印花税法取消(据实计税)。
// =====================================================

/**
 * 小规模纳税人增值税起征点: 按月 10 万元
 * ⚠⚠ 2026-12-01 修正: 原来写的是 `1_000_000` 分 = **1 万元** —— 门槛小了 **10 倍**。
 *   1 元 = 100 分 → 10 万元 = 100,000 元 = **10,000,000 分**。
 *   原口径下月销 2 万~10 万的中小企业被按 10 万元门槛算税, **本该免征的税照征了**。
 */
const VAT_THRESHOLD_MONTHLY_CENTS = 10_000_000; // 10,000,000 分 = 10 万元
/** 小规模纳税人增值税起征点: 按季 30 万元 (原来写的是 3_000_000 分 = 3 万元, 同样小 10 倍) */
const VAT_THRESHOLD_QUARTERLY_CENTS = 30_000_000; // 30,000,000 分 = 30 万元
/**
 * 3% 征收率减按 1% 征收。
 * 依据《财政部 税务总局公告2026年第10号》第三条第(三)项第6点, 政策期
 * 2026-01-01 至 2027-12-31。
 * ⚠ 例外: 销售、出租不动产或者转让土地使用权不适用减按 1%, 需按 5%/9% 另行计算。
 */
const VAT_SMALL_SCALE_REDUCED_RATE = 0.01;

/** 1. 增值税免征判定 (小规模纳税人) */
export function calcVatExemption(input: {
  monthly_sales_cents?: number;
  quarterly_sales_cents?: number;
  taxpayer_type: 'small_scale' | 'general';
}) {
  const { monthly_sales_cents, quarterly_sales_cents, taxpayer_type } = input;

  if (taxpayer_type === 'general') {
    return {
      taxpayer_type: '一般纳税人',
      exempt: false,
      reason: '一般纳税人无起征点优惠, 按适用税率 13%/9%/6% 征税',
      payable_cents: 0,
    };
  }

  // ⚠ 2026-12-01: 判定必须是「**未达到**起征点」才免征 —— 正好等于起征点是"达到",
  //   要全额计算缴纳(《增值税法》第二十三条)。
  if (typeof monthly_sales_cents === 'number') {
    const monthly = monthly_sales_cents;
    const exempt = monthly < VAT_THRESHOLD_MONTHLY_CENTS;
    return {
      taxpayer_type: '小规模纳税人',
      period: '按月',
      monthly_sales_cents: monthly,
      threshold_cents: VAT_THRESHOLD_MONTHLY_CENTS,
      exempt,
      applied_rate: exempt ? 0 : VAT_SMALL_SCALE_REDUCED_RATE,
      reason: exempt
        ? `月销售额 ${(monthly / 100).toLocaleString()} 元,未达到 10 万元起征点,免征增值税`
        : `月销售额 ${(monthly / 100).toLocaleString()} 元,达到 10 万元起征点,应纳税额按 3% 征收率减按 1% 计算(政策期 2026-01-01 至 2027-12-31)。⚠ 销售、出租不动产或转让土地使用权不适用减按 1%, 需按 5%/9% 另行计算。`,
      payable_cents: exempt ? 0 : Math.round(monthly * VAT_SMALL_SCALE_REDUCED_RATE),
    };
  }

  if (typeof quarterly_sales_cents === 'number') {
    const q = quarterly_sales_cents;
    const exempt = q < VAT_THRESHOLD_QUARTERLY_CENTS;
    return {
      taxpayer_type: '小规模纳税人',
      period: '按季',
      quarterly_sales_cents: q,
      threshold_cents: VAT_THRESHOLD_QUARTERLY_CENTS,
      exempt,
      applied_rate: exempt ? 0 : VAT_SMALL_SCALE_REDUCED_RATE,
      reason: exempt
        ? `季度销售额 ${(q / 100).toLocaleString()} 元,未达到 30 万元起征点,免征增值税`
        : `季度销售额 ${(q / 100).toLocaleString()} 元,达到 30 万元起征点,应纳税额按 3% 征收率减按 1% 计算(政策期 2026-01-01 至 2027-12-31)。⚠ 销售、出租不动产或转让土地使用权不适用减按 1%, 需按 5%/9% 另行计算。`,
      payable_cents: exempt ? 0 : Math.round(q * VAT_SMALL_SCALE_REDUCED_RATE),
    };
  }

  return {
    taxpayer_type: '小规模纳税人',
    exempt: false,
    reason: '请填写月销售额或季度销售额',
    payable_cents: 0,
  };
}

/**
 * 2. 小型微利企业实际税率判定
 *
 * 依据《财政部 税务总局公告2023年第12号》第三条:
 *   「对小型微利企业减按25%计算应纳税所得额, 按20%的税率缴纳企业所得税政策,
 *     延续执行至2027年12月31日。」
 * → 实际税负 25% × 20% = **统一 5%**, **没有** 5%/10% 分段。
 *
 * ⚠⚠ 2026-12-01 修正: 原来这里按「≤100万 5% / 100-300万 10%」分段算 ——
 *   那是 2021-2022 年的旧口径, 会把 100~300 万那档的税额**算高一倍**。
 *   例: 年应税所得 200 万 → 旧口径算 15 万, 实际应为 10 万。
 */
export function calcSmallMicroTax(input: {
  annual_taxable_income_cents: number;
  headcount: number;
  total_assets_cents: number;
  industry?: string; // 限制/禁止行业暂不判定
}) {
  const { annual_taxable_income_cents, headcount, total_assets_cents, industry = '' } = input;

  const INCOME_LIMIT = 300_000_000; // 300 万 = 30,000,000 分 (annual_taxable_income cents)
  const HEADCOUNT_LIMIT = 300;
  // ⚠⚠ 2026-12-01 修正: 原来写的是 `500_000_000_00` = 50,000,000,000 分 = **5 亿元**,
  //   是 5000 万元门槛的 **10 倍** —— 资产 5000 万 ~ 5 亿的企业会被错判成"符合小微利",
  //   直接影响优惠资格判定与税额测算。
  //   正确: 5000 万 = 50,000,000 元 = 5,000,000,000 分。
  const ASSETS_LIMIT = 5_000_000_000;
  /** 小微利实际税负: 减按25%计算应纳税所得额 × 按20%的税率 = 5% */
  const MICRO_ACTUAL_RATE = 0.05;

  const isRestricted = ['金融业', '房地产', '建筑业', '娱乐业'].some((k) => industry.includes(k));
  if (isRestricted) {
    return {
      eligible: false,
      reason: `行业「${industry}」属于限制类行业, 不能享受小微利优惠, 按 25% 法定税率`,
      total_tax_cents: Math.round(annual_taxable_income_cents * 0.25),
      effective_rate: 0.25,
    };
  }

  const incomeOk = annual_taxable_income_cents <= INCOME_LIMIT;
  const headcountOk = headcount <= HEADCOUNT_LIMIT;
  const assetsOk = total_assets_cents <= ASSETS_LIMIT;
  const eligible = incomeOk && headcountOk && assetsOk;

  if (!eligible) {
    const reasons: string[] = [];
    if (!incomeOk) reasons.push(`年应税所得 ${(annual_taxable_income_cents / 100).toLocaleString()} 元 > 300 万`);
    if (!headcountOk) reasons.push(`从业人数 ${headcount} > 300`);
    if (!assetsOk) reasons.push(`资产总额 ${(total_assets_cents / 100).toLocaleString()} 元 > 5000 万`);
    return {
      eligible: false,
      reason: `不符合小微利条件 (${reasons.join('; ')}), 按 25% 法定税率`,
      total_tax_cents: Math.round(annual_taxable_income_cents * 0.25),
      effective_rate: 0.25,
    };
  }

  // 符合小微利: **统一 5%**(减按25%计算应纳税所得额 × 按20%的税率)
  const incomeYuan = annual_taxable_income_cents / 100;
  const taxYuan = incomeYuan * MICRO_ACTUAL_RATE;
  const taxCents = Math.round(taxYuan * 100);
  const effectiveRate = incomeYuan > 0 ? taxCents / annual_taxable_income_cents : 0;
  const normalTaxCents = Math.round(annual_taxable_income_cents * 0.25);
  const savedCents = normalTaxCents - taxCents;

  return {
    eligible: true,
    reason: `符合小微利条件 (应税所得 ${(annual_taxable_income_cents / 100).toLocaleString()} 元 ≤ 300 万, 人数 ${headcount} ≤ 300, 资产 ${(total_assets_cents / 100).toLocaleString()} 元 ≤ 5000 万)`,
    incomeYuan,
    taxYuan,
    total_tax_cents: taxCents,
    effective_rate: effectiveRate,
    normal_tax_cents: normalTaxCents,
    saved_cents: savedCents,
    saved_yuan: savedCents / 100,
    formula: '应纳税所得额 × 25% × 20% = 实际税负 5%(统一一档, 无分段)',
  };
}

/**
 * 3. 印花税计算 (5 类合同, 印花税法)
 *
 * 税率依据《印花税法》所附《印花税税目税率表》:
 *   买卖合同 万分之三 / 借款合同 万分之零点五 / 租赁合同 千分之一
 *   财产保险合同 千分之一 / 运输合同 万分之三
 *
 * ⚠⚠ 2026-12-01 修正两处:
 *   ① 运输合同原按 0.05%(万分之五) —— 2022-07-01 印花税法施行时已降为**万分之三**,
 *      0.05% 是旧《印花税暂行条例》的口径, 原口径把税额**算高 67%**。
 *   ② 原按"应纳税额不足 1 角免征"直接归零 —— 印花税法**已取消**该尾数规定
 *      (《印花税暂行条例》第三条), 改为**据实计税纳税**。
 */
export function calcStampDuty(input: {
  contract_type: 'purchase_sale' | 'loan' | 'property_lease' | 'property_insurance' | 'cargo_transport';
  contract_amount_cents: number;
}) {
  const rates: Record<string, { rate: number; label: string }> = {
    purchase_sale: { rate: 0.0003, label: '购销合同' },
    loan: { rate: 0.00005, label: '借款合同' },
    property_lease: { rate: 0.001, label: '财产租赁合同' },
    property_insurance: { rate: 0.001, label: '财产保险合同' },
    cargo_transport: { rate: 0.0003, label: '运输合同' },
  };

  const { contract_type, contract_amount_cents } = input;
  const meta = rates[contract_type];
  if (!meta) {
    return { error: '未知合同类型' };
  }

  const taxYuan = (contract_amount_cents / 100) * meta.rate;
  const taxCents = Math.round(taxYuan * 100);

  // ⚠ 两层口径必须分清(这是 2026-12-01 抓到的第三个印花税口径错误):
  //   ① **计算值**: 印花税法第八条 —— 应纳税额按计税依据乘以适用税率计算(**据实计税**)。
  //      《印花税暂行条例》第三条"应纳税额不足 1 角免纳"的尾数规定**已被印花税法取消**。
  //   ② **实际缴纳**: 国家税务总局公告2012年第25号 —— 主管税务机关开具的缴税凭证上,
  //      应纳税额为 **1 元以下**的, 应纳税额为零(这是**征管口径**, 不是减免)。
  //   原实现把"不足 1 角免征"当依据(引的是已废止的条例), 阈值也用错了(1 角 vs 1 元)。
  const computedCents = taxCents;
  const payableCents = computedCents < 100 ? 0 : computedCents; // 1 元 = 100 分
  const exemptNote: string | null =
    payableCents === 0 && computedCents > 0
      ? '应纳税额 1 元以下, 主管税务机关开具的缴税凭证上为零(国家税务总局公告2012年第25号)'
      : null;

  return {
    contract_type: meta.label,
    contract_amount_yuan: contract_amount_cents / 100,
    rate: meta.rate,
    rate_label: (meta.rate * 100).toFixed(3) + '%',
    tax_yuan: taxYuan,
    tax_cents: computedCents,
    payable_yuan: payableCents / 100,
    payable_cents: payableCents,
    exempt: exemptNote,
    legal_basis: '《印花税法》第四条及所附《印花税税目税率表》(2022 年 7 月 1 日施行)',
    note: '印花税法已取消"应纳税额不足 1 角免纳"的尾数规定, 据实计税; 应纳税额 1 元以下时, 按国家税务总局公告2012年第25号, 缴税凭证上为零。',
  };
}

/** 4. 综合: 完整税务计算器 (三合一) */
export function calcTaxSummary(input: {
  monthly_sales_cents?: number;
  quarterly_sales_cents?: number;
  taxpayer_type: 'small_scale' | 'general';
  annual_taxable_income_cents?: number;
  headcount?: number;
  total_assets_cents?: number;
  industry?: string;
}) {
  const result: {
    vat: ReturnType<typeof calcVatExemption> | null;
    cit: ReturnType<typeof calcSmallMicroTax> | null;
    total_saved_cents: number;
  } = {
    vat: null,
    cit: null,
    total_saved_cents: 0,
  };

  if (input.monthly_sales_cents || input.quarterly_sales_cents) {
    result.vat = calcVatExemption({
      monthly_sales_cents: input.monthly_sales_cents,
      quarterly_sales_cents: input.quarterly_sales_cents,
      taxpayer_type: input.taxpayer_type,
    });
  }

  if (
    typeof input.annual_taxable_income_cents === 'number' &&
    typeof input.headcount === 'number' &&
    typeof input.total_assets_cents === 'number'
  ) {
    result.cit = calcSmallMicroTax({
      annual_taxable_income_cents: input.annual_taxable_income_cents,
      headcount: input.headcount,
      total_assets_cents: input.total_assets_cents,
      industry: input.industry,
    });
    if (result.cit.eligible && result.cit.saved_cents) {
      result.total_saved_cents += result.cit.saved_cents;
    }
  }

  return result;
}
