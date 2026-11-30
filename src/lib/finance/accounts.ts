// =====================================================
// 财务模型 · 科目字典 (2026-11-14)
// =====================================================
// 这是「客户只需要录入原始经营数据」的底层字典: 表单、Excel 导入识别、
// 计算引擎三处共用同一份定义, 保证口径永远一致。
//
// 设计依据: 《中国移动财务模型逻辑架构与跨行业建模方法论》(2026-11-12)
//   - L1 数据层: 原始三表 → 本字典的「录入科目」
//   - L2 假设层: 比率中枢 → 由引擎从历史数据自动倒推(P3), 不要求客户填
//   - L3 驱动层: 收入量价拆解(P1) → 可选, 没有就按增长率外推
//   - L4 科目层: 滚存块 → 引擎内部生成, 客户不接触
//
// 符号约定(与源模型不同, 属有意规范化, 见方法论 6.3 第 11 步):
//   客户按中国利润表原样录入 —— 收入/收益类为正, 成本费用类为正(表示金额大小),
//   引擎算营业利润时按「收入 − 成本费用」逐项减, 与财报阅读习惯一致。
//   例外是**财务费用**: 保留原符号。负数 = 利息收入大于利息支出(净利息收入),
//   照原样减才是对的(中国移动历年财务费用就是负数)。
//   源模型里「历史正数、预测负数」两套并存, 是它自己被诊断出的问题之一;
//   导入层会把除财务费用外的负数费用统一折算成金额正数。
// =====================================================

export type FinanceGroup = 'income' | 'working' | 'longterm' | 'capital' | 'cashflow';
export type FinanceSection = 'income' | 'asset' | 'liability' | 'equity';

export interface FinanceAccount {
  /** 稳定标识, 存库用 */
  key: string;
  /** 中文名, 展示用 */
  label: string;
  group: FinanceGroup;
  section: FinanceSection;
  /**
   * 录入口径:
   *  'flow'  损益/现金流科目(每年发生额)
   *  'stock' 资产负债表科目(期末时点余额)
   */
  kind: 'flow' | 'stock';
  /** 输入提示 */
  hint?: string;
  /** 是否属于「全表模式」的关键科目(缺它就只能做简表分析) */
  core?: boolean;
  /**
   * 派生科目: 一般由引擎从其它科目推算, 但允许客户直接填入(报表里本来就有这一行)。
   * 例: 利润总额 / 净利润 —— 客户填了就用客户的(报表里可能还有本字典没覆盖的科目,
   * 比如投资收益、减值损失, 重算会把这些算丢); 不填就由引擎推。
   */
  derived?: boolean;
  /**
   * Excel 表头识别关键词。
   * 匹配规则: 归一化后**最长命中优先**(见 matchAccountByHeader),
   * 所以字典要尽量列全, 例如「递延所得税资产」要先于「所得税」命中。
   */
  aliases: string[];
}

/** 分组展示信息 */
export const FINANCE_GROUP_META: Record<FinanceGroup, { label: string; desc: string }> = {
  income: { label: '利润表数据', desc: '每年发生的收入与成本费用' },
  working: { label: '营运资金', desc: '期末时点余额: 应收 / 存货 / 应付等' },
  longterm: { label: '长期资产', desc: '固定资产 / 在建工程 / 无形资产等期末余额' },
  capital: { label: '资本与债务', desc: '借款 / 股本 / 未分配利润等期末余额' },
  cashflow: { label: '现金流量', desc: '经营现金流与资本开支(有则更准, 无则由引擎倒推)' },
};

export const FINANCE_ACCOUNTS: FinanceAccount[] = [
  // ---------------- 利润表 ----------------
  {
    key: 'revenue',
    label: '营业收入',
    group: 'income',
    section: 'income',
    kind: 'flow',
    core: true,
    hint: '主营业务收入 + 其他业务收入',
    aliases: ['营业总收入', '营业收入', '主营业务收入', '收入合计', '销售收入', 'revenue'],
  },
  {
    key: 'cogs',
    label: '营业成本',
    group: 'income',
    section: 'income',
    kind: 'flow',
    core: true,
    hint: '不含期间费用的产品成本',
    // 注意: 别把「营业总成本」收进来 —— 那是成本+税金+费用+财务费用的合计,
    // 认成营业成本会让毛利率算错(源表里「营业总成本」还排在「营业成本」前面)。
    aliases: ['营业成本', '主营业务成本', '销售成本', 'cogs'],
  },
  {
    key: 'tax_surcharge',
    label: '税金及附加',
    group: 'income',
    section: 'income',
    kind: 'flow',
    aliases: ['税金及附加', '税金及 surcharge', '税金附加', '城建税', '附加税'],
  },
  {
    key: 'selling_expense',
    label: '销售费用',
    group: 'income',
    section: 'income',
    kind: 'flow',
    aliases: ['销售费用', '营销费用', '市场费用', '销售开支'],
  },
  {
    key: 'admin_expense',
    label: '管理费用',
    group: 'income',
    section: 'income',
    kind: 'flow',
    aliases: ['管理费用', '管理开支', '行政费用'],
  },
  {
    key: 'rd_expense',
    label: '研发费用',
    group: 'income',
    section: 'income',
    kind: 'flow',
    aliases: ['研发费用', '研究开发费用', '研发支出', '开发费用'],
  },
  {
    key: 'finance_expense',
    label: '财务费用',
    group: 'income',
    section: 'income',
    kind: 'flow',
    hint: '利息支出 − 利息收入; 负数表示利息收入多于利息支出(净利息收入), 按利润表原样填',
    aliases: ['财务费用', '财务开支', '利息费用'],
  },
  {
    key: 'other_income',
    label: '其他收益',
    group: 'income',
    section: 'income',
    kind: 'flow',
    hint: '政府补助、投资收益等合计',
    aliases: ['其他收益', '投资收益', '政府补助', '公允价值变动收益'],
  },
  {
    key: 'non_operating_income',
    label: '营业外收入',
    group: 'income',
    section: 'income',
    kind: 'flow',
    aliases: ['营业外收入', '营业外收入合计'],
  },
  {
    key: 'non_operating_expense',
    label: '营业外支出',
    group: 'income',
    section: 'income',
    kind: 'flow',
    aliases: ['营业外支出', '营业外支出合计'],
  },
  {
    key: 'income_tax',
    label: '所得税费用',
    group: 'income',
    section: 'income',
    kind: 'flow',
    aliases: ['所得税费用', '所得税'],
  },
  {
    key: 'operating_profit',
    label: '营业利润',
    group: 'income',
    section: 'income',
    kind: 'flow',
    derived: true,
    hint: '不填则由引擎按收入−成本费用推算',
    aliases: ['营业利润', '营业利润(亏损以负号填列)'],
  },
  {
    key: 'pretax_profit',
    label: '利润总额',
    group: 'income',
    section: 'income',
    kind: 'flow',
    derived: true,
    hint: '不填则由引擎推算; 所得税率就靠它倒推',
    aliases: ['利润总额', '税前利润'],
  },
  {
    key: 'net_profit',
    label: '净利润',
    group: 'income',
    section: 'income',
    kind: 'flow',
    derived: true,
    hint: '不填则由引擎按「利润总额−所得税」推算',
    aliases: ['净利润', '归属于母公司所有者的净利润', '归母净利润', '净利'],
  },

  // ---------------- 营运资金 ----------------
  {
    key: 'accounts_receivable',
    label: '应收账款',
    group: 'working',
    section: 'asset',
    kind: 'stock',
    core: true,
    aliases: ['应收账款', '应收帐款', '应收款项'],
  },
  {
    key: 'notes_receivable',
    label: '应收票据',
    group: 'working',
    section: 'asset',
    kind: 'stock',
    aliases: ['应收票据', '银行承兑汇票', '应收款项融资'],
  },
  {
    key: 'inventory',
    label: '存货',
    group: 'working',
    section: 'asset',
    kind: 'stock',
    core: true,
    aliases: ['存货', '库存商品', '原材料库存'],
  },
  {
    key: 'trading_financial_assets',
    label: '交易性金融资产',
    group: 'working',
    section: 'asset',
    kind: 'stock',
    aliases: ['交易性金融资产', '以公允价值计量且其变动计入当期损益的金融资产'],
  },
  {
    key: 'contract_assets',
    label: '合同资产',
    group: 'working',
    section: 'asset',
    kind: 'stock',
    aliases: ['合同资产'],
  },
  {
    key: 'prepaid',
    label: '预付款项',
    group: 'working',
    section: 'asset',
    kind: 'stock',
    aliases: ['预付款项', '预付账款', '预付款'],
  },
  {
    key: 'other_receivable',
    label: '其他应收款',
    group: 'working',
    section: 'asset',
    kind: 'stock',
    aliases: ['其他应收款', '其他应收帐款'],
  },
  {
    key: 'other_current_assets',
    label: '其他流动资产',
    group: 'working',
    section: 'asset',
    kind: 'stock',
    aliases: ['其他流动资产', '待摊费用'],
  },
  {
    key: 'accounts_payable',
    label: '应付账款',
    group: 'working',
    section: 'liability',
    kind: 'stock',
    core: true,
    aliases: ['应付账款', '应付帐款', '应付款项'],
  },
  {
    key: 'notes_payable',
    label: '应付票据',
    group: 'working',
    section: 'liability',
    kind: 'stock',
    aliases: ['应付票据', '商业承兑汇票'],
  },
  {
    key: 'contract_liability',
    label: '合同负债',
    group: 'working',
    section: 'liability',
    kind: 'stock',
    aliases: ['合同负债', '预收款项', '预收账款', '递延收入'],
  },
  {
    key: 'payroll_payable',
    label: '应付职工薪酬',
    group: 'working',
    section: 'liability',
    kind: 'stock',
    aliases: ['应付职工薪酬', '应付工资', '应付薪酬'],
  },
  {
    key: 'taxes_payable',
    label: '应交税费',
    group: 'working',
    section: 'liability',
    kind: 'stock',
    aliases: ['应交税费', '应交税金', '待交税金'],
  },
  {
    key: 'other_payables',
    label: '其他应付款',
    group: 'working',
    section: 'liability',
    kind: 'stock',
    aliases: ['其他应付款', '其他应付款项'],
  },

  // ---------------- 长期资产 ----------------
  {
    key: 'fixed_assets',
    label: '固定资产',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    core: true,
    hint: '填账面净值即可',
    aliases: ['固定资产', '固定资产净值', '生产设备'],
  },
  {
    key: 'construction_in_progress',
    label: '在建工程',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    aliases: ['在建工程', '基建工程'],
  },
  {
    key: 'intangible_assets',
    label: '无形资产',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    aliases: ['无形资产', '土地使用权', '软件'],
  },
  {
    key: 'long_term_prepaid',
    label: '长期待摊费用',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    aliases: ['长期待摊费用'],
  },
  {
    key: 'deferred_tax_asset',
    label: '递延所得税资产',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    aliases: ['递延所得税资产'],
  },
  {
    key: 'other_non_current_assets',
    label: '其他非流动资产',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    // 别把「长期股权投资」收进来: 源表里它排在「其他非流动资产」前面,
    // 认进来会把长期股权投资的钱当成其他非流动资产。
    aliases: ['其他非流动资产'],
  },
  {
    key: 'long_term_equity_investment',
    label: '长期股权投资',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    aliases: ['长期股权投资'],
  },
  {
    key: 'right_of_use_assets',
    label: '使用权资产',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    aliases: ['使用权资产'],
  },
  {
    key: 'goodwill',
    label: '商誉',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    aliases: ['商誉'],
  },
  {
    key: 'other_assets',
    label: '其他资产(汇总)',
    group: 'longterm',
    section: 'asset',
    kind: 'stock',
    hint: '把字典里没有的其它资产合计填这里, 让资产负债能平',
    aliases: ['其他资产合计', '其他资产'],
  },

  // ---------------- 资本与债务 ----------------
  {
    key: 'cash',
    label: '货币资金',
    group: 'capital',
    section: 'asset',
    kind: 'stock',
    core: true,
    hint: '现金 + 银行存款 + 支付宝/微信余额',
    aliases: ['货币资金', '现金及现金等价物', '银行存款', '库存现金'],
  },
  {
    key: 'short_term_debt',
    label: '短期借款',
    group: 'capital',
    section: 'liability',
    kind: 'stock',
    core: true,
    aliases: ['短期借款', '短期贷款', '流动资金借款'],
  },
  {
    key: 'long_term_debt',
    label: '长期借款',
    group: 'capital',
    section: 'liability',
    kind: 'stock',
    aliases: ['长期借款', '长期贷款'],
  },
  {
    key: 'lease_liability',
    label: '租赁负债',
    group: 'capital',
    section: 'liability',
    kind: 'stock',
    aliases: ['租赁负债', '长期应付款'],
  },
  {
    key: 'deferred_tax_liability',
    label: '递延所得税负债',
    group: 'capital',
    section: 'liability',
    kind: 'stock',
    aliases: ['递延所得税负债'],
  },
  {
    key: 'other_non_current_liabilities',
    label: '其他非流动负债',
    group: 'capital',
    section: 'liability',
    kind: 'stock',
    aliases: ['其他非流动负债', '递延收益', '长期递延收益'],
  },
  {
    key: 'current_portion_non_current_liabilities',
    label: '一年内到期的非流动负债',
    group: 'capital',
    section: 'liability',
    kind: 'stock',
    aliases: ['一年内到期的非流动负债', '一年内到期的长期负债'],
  },
  {
    key: 'other_current_liabilities',
    label: '其他流动负债',
    group: 'capital',
    section: 'liability',
    kind: 'stock',
    aliases: ['其他流动负债'],
  },
  {
    key: 'other_liabilities',
    label: '其他负债(汇总)',
    group: 'capital',
    section: 'liability',
    kind: 'stock',
    hint: '把字典里没有的其它负债合计填这里, 让资产负债能平',
    aliases: ['其他负债合计', '其他负债'],
  },
  {
    key: 'share_capital',
    label: '实收资本(股本)',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    core: true,
    aliases: ['实收资本', '股本', '注册资本', '实收资本(或股本)'],
  },
  {
    key: 'capital_reserve',
    label: '资本公积',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    aliases: ['资本公积', '资本公积(或股本溢价)'],
  },
  {
    key: 'surplus_reserve',
    label: '盈余公积',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    aliases: ['盈余公积', '盈余公积(或未分配利润)'],
  },
  {
    key: 'retained_earnings',
    label: '未分配利润',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    core: true,
    aliases: ['未分配利润', '留存收益', '未分配利润(或累计亏损)'],
  },
  {
    key: 'minority_interest',
    label: '少数股东权益',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    aliases: ['少数股东权益'],
  },
  {
    key: 'other_comprehensive_income',
    label: '其他综合收益',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    aliases: ['其它综合收益', '其他综合收益'],
  },
  {
    key: 'special_reserve',
    label: '专项储备',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    aliases: ['专项储备'],
  },
  {
    key: 'general_risk_reserve',
    label: '一般风险准备',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    aliases: ['一般风险准备'],
  },
  {
    key: 'other_equity',
    label: '其他权益(汇总)',
    group: 'capital',
    section: 'equity',
    kind: 'stock',
    hint: '把字典里没有的其它权益合计填这里, 让资产负债能平',
    aliases: ['其他权益合计', '其他权益'],
  },

  // ---------------- 现金流量 ----------------
  {
    key: 'cfo',
    label: '经营活动现金流净额',
    group: 'cashflow',
    section: 'income',
    kind: 'flow',
    hint: '现金流量表「经营活动产生的现金流量净额」; 没有可以不填',
    aliases: ['经营活动产生的现金流量净额', '经营活动现金流净额', '经营性现金流净额', '经营活动现金流量净额'],
  },
  {
    key: 'capex',
    label: '资本开支',
    group: 'cashflow',
    section: 'income',
    kind: 'flow',
    hint: '购建固定资产等支付的现金(正数填)',
    aliases: ['资本开支', '资本性支出', '购建固定资产、无形资产和其他长期资产支付的现金'],
  },
];

export const ACCOUNT_MAP: Map<string, FinanceAccount> = new Map(
  FINANCE_ACCOUNTS.map((a) => [a.key, a]),
);

/** 预测假设项(不是科目, 是引擎参数) */
export const FINANCE_ASSUMPTION_KEYS = [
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
] as const;
export type FinanceAssumptionKey = (typeof FINANCE_ASSUMPTION_KEYS)[number];

/** 表头归一: 去空白/全角标点/单位后比较 */
export function normalizeHeader(text: string): string {
  return String(text ?? '')
    .replace(/[\s　]/g, '')
    .replace(/[（(].*?[)）]/g, '') // 去掉括号注释
    .replace(/[：:]/g, '')
    .replace(/元|万元|亿元|人民币|CNY|RMB/gi, '')
    .replace(/[,，]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * 按表头文本匹配科目: **最长命中优先**
 *
 * 为什么必须最长优先: 「递延所得税资产」里含「所得税」,
 * 如果先命中短的就会把资产负债表科目误认成利润表的所得税费用。
 *
 * 同长度时的并列: 取字典里**靠前**的科目。
 * 例: 「应收票据及应收账款」同时含「应收票据」和「应收账款」(都是 4 字),
 * 按字典顺序「应收账款」在前 → 认成应收账款(金额大得多, 也更常用)。
 */
export function matchAccountByHeader(text: string): FinanceAccount | null {
  const h = normalizeHeader(text);
  if (!h) return null;
  let best: { acc: FinanceAccount; len: number; idx: number } | null = null;
  for (let idx = 0; idx < FINANCE_ACCOUNTS.length; idx++) {
    const acc = FINANCE_ACCOUNTS[idx];
    for (const alias of acc.aliases) {
      const a = normalizeHeader(alias);
      if (!a) continue;
      if (h === a || h.includes(a)) {
        if (!best || a.length > best.len || (a.length === best.len && idx < best.idx)) {
          best = { acc, len: a.length, idx };
        }
      }
    }
  }
  return best ? best.acc : null;
}

/** 取某分组下的科目 */
export function accountsOfGroup(group: FinanceGroup): FinanceAccount[] {
  return FINANCE_ACCOUNTS.filter((a) => a.group === group);
}

/** 引擎内部用的: 资产负债表的资产类科目 */
export const ASSET_KEYS = FINANCE_ACCOUNTS.filter((a) => a.section === 'asset').map((a) => a.key);
/** 负债类 */
export const LIABILITY_KEYS = FINANCE_ACCOUNTS.filter((a) => a.section === 'liability').map((a) => a.key);
/** 权益类 */
export const EQUITY_KEYS = FINANCE_ACCOUNTS.filter((a) => a.section === 'equity').map((a) => a.key);
