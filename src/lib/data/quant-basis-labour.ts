// =====================================================
// 劳动合规模块 - 逐项「计算依据(量化公式)」登记表
// =====================================================
//
// ⚠ 2026-12-03 新增(第二十四版)。背景: 报告里每一项的「量化影响」栏印的都是
//   「劳动合规风险识别项(定性), 未配置量化公式, 不计入金额估算」——
//   客户看到的是「**没配公式**」, 像是个坑。本表给**每一项定性项**配一条
//   具体、可复算、**不编钱**的公式。
//
// ⚠ 覆盖范围(精确):
//   · labourItems 共 79 项, 其中 66 项为定性项(!item.impactKey || /qualitative$/.test(item.impactKey));
//   · 另 13 项为定量项(挂着 impactKey 的 ImpactRule), 公式由 impact-engine.ts 的
//     ImpactRule.formula 提供, **本表不重复登记**(两处各写一份必然分叉)。
//
// ⚠ 三类公式(kind) —— 判据是**法条本身有没有可乘的金额标准**:
//   ① 'statutory'     法条直接规定金额倍数/上限 → 基数 × 法定系数  (本表 2 条)
//   ② 'self-reported' 法条只规定义务、没有法定倍数, 但敞口能按「人数 × 金额 × 时长」
//                     计量 → 基数相乘, 基数由**企业自报**        (本表 14 条)
//   ③ 'recognition'   程序性/管理性/禁止性/结果性规范 → **不折算金额**, 但必须写清
//                     「判定式 + 敞口计量路径」                  (本表 50 条)
//
// ⚠ 基数纪律(硬):
//   · 金额单位一律**元**; 原值存**分**的 key(*Cents)→ scale: 0.01; 比例 → unit '比例', scale 1。
//   · 地方性费率(最低工资、高温津贴、公积金比例、津贴标准等)一律作为**基数让企业填**,
//     平台不代填、不用行业平均、不写「预计」。本表没有 from:'assumption' 的基数:
//     人均月工资等必须由企业按实际发放口径自报, 不用平台推导的行业假设值。
//   · from:'answer' 的 key 要么本来就在该项 answerSchema 里, 要么在本条 fields 里声明。
//     本表 16 条带金额的项新增了数值输入(见各条 fields), seed 合并时只补不覆盖。
//
// ⚠ carrier 约定:
//   · 同一笔敞口的多项共用同一个 exposureKey, 且该 exposureKey 下**有且仅有一个** carrier: true。
//   · 本表有两组合并: 12/3 并入 2/7(竞业限制补偿同一笔欠付)、10/3 并入 5/3(同工同酬差额同类敞口)。
//   · recognition 项金额恒为 0, 其 exposureKey 唯一, 故 carrier: true(该敞口类别下唯一的承载项)。
//
// ⚠ 本表不引入任何新依赖; 不修改 src/lib/data/labour-items.ts 及其他任何文件。
// =====================================================

import type { QuantBasisEntry } from '../quant-basis-types';

export const labourQuantBasis: QuantBasisEntry[] = [
  // ============ 第一章 招聘与入职 (7 项全部为定性项) ============
  {
    module: 'labour',
    chapter: '1',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第2条, 判定式: 用人单位是否在境内依法设立并具备合法用工主体资格(分公司、内设机构是否取得授权), 本项未规定法定赔偿标准; 敞口按实际发生额计量(因主体资格瑕疵导致合同被认定无效或由无资格主体承担用工责任而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_subject_qualification',
    carrier: true,
    legalBasis: ['《劳动合同法》第2条'],
    note: '主体资格属法律定性问题, 无法定金额倍数; 判定式与计量路径已写在公式里, 金额由专项评估确定。',
  },
  {
    module: 'labour',
    chapter: '1',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第12、13条, 判定式: 招聘公告、面试评价、入职决定中是否存在民族、种族、性别、宗教信仰、户籍、婚育状况、年龄、健康状况等歧视性条件, 本项为禁止性规范, 未规定法定赔偿标准; 敞口按实际发生额计量(因就业歧视被责令改正、行政处罚或劳动者主张赔偿而实际发生的罚款/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_anti_discrimination',
    carrier: true,
    legalBasis: ['《劳动法》第12、13条', '《就业促进法》'],
    note: '就业歧视的行政处罚幅度由地方规定, 平台不代填地方性数值, 只能按实际收到的处罚决定书金额计量。',
  },
  {
    module: 'labour',
    chapter: '1',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第8条, 判定式: 招用劳动者时是否如实告知工作内容、工作条件、工作地点、职业危害、安全生产状况、劳动报酬及劳动者要求了解的其他情况, 本项为告知义务, 未规定法定赔偿标准; 敞口按实际发生额计量(因未如实告知导致劳动合同被撤销、劳动者据此主张赔偿而实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_recruitment_disclosure',
    carrier: true,
    legalBasis: ['《劳动合同法》第8条'],
  },
  {
    module: 'labour',
    chapter: '1',
    orderIndex: 4,
    kind: 'self-reported',
    formula:
      '被扣押金/财物返还敞口 = {affectedHeadcount} × {withheldAmountCents}(涉及人数 × 人均被扣押金或收取的财物/培训费/办证费金额; 依《劳动合同法》第9条, 不得扣押劳动者证件, 不得以其他名义向劳动者收取财物, 已收取部分应予返还)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'withheldAmountCents', label: '人均被扣押金/财物金额', unit: '元', from: 'answer', scale: 0.01 },
    ],
    expr: 't0 * t1',
    exposureKey: 'labour_withheld_deposit',
    carrier: true,
    legalBasis: ['《劳动合同法》第9条', '《劳动合同法实施条例》第31条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      withheldAmountCents: { type: 'number', label: '人均被扣押金/财物金额(分)', min: 0 },
    },
    note: '基数来源: 企业自报(实际收取数额); 未实际收取的, 该敞口为 0, 仅作风险提示。',
  },
  {
    module: 'labour',
    chapter: '1',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第7条, 判定式: 是否自用工之日起建立职工名册并载明姓名、性别、身份证号、联系方式、用工形式、用工起始时间, 本项为建档管理义务, 未规定法定赔偿标准; 敞口按实际发生额计量(因名册缺失导致用工关系无法证明而实际发生的补缴、赔偿或行政处罚), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_employee_roster',
    carrier: true,
    legalBasis: ['《劳动合同法》第7条', '《劳动合同法实施条例》第8、33条'],
  },
  {
    module: 'labour',
    chapter: '1',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《职业病防治法》, 判定式: 体检项目是否与岗位职业危害相关、是否在录用前完成、是否保存劳动者书面知情同意, 本项为入职管理程序, 未规定法定赔偿标准; 敞口按实际发生额计量(因违规体检被发现、劳动者据此解除合同并主张赔偿而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_preemployment_medical',
    carrier: true,
    legalBasis: ['《职业病防治法》', '《就业服务与就业管理规定》'],
  },
  {
    module: 'labour',
    chapter: '1',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《个人信息保护法》第13、14条, 判定式: 背景调查与征信查询是否取得劳动者书面授权、查询范围与用途是否明确并最小化, 本项为同意与最小必要原则, 未规定法定赔偿标准; 敞口按实际发生额计量(因违规查询被责令改正、行政处罚或赔偿而实际发生的罚款/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_background_check_consent',
    carrier: true,
    legalBasis: ['《个人信息保护法》第13、14条'],
    note: '个人信息违规处理的处罚与赔偿金额由 12/1「劳动者个人信息保护」承载, 本项不重复计入总额。',
  },

  // ============ 第二章 劳动合同订立 (定性项 6 条: 2/1、2/5 为定量项) ============
  {
    module: 'labour',
    chapter: '2',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第17条, 判定式: 合同文本是否具备用人单位与劳动者信息、合同期限、工作内容与地点、工作时间与休息休假、劳动报酬、社会保险、劳动保护与条件等必备条款, 本项为条款完备性要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因条款缺失引发争议并实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_contract_mandatory_clauses',
    carrier: true,
    legalBasis: ['《劳动合同法》第17条'],
  },
  {
    module: 'labour',
    chapter: '2',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第12-15条, 判定式: 是否区分固定期限、无固定期限、以完成一定工作任务为期限三种类型并与岗位及劳动者意愿相符, 本项为合同类型合规, 未规定法定赔偿标准; 敞口按实际发生额计量(因类型违法被确认无效、劳动者据此解除并主张赔偿而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_contract_term_type',
    carrier: true,
    legalBasis: ['《劳动合同法》第12-15条'],
  },
  {
    module: 'labour',
    chapter: '2',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第14条, 判定式: 出现劳动者连续工作满十年、连续订立二次固定期限合同等法定情形时是否依法签订无固定期限劳动合同, 本项为签约义务认定, 未规定法定赔偿标准; 敞口按实际发生额计量(因未签无固定期限劳动合同而实际发生的继续用工期限利益/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_open_ended_contract',
    carrier: true,
    legalBasis: ['《劳动合同法》第14条'],
    note: '未订立书面劳动合同的二倍工资敞口由 2/1「书面劳动合同签订时限」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '2',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第16、35条, 判定式: 合同是否双方签字或盖章生效、文本是否各执一份、变更协议是否书面留存, 本项为形式要件要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因签署与留存瑕疵引发争议并实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_contract_execution',
    carrier: true,
    legalBasis: ['《劳动合同法》第16、35条'],
  },
  {
    module: 'labour',
    chapter: '2',
    orderIndex: 7,
    kind: 'self-reported',
    formula:
      '竞业限制补偿欠付敞口 = {affectedHeadcount} × {noncompeteMonthlyCents} × {unpaidMonths}(涉及竞业限制人数 × 约定的每月补偿金额 × 已到期未支付月数; 依《劳动合同法》第22-24条, 竞业限制期内按月支付的补偿未付部分, 专项培训违约金另以实际培训费用为上限)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'noncompeteMonthlyCents', label: '约定竞业限制月补偿标准', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'unpaidMonths', label: '补偿到期未支付月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_noncompete_compensation',
    carrier: true,
    legalBasis: ['《劳动合同法》第22-24条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      noncompeteMonthlyCents: { type: 'number', label: '约定竞业限制月补偿标准(分)', min: 0 },
      unpaidMonths: { type: 'number', label: '补偿到期未支付月数', min: 0 },
    },
    note: '基数来源: 企业自报(补偿标准与未付月数); 专项培训服务期违约金的法定上限由 12/4「内部培训与归属」承载, 本项只计竞业限制补偿欠付。',
  },
  {
    module: 'labour',
    chapter: '2',
    orderIndex: 8,
    kind: 'self-reported',
    formula:
      '违法约定违约金返还敞口 = {affectedHeadcount} × {paidPenaltyCents}(涉及人数 × 人均已实际向劳动者收取的违约金金额; 依《劳动合同法》第25条, 除法定两种情形外不得约定由劳动者承担违约金, 已收取部分应予返还)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'paidPenaltyCents', label: '人均已收取违约金金额', unit: '元', from: 'answer', scale: 0.01 },
    ],
    expr: 't0 * t1',
    exposureKey: 'labour_illegal_penalty_clause',
    carrier: true,
    legalBasis: ['《劳动合同法》第25条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      paidPenaltyCents: { type: 'number', label: '人均已收取违约金金额(分)', min: 0 },
    },
    note: '基数来源: 企业自报(实际收取数额); 仅写进合同、尚未实际收取的违约金条款不产生返还敞口, 只作风险提示。',
  },

  // ============ 第三章 规章制度与民主管理 (定性项 4 条: 3/1 为定量项) ============
  {
    module: 'labour',
    chapter: '3',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第4条, 判定式: 规章制度是否通过员工手册发放、公告栏张贴、内部系统公示、签收回执等方式向劳动者公示或告知并留存证据, 本项为公示告知程序, 未规定法定赔偿标准; 敞口按实际发生额计量(因未公示致规章制度不能作为审理依据而实际发生的败诉赔偿/被诉金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_rules_publication',
    carrier: true,
    legalBasis: ['《劳动合同法》第4条', '《最高人民法院关于审理劳动争议案件适用法律问题的解释（一）》第50条'],
    note: '本项与 3/1「规章制度制定程序」指向同一笔「规章制度程序瑕疵」敞口, 金额由 3/1 承载(年案件数 × 单案平均赔偿 × 败诉概率), 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '3',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第50条, 判定式: 规章制度是否与现行法律法规及集体合同、劳动合同抵触, 是否含罚款扣款、变相收取押金或担保等条款, 本项为内容合法性禁止性规范, 未规定法定赔偿标准; 敞口按实际发生额计量(因规章违法被责令改正、处以罚款或相应款项被返还而实际发生的罚款/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_rules_content',
    carrier: true,
    legalBasis: ['《劳动法》第50条', '《劳动合同法》第4、9条', '《工资支付暂行规定》'],
  },
  {
    module: 'labour',
    chapter: '3',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第4条, 判定式: 发生工会或职工认为规章不适当事项时是否通过协商修改完善, 本项为民主协商程序, 未规定法定赔偿标准; 敞口按实际发生额计量(因协商程序缺失致规章制度被否定的程序后果与实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_rules_negotiation',
    carrier: true,
    legalBasis: ['《劳动合同法》第4条'],
  },
  {
    module: 'labour',
    chapter: '3',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《工会法》, 判定式: 是否建立工会组织, 集体合同、工资集体协商、女职工权益保护专项集体合同是否按规定签订与备案, 本项为组织建设要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因未建工会或集体合同缺失引发群体争议而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_union_organization',
    carrier: true,
    legalBasis: ['《劳动法》第7、8、33-35条', '《工会法》'],
  },

  // ============ 第四章 工作时间与休息休假 (定性项 6 条: 4/4 为定量项) ============
  {
    module: 'labour',
    chapter: '4',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第36、38条, 判定式: 是否执行每日不超过8小时、平均每周不超过44小时的工时制度并每周至少休息一日, 本项为工时制度合规, 未规定法定赔偿标准; 敞口按实际发生额计量(因超标准工时被发现而实际发生的加班费/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_standard_hours',
    carrier: true,
    legalBasis: ['《劳动法》第36、38条'],
    note: '超出标准工时的加班工资敞口由 4/4「加班工资支付」承载, 本项仅识别工时制度合规, 不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '4',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第39条, 判定式: 实行不定时工作制或综合计算工时工作制的, 是否取得劳动行政部门批准、批准期限是否在有效期内、涉及劳动者是否告知, 本项为审批程序, 未规定法定赔偿标准; 敞口按实际发生额计量(因未经批准按特殊工时处理致工时认定败诉而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_special_hours_approval',
    carrier: true,
    legalBasis: ['《劳动法》第39条', '《关于企业实行不定时工作制和综合计算工时工作制的审批办法》'],
    note: '被追认后的加班费金额由 4/4「加班工资支付」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '4',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第41条, 判定式: 每日加班是否超过1小时、因特殊原因是否超过3小时、每月是否超过36小时, 本项为加班时限合规, 未规定法定赔偿标准; 敞口按实际发生额计量(因超出加班时限被责令整改并实际发生的处罚/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_overtime_hours_limit',
    carrier: true,
    legalBasis: ['《劳动法》第41条'],
    note: '本项是**时限合规**问题, 与加班工资金额同源; 加班工资敞口由 4/4「加班工资支付」承载, 不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '4',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第40条, 判定式: 是否执行元旦、春节、清明、劳动节、端午、中秋、国庆等法定节假日, 少数民族聚居地区是否落实当地假日规定, 本项为节假日落实义务, 未规定法定赔偿标准; 敞口按实际发生额计量(因未放假致安排加班而实际发生的加班工资/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_statutory_holidays',
    carrier: true,
    legalBasis: ['《劳动法》第40条', '《全国年节及纪念日放假办法》'],
    note: '法定节假日加班工资由 4/4「加班工资支付」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '4',
    orderIndex: 6,
    kind: 'statutory',
    formula:
      '未休年休假工资报酬敞口 = {affectedHeadcount} × {avgDailyWageCents} × {unusedLeaveDays} × 300%(涉及人数 × 人均日工资 × 未休年休假天数 × 法定系数300%; 依《职工带薪年休假条例》, 单位不安排带薪年休假的按日工资收入的300%支付报酬, 企业已按正常工资支付的部分应在差额中扣除)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgDailyWageCents', label: '人均日工资', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'unusedLeaveDays', label: '未休年休假天数', unit: '天', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * 3',
    exposureKey: 'labour_annual_leave_pay',
    carrier: true,
    legalBasis: ['《职工带薪年休假条例》', '《企业职工带薪年休假实施办法》'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      avgDailyWageCents: { type: 'number', label: '人均日工资(分)', min: 0 },
      unusedLeaveDays: { type: 'number', label: '未休年休假天数', min: 0 },
    },
    note: '法定系数 300% 来自《职工带薪年休假条例》(亦见清单「未休是否支付 300% 工资报酬」); 基数来源: 企业自报, 日工资按企业实际发放口径折算后填入。',
  },
  {
    module: 'labour',
    chapter: '4',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第51-62条, 判定式: 事假、病假、婚假、产假、陪产假、丧假、哺乳时间是否按规定审批与记录, 工资计发口径是否与制度一致, 本项为休假管理要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因休假记录缺失导致计薪争议而实际发生的工资差额/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_leave_record',
    carrier: true,
    legalBasis: ['《女职工劳动保护特别规定》', '《人口与计划生育法》', '《劳动法》第51-62条'],
    note: '假期期间工资计发差额由 5/6「假期工资与病假工资」承载, 本项不重复计入总额。',
  },

  // ============ 第五章 工资与薪酬支付 (7 项全部为定性项) ============
  {
    module: 'labour',
    chapter: '5',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第50条, 判定式: 工资是否以法定货币按月支付给劳动者本人, 是否存在实物支付、第三方代付未授权等违规情形, 本项为支付形式要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因违规支付被责令支付、劳动者主张工资差额而实际发生的工资差额/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_wage_payment_form',
    carrier: true,
    legalBasis: ['《劳动法》第50条', '《工资支付暂行规定》'],
    note: '工资欠付金额由 5/4「禁止克扣与拖欠」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '5',
    orderIndex: 2,
    kind: 'self-reported',
    formula:
      '最低工资差额敞口 = {affectedHeadcount} × {minWageGapCents} × {shortMonths}(涉及人数 × 人均月工资低于当地最低工资标准的差额 × 低于最低工资的月数; 依《劳动法》第48条, 提供正常劳动的工资不得低于当地最低工资标准, 差额按月补足)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'minWageGapCents', label: '人均月工资低于当地最低工资标准的差额', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'shortMonths', label: '低于最低工资标准的月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_minimum_wage_gap',
    carrier: true,
    legalBasis: ['《劳动法》第48条', '《最低工资规定》'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      minWageGapCents: { type: 'number', label: '人均月工资低于当地最低工资标准的差额(分)', min: 0 },
      shortMonths: { type: 'number', label: '低于最低工资标准的月数', min: 0 },
    },
    note: '基数来源: 企业自报; 当地最低工资标准由企业按所在地现行标准自报, 平台不代填地方性数值。',
  },
  {
    module: 'labour',
    chapter: '5',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '同工同酬差额敞口 = {affectedHeadcount} × {equalPayGapCents} × {gapMonths}(涉及人数 × 与同岗位同工龄同绩效人员相比的人均月工资差额 × 差额持续月数; 依《劳动法》第46条, 不得因性别、户籍等实行差别待遇, 差额按月补足)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'equalPayGapCents', label: '人均月工资差额', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'gapMonths', label: '差额持续月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_equal_pay_gap',
    carrier: true,
    legalBasis: ['《劳动法》第46条', '《劳动合同法》第11条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      equalPayGapCents: { type: 'number', label: '人均月工资差额(分)', min: 0 },
      gapMonths: { type: 'number', label: '差额持续月数', min: 0 },
    },
    note: '基数来源: 企业自报; 被派遣劳动者的同工同酬差额由 10/3 承载, 不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '5',
    orderIndex: 4,
    kind: 'self-reported',
    formula:
      '欠付工资敞口 = {affectedHeadcount} × {avgMonthlyWageCents} × {unpaidMonths}(涉及人数 × 人均月工资 × 欠付月数; 依《劳动法》第50、51条, 工资应当以货币形式按月足额支付给劳动者本人, 不得克扣或者无故拖欠)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgMonthlyWageCents', label: '人均月工资', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'unpaidMonths', label: '欠付月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_unpaid_wage',
    carrier: true,
    legalBasis: ['《劳动法》第50、51条', '《工资支付暂行规定》'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      avgMonthlyWageCents: { type: 'number', label: '人均月工资(分)', min: 0 },
      unpaidMonths: { type: 'number', label: '欠付月数', min: 0 },
    },
    note: '基数来源: 企业自报; 依法代扣代缴的社保/公积金/个税及法院执行款不计入欠付额; 非全日制用工报酬欠付由 10/5 单独承载。',
  },
  {
    module: 'labour',
    chapter: '5',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《工资支付暂行规定》第6条, 判定式: 是否向劳动者提供工资清单并由其签收, 电子工资条是否具备同等证据效力, 本项为举证资料要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因无法举证克扣/欠付而在争议中实际发生的工资差额/败诉损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_pay_slip',
    carrier: true,
    legalBasis: ['《工资支付暂行规定》第6条'],
    note: '因缺少工资清单而无法举证的实际欠付金额并入 5/4「禁止克扣与拖欠」, 不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '5',
    orderIndex: 6,
    kind: 'self-reported',
    formula:
      '假期工资差额敞口 = {affectedHeadcount} × {leaveWageGapCents} × {leaveMonths}(涉及人数 × 人均假期应发与实发工资差额 × 涉及假期月数; 依《劳动法》第51条, 工资应当以货币形式按月支付给劳动者本人, 病假/事假/产假/陪产假期间计发口径按当地规定与本企业制度核定)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'leaveWageGapCents', label: '人均假期应发与实发工资差额', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'leaveMonths', label: '涉及假期月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_leave_wage_gap',
    carrier: true,
    legalBasis: ['《劳动法》第51条', '《企业职工患病或非因工负伤医疗期规定》', '《女职工劳动保护特别规定》'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      leaveWageGapCents: { type: 'number', label: '人均假期应发与实发工资差额(分)', min: 0 },
      leaveMonths: { type: 'number', label: '涉及假期月数', min: 0 },
    },
    note: '基数来源: 企业自报(病假工资等地方计发标准由企业按当地规定填列); 女职工四期保护的整体合规由 7/5 承载。',
  },
  {
    module: 'labour',
    chapter: '5',
    orderIndex: 7,
    kind: 'self-reported',
    formula:
      '专项津贴欠付敞口 = {affectedHeadcount} × {allowanceMonthlyCents} × {unpaidMonths}(涉及人数 × 人均月度津贴标准 × 未支付月数; 依《防暑降温措施管理办法》, 高温津贴按岗位与当地标准发放, 停工停产期间工资按《工资支付暂行规定》第12条计发, 两者的标准与金额均由企业按当地规定自报)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'allowanceMonthlyCents', label: '人均月度津贴标准', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'unpaidMonths', label: '未支付月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_special_allowance',
    carrier: true,
    legalBasis: ['《职业病防治法》', '《防暑降温措施管理办法》', '《工资支付暂行规定》第12条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      allowanceMonthlyCents: { type: 'number', label: '人均月度津贴标准(分)', min: 0 },
      unpaidMonths: { type: 'number', label: '未支付月数', min: 0 },
    },
    note: '基数来源: 企业自报(地方津贴标准与停产停工期间工资计发口径由企业按当地规定填列, 平台不代填地方性数值)。',
  },

  // ============ 第六章 社会保险与福利 (定性项 3 条: 6/1、6/2 为定量项) ============
  {
    module: 'labour',
    chapter: '6',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '公积金欠缴敞口 = {affectedHeadcount} × {contributionBaseCents} × {employerRatio} × {unpaidMonths}(涉及人数 × 月缴存基数 × 单位缴存比例 × 未缴月数; 依《住房公积金管理条例》第15条, 单位应当按规定比例为职工缴存住房公积金, 缴存基数与比例由企业按当地公积金政策自报)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'contributionBaseCents', label: '月缴存基数', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'employerRatio', label: '单位缴存比例', unit: '比例', from: 'answer', scale: 1 },
      { key: 'unpaidMonths', label: '未缴月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'labour_housing_fund',
    carrier: true,
    legalBasis: ['《住房公积金管理条例》第15条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      contributionBaseCents: { type: 'number', label: '月缴存基数(分)', min: 0 },
      employerRatio: { type: 'number', label: '单位缴存比例(0~1)', min: 0, max: 1, step: 0.01 },
      unpaidMonths: { type: 'number', label: '未缴月数', min: 0 },
    },
    note: '基数来源: 企业自报(缴存基数与单位缴存比例按当地公积金政策填列, 平台不代填地方性数值)。',
  },
  {
    module: 'labour',
    chapter: '6',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《企业年金办法》, 判定式: 企业年金、补充医疗、雇主责任险、意外险等是否依法合规设立并与基本社会保险相衔接, 本项为福利制度合规, 未规定法定赔偿标准; 敞口按实际发生额计量(因制度瑕疵被责令整改、员工主张权利而实际发生的补缴/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_commercial_insurance',
    carrier: true,
    legalBasis: ['《企业年金办法》', '《保险法》'],
  },
  {
    module: 'labour',
    chapter: '6',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《社会保险法》第32条, 判定式: 劳动者离职或跨统筹地区流动时是否及时办理社保关系转移手续并出具证明, 本项为转移接续程序, 未规定法定赔偿标准; 敞口按实际发生额计量(因未办结转移导致劳动者无法享受待遇而实际发生的补缴/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_social_insurance_transfer',
    carrier: true,
    legalBasis: ['《劳动合同法》第50条', '《社会保险法》第32条'],
  },

  // ============ 第七章 劳动安全卫生与特殊保护 (7 项全部为定性项) ============
  {
    module: 'labour',
    chapter: '7',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第52-54条, 判定式: 劳动安全卫生设施是否符合国家标准或行业标准, 是否按规定进行建设项目「三同时」审查与验收, 本项为设施合规要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因设施不合规被责令整改、停业整顿或发生事故而实际发生的处罚/赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_safety_facilities',
    carrier: true,
    legalBasis: ['《劳动法》第52-54条', '《安全生产法》', '《职业病防治法》'],
  },
  {
    module: 'labour',
    chapter: '7',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第54条, 判定式: 是否根据岗位职业危害为劳动者提供符合标准的劳动防护用品并监督教育正确使用, 本项为防护用品配置义务, 未规定法定赔偿标准; 敞口按实际发生额计量(因未提供防护用品致职业健康损害而实际发生的赔偿/治疗费用), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_protective_equipment',
    carrier: true,
    legalBasis: ['《劳动法》第54条', '《职业病防治法》'],
  },
  {
    module: 'labour',
    chapter: '7',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第55条, 判定式: 新员工三级安全教育、转岗复工、特种作业人员持证(电工、焊工、登高架设、制冷、危化品等)是否落实, 本项为培训与持证要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因培训持证缺失被责令整改或发生事故而实际发生的处罚/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_safety_training',
    carrier: true,
    legalBasis: ['《劳动法》第55条', '《安全生产法》', '《特种作业人员安全技术培训考核管理规定》'],
  },
  {
    module: 'labour',
    chapter: '7',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《职业病防治法》第35、36条, 判定式: 存在职业病目录所列危害因素的岗位, 是否组织上岗前、在岗期间、离岗时职业健康检查并建档, 本项为健康检查义务, 未规定法定赔偿标准; 敞口按实际发生额计量(因未组织体检致职业病认定与工伤待遇争议而实际发生的赔偿/待遇差额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_occupational_health',
    carrier: true,
    legalBasis: ['《职业病防治法》第35、36条'],
  },
  {
    module: 'labour',
    chapter: '7',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第58-63条, 判定式: 是否落实经期、孕期、产期、哺乳期「四期」保护, 产假天数是否符合本地规定, 是否存在安排禁忌劳动行为, 本项为特殊保护禁止性规范, 未规定法定赔偿标准; 敞口按实际发生额计量(因安排禁忌劳动被责令改正、行政处罚或劳动者主张待遇差额而实际发生的罚款/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_maternity_protection',
    carrier: true,
    legalBasis: ['《劳动法》第58-63条', '《女职工劳动保护特别规定》'],
    note: '假期与生育期间的工资/津贴差额并入 5/6「假期工资与病假工资」, 不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '7',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第64、65条, 判定式: 招用年满16周岁未满18周岁的未成年工是否办理就业登记与体检、是否安排禁忌劳动, 本项为未成年工特殊保护义务, 未规定法定赔偿标准; 敞口按实际发生额计量(因违规用工被责令改正、责令退回并实际发生的工资/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_minor_worker',
    carrier: true,
    legalBasis: ['《劳动法》第64、65条', '《未成年工特殊保护规定》'],
  },
  {
    module: 'labour',
    chapter: '7',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第61、63条, 判定式: 是否对怀孕7个月以上及哺乳期女工安排夜班或延长工时, 本项为工时强度禁止性规范, 未规定法定赔偿标准; 敞口按实际发生额计量(因违规安排被责令改正并实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_working_intensity',
    carrier: true,
    legalBasis: ['《劳动法》第61、63条'],
    note: '相关加班工资由 4/4「加班工资支付」承载, 不重复计入总额。',
  },

  // ============ 第八章 劳动合同履行与变更 (5 项全部为定性项) ============
  {
    module: 'labour',
    chapter: '8',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第29、30条, 判定式: 是否按合同约定提供劳动条件、支付劳动报酬、缴纳社保, 是否存在违约情形, 本项为履行义务合规, 未规定法定赔偿标准; 敞口按实际发生额计量(因未按约履行引发争议并实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_performance_obligation',
    carrier: true,
    legalBasis: ['《劳动合同法》第29、30条'],
    note: '工资欠付金额由 5/4「禁止克扣与拖欠」承载, 社保补缴金额由 6/1「依法参保」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '8',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第35条, 判定式: 变更劳动合同是否采用书面形式并由双方协商一致, 岗位调整、薪资调整、工作地点变更时是否履行协商程序, 本项为变更程序要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因变更未经协商被认定无效并实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_contract_amendment',
    carrier: true,
    legalBasis: ['《劳动合同法》第35条'],
  },
  {
    module: 'labour',
    chapter: '8',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第40条第3项, 判定式: 因企业搬迁、岗位撤销、经营调整等客观情况发生重大变化时是否优先协商变更, 协商不成解除时是否支付经济补偿, 本项为程序与补偿义务认定, 未规定法定赔偿标准; 敞口按实际发生额计量(解除时依法实际支付的经济补偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_position_adjustment',
    carrier: true,
    legalBasis: ['《劳动合同法》第40条第3项', '《劳动合同法》第46条'],
    note: '解除时应付的经济补偿金额由 9/8「经济补偿计算」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '8',
    orderIndex: 4,
    kind: 'self-reported',
    formula:
      '单方降薪差额敞口 = {affectedHeadcount} × {wageCutCents} × {cutMonths}(涉及人数 × 人均被单方下调的月工资 × 降薪持续月数; 依《劳动合同法》第35条, 变更劳动合同应当采用书面形式并由双方协商一致, 单方降薪的差额应予补足)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'wageCutCents', label: '人均被下调月工资', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'cutMonths', label: '降薪持续月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_unilateral_wage_cut',
    carrier: true,
    legalBasis: ['《劳动合同法》第35条', '《工资支付暂行规定》'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      wageCutCents: { type: 'number', label: '人均被下调月工资(分)', min: 0 },
      cutMonths: { type: 'number', label: '降薪持续月数', min: 0 },
    },
    note: '基数来源: 企业自报; 仅对未经劳动者书面同意的单方降薪计量, 经协商一致或经绩效考核且制度程序健全的调整不计入。',
  },
  {
    module: 'labour',
    chapter: '8',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第4条, 判定式: 考勤记录是否完整、可溯、客观(电子打卡、签到、考勤系统日志), 是否作为计薪及纪律处分依据, 本项为记录管理要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因考勤无法举证致计薪争议而实际发生的工资差额/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_attendance_discipline',
    carrier: true,
    legalBasis: ['《劳动法》第4条', '《工资支付暂行规定》'],
    note: '考勤缺失导致无法核减的实际欠付金额并入 5/4「禁止克扣与拖欠」, 不重复计入总额。',
  },

  // ============ 第九章 劳动合同的解除与终止 (定性项 5 条: 9/1、9/3、9/6、9/7、9/10; 其余为定量项) ============
  {
    module: 'labour',
    chapter: '9',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第37条, 判定式: 劳动者提前三十日书面通知解除的程序是否清晰, 用人单位是否收到通知并办理交接, 本项为解除程序管理, 未规定法定赔偿标准; 敞口按实际发生额计量(因未妥善办理交接致争议并实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_employee_resignation',
    carrier: true,
    legalBasis: ['《劳动合同法》第37条'],
  },
  {
    module: 'labour',
    chapter: '9',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第39、43条, 判定式: 适用第39条过错性辞退时, 事实是否清楚、证据是否充分、是否事先告知工会、是否书面送达劳动者, 本项考的是「合法」辞退的成立要件与程序, 依法「不产生」经济补偿义务, 更不涉及第87条的违法解除赔偿; 敞口按实际发生额计量(因辞退要件或程序不成立被认定违法解除, 而实际发生的赔偿金/恢复劳动关系成本), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_fault_ground_dismissal',
    carrier: true,
    legalBasis: ['《劳动合同法》第39、43条'],
    note: '若第39条过错性辞退的要件或程序不成立, 该情形即转为违法解除, 其赔偿敞口按 9/9「违法解除/终止赔偿」的 2N 口径计量(《劳动合同法》第87条), 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '9',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第42条, 判定式: 是否存在职业病观察期、工伤医疗期内、女职工孕期产期哺乳期、连续工作满15年距退休不足5年等法定禁止解除情形, 本项为禁止性规范, 未规定法定赔偿标准; 敞口按实际发生额计量(因违法解除被判支付赔偿金、恢复劳动关系而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_protected_termination',
    carrier: true,
    legalBasis: ['《劳动合同法》第42条'],
    note: '违法解除赔偿金额由 9/9「违法解除/终止赔偿」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '9',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第44条, 判定式: 是否区分合同期满、劳动者享受基本养老保险待遇、达到法定退休年龄、用人单位破产、解散、被吊销等法定终止情形, 期满是否通知续签, 本项为终止情形认定, 未规定法定赔偿标准; 敞口按实际发生额计量(因终止情形认定错误而实际发生的经济补偿/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_termination_scenarios',
    carrier: true,
    legalBasis: ['《劳动合同法》第44条', '《劳动合同法实施条例》第21条'],
    note: '终止时的经济补偿金额由 9/8「经济补偿计算」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '9',
    orderIndex: 10,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第50条, 判定式: 解除或终止时是否出具离职证明并写明合同期限、起止时间、工作岗位、在本单位工作年限, 是否在15日内办理档案和社保转移手续, 本项为离职手续义务, 未规定法定赔偿标准; 敞口按实际发生额计量(因未出具离职证明导致劳动者无法入职新单位而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_exit_certificate',
    carrier: true,
    legalBasis: ['《劳动合同法》第50条', '《劳动合同法实施条例》第24条'],
  },

  // ============ 第十章 劳务派遣、非全日制与灵活用工 (6 项全部为定性项) ============
  {
    module: 'labour',
    chapter: '10',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第57条, 判定式: 合作方是否取得劳务派遣经营许可证、注册资本是否不低于200万元, 本项为合作方主体资质, 未规定法定赔偿标准; 敞口按实际发生额计量(因无资质派遣被责令改正、派遣行为被认定无效而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_dispatch_licence',
    carrier: true,
    legalBasis: ['《劳动合同法》第57条'],
  },
  {
    module: 'labour',
    chapter: '10',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第66条, 判定式: 派遣岗位是否限于临时性(不超过6个月)、辅助性、替代性「三性」岗位, 派遣用工比例是否不超过用工总量的10%, 本项为用工范围与比例限制, 未规定法定赔偿标准; 敞口按实际发生额计量(因超比例派遣被责令改正、相应岗位用工成本与赔偿而实际发生的费用/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_dispatch_scope',
    carrier: true,
    legalBasis: ['《劳动合同法》第66条', '《劳务派遣暂行规定》第4条'],
  },
  {
    module: 'labour',
    chapter: '10',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '被派遣劳动者同工同酬差额敞口 = {affectedHeadcount} × {dispatchEqualPayGapCents} × {dispatchGapMonths}(涉及被派遣人数 × 与同类劳动者相比的人均月工资差额 × 差额持续月数; 依《劳动合同法》第63条, 被派遣劳动者享有与用工单位同类劳动者同等的劳动报酬权利)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及被派遣人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'dispatchEqualPayGapCents', label: '人均月工资差额', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'dispatchGapMonths', label: '差额持续月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_equal_pay_gap',
    carrier: false,
    legalBasis: ['《劳动合同法》第63条', '《劳务派遣暂行规定》'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及被派遣人数', min: 0 },
      dispatchEqualPayGapCents: { type: 'number', label: '人均月工资差额(分)', min: 0 },
      dispatchGapMonths: { type: 'number', label: '差额持续月数', min: 0 },
    },
    note: '本项金额并入〈5/3 同工同酬〉, 不重复计入总额; 被派遣劳动者社保未足额补缴金额由 6/1「依法参保」承载。',
  },
  {
    module: 'labour',
    chapter: '10',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第92条, 判定式: 用人单位是否履行法定义务, 是否与派遣单位对劳动者损害承担连带赔偿责任, 是否对派遣单位进行合规审核, 本项为结果性连带责任, 未规定法定赔偿标准; 敞口按实际发生额计量(用工单位实际承担的对劳动者的赔偿金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_dispatch_joint_liability',
    carrier: true,
    legalBasis: ['《劳动合同法》第92条'],
  },
  {
    module: 'labour',
    chapter: '10',
    orderIndex: 5,
    kind: 'self-reported',
    formula:
      '非全日制报酬欠付敞口 = {affectedHeadcount} × {parttimeMonthlyPayCents} × {parttimeUnpaidMonths}(涉及非全日制人数 × 人均月度报酬 × 欠付月数; 依《劳动合同法》第68-72条, 非全日制用工劳动报酬结算周期最长不得超过十五日, 逾期未结算的按欠付计量)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及非全日制人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'parttimeMonthlyPayCents', label: '人均月度报酬', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'parttimeUnpaidMonths', label: '欠付月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_parttime_wage',
    carrier: true,
    legalBasis: ['《劳动合同法》第68-72条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及非全日制人数', min: 0 },
      parttimeMonthlyPayCents: { type: 'number', label: '人均月度报酬(分)', min: 0 },
      parttimeUnpaidMonths: { type: 'number', label: '欠付月数', min: 0 },
    },
    note: '基数来源: 企业自报; 非全日制用工与 5/4 全员欠薪为不同人群与不同结算周期, 单列敞口, 不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '10',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》, 判定式: 是否将劳动关系以「假外包、真派遣」或「假外包、真用工」方式规避用工责任, 是否实质构成事实劳动关系, 本项为用工形式定性识别, 未规定法定赔偿标准; 敞口按实际发生额计量(被认定存在事实劳动关系后实际补缴的社保差额、工资差额与赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_outsourcing_disguised',
    carrier: true,
    legalBasis: ['《劳动合同法》', '《关于确立劳动关系有关事项的通知》'],
    note: '事实劳动关系成立后的社保补缴金额由 6/1「依法参保」承载, 不重复计入总额。',
  },

  // ============ 第十一章 监督检查与争议应对 (6 项全部为定性项) ============
  {
    module: 'labour',
    chapter: '11',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第7、50条, 判定式: 是否建立劳动用工电子台账, 是否留存劳动合同、考勤、工资、加班、奖惩、培训、社保、个税等资料至少2年以上, 本项为档案留存要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因资料缺失在争议中无法举证而实际发生的败诉损失/补缴金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_records_retention',
    carrier: true,
    legalBasis: ['《劳动合同法》第7、50条', '《工资支付暂行规定》第6条'],
  },
  {
    module: 'labour',
    chapter: '11',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第85、86条, 判定式: 是否配合劳动行政部门、社保经办机构、公积金管理中心、应急管理、卫生健康等部门的检查与询问, 本项为配合义务, 未规定法定赔偿标准; 敞口按实际发生额计量(因不配合检查被处罚或加付赔偿金而实际发生的罚款), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_admin_inspection',
    carrier: true,
    legalBasis: ['《劳动法》第85、86条', '《劳动合同法》第73、74条'],
    note: '被责令加付赔偿金的部分由 11/3「加付赔偿金风险」承载, 不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '11',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '加付赔偿金敞口 = {unpaidAmountCents} × {addPayRatio}(劳动行政部门责令支付的劳动报酬/加班费/经济补偿应付未付金额 × 加付比例; 依《劳动合同法》第85条, 逾期不支付的按应付金额50%以上100%以下加付赔偿金, 实际适用比例由劳动行政部门认定)',
    terms: [
      { key: 'unpaidAmountCents', label: '责令支付的应付未付金额', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'addPayRatio', label: '加付比例', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'labour_admin_additional_compensation',
    carrier: true,
    legalBasis: ['《劳动合同法》第85条'],
    fields: {
      unpaidAmountCents: { type: 'number', label: '责令支付的应付未付金额(分)', min: 0 },
      addPayRatio: { type: 'number', label: '加付比例(0.5~1, 法定区间)', min: 0.5, max: 1, step: 0.05 },
    },
    note: '法定区间 50%~100% 出自《劳动合同法》第85条; 基数与比例来源: 企业自报(应付未付金额与 5/4 欠薪为同一笔款项, 本项只计加付部分, 不重复计入该笔本金)。',
  },
  {
    module: 'labour',
    chapter: '11',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动争议调解仲裁法》, 判定式: 是否设立劳动争议协商调解机制、工会是否参与, 是否及时处理12333、12345及信访转办事项, 本项为争议应对机制, 未规定法定赔偿标准; 敞口按实际发生额计量(因处置不及时致争议升级而实际发生的赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_dispute_mediation',
    carrier: true,
    legalBasis: ['《劳动争议调解仲裁法》', '《工会法》'],
  },
  {
    module: 'labour',
    chapter: '11',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动争议调解仲裁法》第27条, 判定式: 是否建立案件登记、时效预警、证据保管与应诉答辩制度以避免超过一年仲裁时效, 本项为时效管理程序, 未规定法定赔偿标准; 敞口按实际发生额计量(因时效抗辩成立致原本主张不能获支持而实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_arbitration_time_limit',
    carrier: true,
    legalBasis: ['《劳动争议调解仲裁法》第27条'],
  },
  {
    module: 'labour',
    chapter: '11',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》第50条, 判定式: 是否对欠薪、裁员、关停并转等场景建立应急预案与舆情管控机制, 本项为应急管理要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因群体性事件处置中实际支付的欠薪、经济补偿与处置费用), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_mass_incident',
    carrier: true,
    legalBasis: ['《保障农民工工资支付条例》', '《劳动合同法》第41条', '《劳动法》第50条'],
    note: '预案缺失导致的欠薪支付金额与 5/4 欠薪为同一笔, 不重复计入总额。',
  },

  // ============ 第十二章 个人信息保护与新型用工 (定性项 5 条: 12/1 为定量项) ============
  {
    module: 'labour',
    chapter: '12',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《个人信息保护法》, 判定式: 办公场所、视频监控、GPS定位、即时通讯记录等处理是否最小化并合理告知, 是否避免对员工私生活领域的不当监控, 本项为最小必要原则, 未规定法定赔偿标准; 敞口按实际发生额计量(因违规监控被责令改正、行政处罚或员工主张赔偿而实际发生的罚款/赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_monitoring_data',
    carrier: true,
    legalBasis: ['《个人信息保护法》', '《劳动合同法》第4条（规章制度）'],
    note: '个人信息违规的处罚与赔偿金额由 12/1「劳动者个人信息保护」承载, 本项不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '12',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '竞业限制补偿欠付敞口 = {affectedHeadcount} × {noncompeteMonthlyCents} × {unpaidMonths}(涉及竞业限制人数 × 约定的每月补偿金额 × 已到期未支付月数; 依《劳动合同法》第23、24条, 竞业限制对象范围、补偿按月支付与最长两年的期限要求, 本项计量对应未支付的补偿部分)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'noncompeteMonthlyCents', label: '约定竞业限制月补偿标准', unit: '元', from: 'answer', scale: 0.01 },
      { key: 'unpaidMonths', label: '补偿到期未支付月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'labour_noncompete_compensation',
    carrier: false,
    legalBasis: ['《劳动合同法》第23、24条', '《最高人民法院关于审理劳动争议案件适用法律问题的解释（一）》第36-38条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      noncompeteMonthlyCents: { type: 'number', label: '约定竞业限制月补偿标准(分)', min: 0 },
      unpaidMonths: { type: 'number', label: '补偿到期未支付月数', min: 0 },
    },
    note: '本项金额并入〈2/7 专项培训与竞业限制〉, 不重复计入总额(竞业限制补偿为同一笔欠付)。',
  },
  {
    module: 'labour',
    chapter: '12',
    orderIndex: 4,
    kind: 'statutory',
    formula:
      '服务期违约金法定上限 = {affectedHeadcount} × {trainingCostCents}(涉及人数 × 人均专项培训实际费用; 依《劳动合同法》第22条, 违约金不得超过用人单位为劳动者提供的培训费用, 约定超出部分不予支持, 法定上限系数为1)',
    terms: [
      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },
      { key: 'trainingCostCents', label: '人均专项培训实际费用', unit: '元', from: 'answer', scale: 0.01 },
    ],
    expr: 't0 * t1',
    exposureKey: 'labour_training_penalty_cap',
    carrier: true,
    legalBasis: ['《劳动合同法》第22条'],
    fields: {
      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },
      trainingCostCents: { type: 'number', label: '人均专项培训实际费用(分)', min: 0 },
    },
    note: '法定上限来自《劳动合同法》第22条(系数1, 超出部分不予支持); 基数来源: 企业自报(按培训费用凭证填列)。',
  },
  {
    module: 'labour',
    chapter: '12',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动法》与《关于维护新就业形态劳动者劳动保障权益的指导意见》, 判定式: 远程/混合办公是否明确工作时间、加班认定、考勤方式、工伤申报与费用承担, 是否将劳动者错误归类为「独立承包人」以逃避用工责任, 本项为用工形态认定, 未规定法定赔偿标准; 敞口按实际发生额计量(被认定存在劳动关系后实际补缴的社保差额、工资差额与赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_platform_remote_work',
    carrier: true,
    legalBasis: ['《劳动法》', '《劳动合同法》', '《关于维护新就业形态劳动者劳动保障权益的指导意见》'],
  },
  {
    module: 'labour',
    chapter: '12',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第1010条, 判定式: 是否建立预防、受理、调查、处理职场性骚扰与歧视的内部制度, 投诉渠道是否畅通, 相关行为是否及时处置, 本项为禁止性规范与内部管理制度要求, 未规定法定赔偿标准; 敞口按实际发生额计量(因性骚扰/歧视被主张的赔偿、精神损害抚慰金及行政责任), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'labour_anti_harassment',
    carrier: true,
    legalBasis: ['《妇女权益保障法》', '《民法典》第1010条', '《女职工劳动保护特别规定》'],
  },
];
