// =====================================================
// 税务合规模块 - 审核清单(种子数据)
// 章节数: 5 章 20 项
// 政策依据:
//   - 财政部 税务总局公告 2023 年第 19 号 (小规模纳税人月销 10 万免征)
//   - 财税 [2023] 12 号 (小型微利企业 5% / 10% 优惠延续)
//   - 《印花税法》(2022 年 7 月 1 日施行)
//   - 《社会保险法》+ 社保入税 (2024 起天津试点)
// =====================================================

import type { ChecklistItemSeed } from '../modules/base';

// 数值字段 (用于税额计算)
const numFields = (extra: Record<string, unknown> = {}) => ({
  annual_revenue_cents: { type: 'number', label: '年营业收入 (元)', hint: '所有应税收入合计' },
  monthly_sales_cents: { type: 'number', label: '月均销售额 (元)', hint: '小规模: 月销 10 万以下免征增值税' },
  headcount: { type: 'number', label: '从业人数', hint: '小微利: ≤ 300 人' },
  total_assets_cents: { type: 'number', label: '资产总额 (元)', hint: '小微利: ≤ 5000 万元' },
  annual_taxable_income_cents: { type: 'number', label: '年应纳税所得额 (元)', hint: '小微利优惠判定' },
  contract_amount_cents: { type: 'number', label: '合同金额 (元)' },
  contract_type: {
    type: 'select',
    label: '合同类型',
    options: [
      { value: 'purchase_sale', label: '购销合同 (0.03%)' },
      { value: 'loan', label: '借款合同 (0.005%)' },
      { value: 'property_lease', label: '财产租赁合同 (0.1%)' },
      { value: 'property_insurance', label: '财产保险合同 (0.1%)' },
      { value: 'cargo_transport', label: '货物运输合同 (0.05%)' },
    ],
  },
  compliant: { type: 'boolean', label: '是否合规' },
  note: { type: 'text', label: '现场情况/备注' },
  ...extra,
});

// 布尔字段 (合规检查)
const boolFields = (extra: Record<string, unknown> = {}) => ({
  compliant: { type: 'boolean', label: '是否合规' },
  note: { type: 'text', label: '现场情况/备注' },
  ...extra,
});

export const taxItems: ChecklistItemSeed[] = [
  // ============ 第一章 增值税 (5 项) ============
  {
    chapter: '1',
    chapterTitle: '第一章  增值税合规',
    orderIndex: 1,
    title: '小规模纳税人月销 10 万免征门槛判定',
    keyPoints:
      '小规模纳税人发生增值税应税销售行为,月销售额未超过 10 万元(季度 30 万)的,免征增值税。超过全额征收 3%。关键: 按月或按季孰先,以 1 个月或 1 个季度为纳税期限。',
    legalBasis: ['《增值税暂行条例》', '财政部 税务总局公告 2023 年第 19 号'],
    riskLevel: 'HIGH',
    impactKey: 'vat_exemption_check',
    answerSchema: numFields(),
  },
  {
    chapter: '1',
    chapterTitle: '第一章  增值税合规',
    orderIndex: 2,
    title: '一般纳税人税率适用',
    keyPoints:
      '一般纳税人销售或进口货物 13%、销售不动产 9%、销售服务/无形资产 6%。兼营不同税率项目须分别核算,未分别核算的从高适用税率。',
    legalBasis: ['《增值税暂行条例》第二条'],
    riskLevel: 'MID',
    answerSchema: boolFields(),
  },
  {
    chapter: '1',
    chapterTitle: '第一章  增值税合规',
    orderIndex: 3,
    title: '增值税申报频次合规',
    keyPoints:
      '小规模纳税人按季申报;一般纳税人按月申报。是否在法定 15 日内完成申报(1 月、4 月、7 月、10 月申报期顺延)。',
    legalBasis: ['《增值税暂行条例》第二十三条'],
    riskLevel: 'MID',
    answerSchema: boolFields(),
  },
  {
    chapter: '1',
    chapterTitle: '第一章  增值税合规',
    orderIndex: 4,
    title: '进项税额抵扣合规',
    keyPoints:
      '一般纳税人取得增值税专用发票、海关进口增值税专用缴款书、农产品收购发票等,是否在 360 天内认证抵扣;是否用于不得抵扣项目(集体福利、个人消费、免税项目等)。',
    legalBasis: ['《增值税暂行条例》第十条', '国税总局 2019 年第 31 号'],
    riskLevel: 'HIGH',
    answerSchema: boolFields(),
  },
  {
    chapter: '1',
    chapterTitle: '第一章  增值税合规',
    orderIndex: 5,
    title: '增值税发票合规',
    keyPoints:
      '是否按规定开具/取得发票,有无虚开发票(为自己开/为他人开/让他人为自己开/介绍他人开),有无与实际经营业务情况不符的发票。',
    legalBasis: ['《发票管理办法》', '《刑法》第 205 条 (虚开增值税专用发票罪)'],
    riskLevel: 'HIGH',
    answerSchema: boolFields(),
  },

  // ============ 第二章 企业所得税 (5 项) ============
  {
    chapter: '2',
    chapterTitle: '第二章  企业所得税合规',
    orderIndex: 1,
    title: '小型微利企业认定',
    keyPoints:
      '从事国家非限制和禁止行业,且同时符合: (1) 年度应纳税所得额 ≤ 300 万元 (2) 从业人数 ≤ 300 人 (3) 资产总额 ≤ 5000 万元。三项同时满足方可享受 5%/10% 优惠税率。',
    legalBasis: ['《企业所得税法》第二十八条', '财税 [2023] 12 号'],
    riskLevel: 'HIGH',
    impactKey: 'small_micro_check',
    answerSchema: numFields(),
  },
  {
    chapter: '2',
    chapterTitle: '第二章  企业所得税合规',
    orderIndex: 2,
    title: '实际税率判定 (5% / 10%)',
    keyPoints:
      '符合小微利条件: 应税所得 ≤ 300 万部分,实际税率 5%(分段: ≤100 万部分 5%, 100-300 万部分 10% 综合); 超过 300 万部分按 25% 法定税率。建议: 测算"拆分"或"递延"以充分享受优惠。',
    legalBasis: ['财税 [2023] 12 号', '《企业所得税法》第四条'],
    riskLevel: 'HIGH',
    impactKey: 'cit_actual_rate',
    answerSchema: numFields(),
  },
  {
    chapter: '2',
    chapterTitle: '第二章  企业所得税合规',
    orderIndex: 3,
    title: '收入确认时点合规',
    keyPoints:
      '销售商品: 合同约定 + 发出 + 取得收款权利(主要风险点: 提前/延后确认收入跨年);提供劳务: 完工进度法;股权转让: 转让协议生效 + 完成股权变更。',
    legalBasis: ['《企业所得税法实施条例》第九条', '国税总局 2014 年 39 号公告'],
    riskLevel: 'MID',
    answerSchema: boolFields(),
  },
  {
    chapter: '2',
    chapterTitle: '第二章  企业所得税合规',
    orderIndex: 4,
    title: '成本费用扣除合规',
    keyPoints:
      '工资薪金(限额: 合理)、职工福利费(工资总额 14%)、工会经费(2%)、教育经费(8%)、业务招待费(发生额 60% 且 ≤ 营收 5‰)、广告费(一般 15%, 特殊 30%)、捐赠(公益性, 限额年度利润总额 12%)。',
    legalBasis: ['《企业所得税法实施条例》', '《企业所得税法》第十条'],
    riskLevel: 'MID',
    answerSchema: boolFields(),
  },
  {
    chapter: '2',
    chapterTitle: '第二章  企业所得税合规',
    orderIndex: 5,
    title: '企业所得税申报频次合规',
    keyPoints:
      '按季预缴(季度终了 15 日内)、年度汇算清缴(5 月 31 日前)。是否按时申报,有无比对差异。',
    legalBasis: ['《企业所得税法》第五十四条'],
    riskLevel: 'MID',
    answerSchema: boolFields(),
  },

  // ============ 第三章 印花税 (3 项) ============
  {
    chapter: '3',
    chapterTitle: '第三章  印花税合规',
    orderIndex: 1,
    title: '购销合同印花税 (0.03%)',
    keyPoints:
      '购销合同按合同金额 0.03% 贴花(2022 年 7 月 1 日印花税法施行后税率下调为 0.03%)。关键: 购销合同数量大, 累计金额影响大, 需建立台账。',
    legalBasis: ['《印花税法》税目税率表'],
    riskLevel: 'MID',
    impactKey: 'stamp_duty_purchase_sale',
    answerSchema: numFields(),
  },
  {
    chapter: '3',
    chapterTitle: '第三章  印花税合规',
    orderIndex: 2,
    title: '借款合同印花税 (0.005%)',
    keyPoints:
      '银行业金融机构与其他单位或个人订立的借款合同, 按借款金额 0.005% 贴花。常见忽略: 民间借贷、企业间借款不贴花风险。',
    legalBasis: ['《印花税法》税目税率表'],
    riskLevel: 'MID',
    impactKey: 'stamp_duty_loan',
    answerSchema: numFields(),
  },
  {
    chapter: '3',
    chapterTitle: '第三章  印花税合规',
    orderIndex: 3,
    title: '财产租赁/保险/运输合同印花税',
    keyPoints:
      '财产租赁合同 0.1% (按租金), 财产保险合同 0.1% (按保费), 货物运输合同 0.05% (按运输费用)。注意: 单项合同应纳税额不足 1 角免征。',
    legalBasis: ['《印花税法》税目税率表'],
    riskLevel: 'LOW',
    impactKey: 'stamp_duty_others',
    answerSchema: numFields(),
  },

  // ============ 第四章 个税 + 社保入税 (4 项) ============
  {
    chapter: '4',
    chapterTitle: '第四章  个税与社保入税',
    orderIndex: 1,
    title: '综合所得汇算清缴',
    keyPoints:
      '取得综合所得(工资薪金、劳务报酬、稿酬、特许权使用费)的个人, 次年 3-6 月办理汇算清缴。是否完成全员申报,有无虚假填报专项附加扣除。',
    legalBasis: ['《个人所得税法》', '国税总局 2018 年 62 号公告'],
    riskLevel: 'MID',
    answerSchema: boolFields(),
  },
  {
    chapter: '4',
    chapterTitle: '第四章  个税与社保入税',
    orderIndex: 2,
    title: '经营所得汇算清缴 (个体工商户)',
    keyPoints:
      '个体工商户业主、个人独资企业投资人、合伙企业个人合伙人, 取得经营所得, 次年 3 月 31 日前办理汇算清缴。税率 5%-35% 五级超额累进。',
    legalBasis: ['《个人所得税法》第三条', '国税总局 2018 年 63 号公告'],
    riskLevel: 'MID',
    answerSchema: boolFields(),
  },
  {
    chapter: '4',
    chapterTitle: '第四章  个税与社保入税',
    orderIndex: 3,
    title: '社保入税合规 (2024 起天津)',
    keyPoints:
      '2024 年起, 天津社保由税务部门全责征收。用人单位应按实际工资足额申报五险一金, 不得按最低基数缴费。重点: 缴费基数与个税申报工资是否一致。',
    legalBasis: ['《社会保险法》第六十条', '天津市社保入税实施方案 2024'],
    riskLevel: 'HIGH',
    answerSchema: boolFields(),
  },
  {
    chapter: '4',
    chapterTitle: '第四章  个税与社保入税',
    orderIndex: 4,
    title: '专项附加扣除合规',
    keyPoints:
      '子女教育 (每孩 2000 元/月)、3 岁以下婴幼儿照护 (每孩 2000 元/月)、继续教育、住房贷款利息或租金、赡养老人、大病医疗。是否留存备查资料 ≥ 5 年。',
    legalBasis: ['《个人所得税专项附加扣除暂行办法》'],
    riskLevel: 'LOW',
    answerSchema: boolFields(),
  },

  // ============ 第五章 发票与凭证 (3 项) ============
  {
    chapter: '5',
    chapterTitle: '第五章  发票与凭证管理',
    orderIndex: 1,
    title: '发票开具合规',
    keyPoints:
      '是否在发生应税销售行为时开具发票, 有无延迟开票、虚开发票;发票内容是否真实完整, 与实际经营业务一致。',
    legalBasis: ['《发票管理办法》第二十条'],
    riskLevel: 'HIGH',
    answerSchema: boolFields(),
  },
  {
    chapter: '5',
    chapterTitle: '第五章  发票与凭证管理',
    orderIndex: 2,
    title: '发票取得合规',
    keyPoints:
      '取得发票时是否核对: 抬头、税号、税率、金额、印章。是否取得合规发票入账, 有无白条入账。',
    legalBasis: ['《发票管理办法》第二十一条'],
    riskLevel: 'MID',
    answerSchema: boolFields(),
  },
  {
    chapter: '5',
    chapterTitle: '第五章  发票与凭证管理',
    orderIndex: 3,
    title: '凭证保存期限 (10 年)',
    keyPoints:
      '会计凭证、会计账簿、财务会计报告等会计资料最低保存期限 10 年;发票保存期限 10 年;重要合同 30 年。',
    legalBasis: ['《会计档案管理办法》', '《发票管理办法》第二十八条'],
    riskLevel: 'LOW',
    answerSchema: boolFields(),
  },
];
