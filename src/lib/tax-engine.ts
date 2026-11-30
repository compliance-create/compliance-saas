// =====================================================
// 税务计算引擎 (tax-engine.ts)
// 三个核心计算器:
//   1. 增值税免征判定 (小规模月销 10 万免征)
//   2. 小型微利企业实际税率 (5% / 10% / 25% 分段)
//   3. 印花税计算 (5 类合同)
// 政策依据: 财政部 税务总局公告 2023 年第 19 号 / 财税 [2023] 12 号 / 印花税法
// =====================================================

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
      reason: '一般纳税人无月销 10 万免征优惠,按适用税率 13%/9%/6% 征税',
      payable_cents: 0,
    };
  }

  // 小规模: 月销 10 万 / 季销 30 万免征
  if (typeof monthly_sales_cents === 'number') {
    const monthly = monthly_sales_cents;
    const exempt = monthly <= 1_000_000; // 10 万元 = 1,000,000 分
    return {
      taxpayer_type: '小规模纳税人',
      period: '按月',
      monthly_sales_cents: monthly,
      threshold_cents: 1_000_000,
      exempt,
      reason: exempt
        ? `月销售额 ${(monthly / 100).toLocaleString()} 元,未超过 10 万元,免征增值税`
        : `月销售额 ${(monthly / 100).toLocaleString()} 元,超过 10 万元,全额按 3% 征收率征收`,
      payable_cents: exempt ? 0 : Math.round(monthly * 0.03),
    };
  }

  if (typeof quarterly_sales_cents === 'number') {
    const q = quarterly_sales_cents;
    const exempt = q <= 3_000_000; // 30 万元
    return {
      taxpayer_type: '小规模纳税人',
      period: '按季',
      quarterly_sales_cents: q,
      threshold_cents: 3_000_000,
      exempt,
      reason: exempt
        ? `季度销售额 ${(q / 100).toLocaleString()} 元,未超过 30 万元,免征增值税`
        : `季度销售额 ${(q / 100).toLocaleString()} 元,超过 30 万元,全额按 3% 征收率征收`,
      payable_cents: exempt ? 0 : Math.round(q * 0.03),
    };
  }

  return {
    taxpayer_type: '小规模纳税人',
    exempt: false,
    reason: '请填写月销售额或季度销售额',
    payable_cents: 0,
  };
}

/** 2. 小型微利企业实际税率判定 (财税 [2023] 12 号) */
export function calcSmallMicroTax(input: {
  annual_taxable_income_cents: number;
  headcount: number;
  total_assets_cents: number;
  industry?: string; // 限制/禁止行业暂不判定
}) {
  const { annual_taxable_income_cents, headcount, total_assets_cents, industry = '' } = input;

  const INCOME_LIMIT = 300_000_000; // 300 万 = 30,000,000 分 (annual_taxable_income cents)
  const HEADCOUNT_LIMIT = 300;
  const ASSETS_LIMIT = 500_000_000_00; // 5000 万 = 5,000,000,000 分 (用 cents, 即 5000_0000_0000 分)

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

  // 符合小微利: 分段计算
  // 100 万以内: 5% 实际税负 (税基 × 5%)
  // 100-300 万: 10% 实际税负 (税基 × 10%)
  // 简化: 假设 1 分 = 1 分, 用分计算
  const incomeYuan = annual_taxable_income_cents / 100;
  let taxYuan = 0;
  if (incomeYuan <= 1_000_000) {
    taxYuan = incomeYuan * 0.05;
  } else {
    taxYuan = 1_000_000 * 0.05 + (incomeYuan - 1_000_000) * 0.1;
  }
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
    formula: incomeYuan <= 1_000_000 ? '税基 × 5%' : '100 万 × 5% + (税基 - 100 万) × 10%',
  };
}

/** 3. 印花税计算 (5 类合同, 印花税法) */
export function calcStampDuty(input: {
  contract_type: 'purchase_sale' | 'loan' | 'property_lease' | 'property_insurance' | 'cargo_transport';
  contract_amount_cents: number;
}) {
  const rates: Record<string, { rate: number; label: string }> = {
    purchase_sale: { rate: 0.0003, label: '购销合同' },
    loan: { rate: 0.00005, label: '借款合同' },
    property_lease: { rate: 0.001, label: '财产租赁合同' },
    property_insurance: { rate: 0.001, label: '财产保险合同' },
    cargo_transport: { rate: 0.0005, label: '货物运输合同' },
  };

  const { contract_type, contract_amount_cents } = input;
  const meta = rates[contract_type];
  if (!meta) {
    return { error: '未知合同类型' };
  }

  const taxYuan = (contract_amount_cents / 100) * meta.rate;
  const taxCents = Math.round(taxYuan * 100);

  // 印花税法: 应纳税额不足 1 角的免征
  const exempt = taxCents < 10; // 1 角 = 10 分

  return {
    contract_type: meta.label,
    contract_amount_yuan: contract_amount_cents / 100,
    rate: meta.rate,
    rate_label: (meta.rate * 100).toFixed(3) + '%',
    payable_yuan: exempt ? 0 : taxYuan,
    payable_cents: exempt ? 0 : taxCents,
    exempt: exempt ? '应纳税额不足 1 角, 免征' : null,
    legal_basis: '《印花税法》(2022 年 7 月 1 日施行)',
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
