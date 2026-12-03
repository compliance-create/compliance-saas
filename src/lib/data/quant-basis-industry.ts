// =====================================================
// 行业专属风险 · 逐项「计算依据(量化公式)」登记表
// =====================================================
//
// 这个文件是什么:
//   行业专属清单(src/lib/data/labour-industry-items.ts)的 54 项全部是**定性项**
//   (统一挂 industry_qualitative), 报告里「量化影响」一栏只印得到一句定性说明,
//   客户看不到任何**可复算**的口径。本表给每一项配一条具体公式:
//     · statutory     法条本身写明金额倍数/上限 → 基数 × 法定系数
//     · self-reported 法条只规定义务、没有法定倍数, 但敞口能按「人数×金额×时长」计量
//                    → 基数由企业自报(报告标注「基数来源: 企业自报」)
//     · recognition   程序性/管理性/禁止性规范 → 不折算金额,
//                    但写清「判定式 + 敞口计量路径」(不折算金额 ≠ 没配公式)
//
// ⚠ 与主线另外几张表(劳动/合同/税务)的关系:
//   1) 稳定键不重叠: 本表 chapter 从 '13' 起(通用劳动项占 '1'~'12'),
//      键 = `${chapter}::${orderIndex}`。
//   2) exposureKey 一律加 `industry_` 前缀, 与通用劳动表的键**不同名**;
//      ⚠ 但**同一笔钱**可能同时被通用劳动项(ch1~12)与本表计量
//      (加班工资、社保补缴、未签合同二倍工资、工伤待遇四类最典型),
//      主线合并总额时必须做同源去重 —— 详见本表末尾的「敞口归口提示」。
//
// ⚠ 编制纪律:
//   · legalBasis **逐字**取自该项清单自身的 legalBasis, 不新增法条、不改写。
//   · formula 必须出现该项 legalBasis 里的**至少一条原文**(逐字一致)。
//   · 绝不编造数字: 地方最低工资、社保费率、加班倍数、津贴标准一律作为**基数**
//     让企业填; 公式里出现的固定系数(1.5/2/3、30日、1年等)**只来自该项法条原文**。
//   · 同一个 exposureKey 下**有且仅有一个** carrier=true(同一笔敞口只计一次)。
//     carrier=false 的项在 note 里写明「本项金额并入〈某项〉, 不重复计入总额」。
//
// ⚠ 基数口径约定:
//   · 金额单位统一**元**; 人数/时长/比例 scale=1(本表不使用以「分」存储的 key)。
//   · exposureAmount 的口径是**人均**涉及金额(公式里与人数相乘)。
//   · 一律不用 assumption 的 headcount/avgSalaryCents: 那两个是**全员**口径,
//     行业项的敞口落在**涉及人数**上, 用全员会严重高估。
// =====================================================

import type { QuantBasisEntry } from '../quant-basis-types';

/** 本表新增的数字输入字段定义(terms 里 from='answer' 的 key 与此一一对应) */
type FieldDef = NonNullable<QuantBasisEntry['fields']>[string];

const F: Record<string, FieldDef> = {
  affectedHeadcount: { type: 'number', label: '涉及人数(人)', min: 0, step: 1 },
  avgMonthlySalary: { type: 'number', label: '人均月工资(元)', min: 0 },
  months: { type: 'number', label: '涉及月数(月)', min: 0, step: 1 },
  monthlyOvertimeHours: { type: 'number', label: '月均加班小时数(小时/人·月)', min: 0 },
  exposureAmount: { type: 'number', label: '人均涉及金额(元)', min: 0 },
  avgHourlyRate: {
    type: 'number',
    label: '人均小时工资基数(元/小时)',
    min: 0,
    hint: '按企业实际执行的计薪基数填列(可由月工资按当地月计薪天数与日工作小时数折算)',
  },
  overtimePremiumMultiple: {
    type: 'number',
    label: '适用加班工资倍数(比例)',
    min: 0,
    hint: '按企业实际适用的加班工资倍数填列',
  },
  workdayOvertimeHours: { type: 'number', label: '月均工作日延长工时加班小时数(小时/人·月)', min: 0 },
  restDayOvertimeHours: { type: 'number', label: '月均休息日加班小时数(小时/人·月)', min: 0 },
  holidayOvertimeHours: { type: 'number', label: '月均法定节假日加班小时数(小时/人·月)', min: 0 },
  insuranceBase: { type: 'number', label: '参保缴费基数(元/人·月)', min: 0 },
  insuranceRate: { type: 'number', label: '参保单位费率(比例)', min: 0, hint: '按参保地现行费率填列' },
  injuryInsuranceRate: { type: 'number', label: '工伤保险费率(比例)', min: 0, hint: '按参保地现行标准填列' },
  injuryCaseCount: { type: 'number', label: '涉及工伤人数(人)', min: 0, step: 1 },
  avgInjuryCompensation: { type: 'number', label: '人均工伤待遇支出(元)', min: 0 },
  compensationYears: { type: 'number', label: '经济补偿年限(年)', min: 0 },
  noncompeteMonths: { type: 'number', label: '竞业限制期限(月)', min: 0, step: 1 },
  noncompeteMonthlyRatio: { type: 'number', label: '竞业限制月补偿比例(比例)', min: 0 },
  deductionRatio: { type: 'number', label: '工资扣减比例(比例)', min: 0 },
  heatAllowanceMonthly: { type: 'number', label: '月高温津贴标准(元/人·月)', min: 0, hint: '按省级规定填列' },
};

/**
 * 行业专属风险 · 逐项计算依据登记表(54 项)
 *
 * ⚠ 条目与 labour-industry-items.ts 的 54 项一一对应, 顺序按章节与章内序号排列。
 */
export const industryQuantBasis: QuantBasisEntry[] = [
  // ============ 第十三章 餐饮门店 · 用工形态与身份认定 ============
  {
    module: 'labour',
    chapter: '13',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《关于确立劳动关系有关事项的通知》第1条, 本项为钟点工/兼职/实习生的用工形态认定(是否构成劳动关系), 该条未规定法定赔偿标准; 敞口按实际发生额计量(因用工形态认定错误而实际发生的未签书面劳动合同二倍工资、社保补缴或解除赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_catering_labour_relation',
    carrier: true,
    legalBasis: ['《关于确立劳动关系有关事项的通知》第1条'],
    note: '判定式: 是否接受门店的排班与考勤管理、是否按门店规章接受考核、报酬由门店还是第三方支付; 满足从属性特征的按劳动关系处理。敞口计量路径: 认定错误后**实际发生**的二倍工资/社保补缴/赔偿金按实际发生额计入, 不按人数×工资估算。',
  },
  {
    module: 'labour',
    chapter: '13',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《关于确立劳动关系有关事项的通知》与《劳动合同法》, 本项为灵活用工平台人员的现场管理与责任边界划分(排班指挥、考勤、安全培训与事故处置主体), 上述法条未规定可乘的金额标准; 敞口按实际发生额计量(平台人员被认定为门店员工或事故由门店承担后实际发生的赔偿与费用), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_catering_labour_relation',
    carrier: false,
    legalBasis: ['《关于确立劳动关系有关事项的通知》', '《劳动合同法》'],
    note: '本项金额并入 13-1〈钟点工/兼职/实习生的用工形式认定〉, 不重复计入总额。判定式: 门店是否对平台人员实际行使排班指挥与考勤考核权; 实际行使管理权的即存在被认定为劳动关系的���础。',
  },
  {
    module: 'labour',
    chapter: '13',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《职业学校学生实习管理规定》, 本项为实习生的岗位限制与加班夜班禁令(不得安排与所学专业无关岗位、不得安排夜班与超时长加班、应支付实习报酬并办妥实习协议与备案), 该规定未规定可乘的金额标准; 敞口按实际发生额计量(因违规安排实习生加班或无薪顶岗而实际被追索的加班工资、赔偿及实习协议整改支出), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_catering_internship',
    carrier: true,
    legalBasis: ['《职业学校学生实习管理规定》'],
    note: '判定式: 是否安排在校生从事与所学专业无关岗位、是否安排夜班或超时长加班、是否约定并支付实习报酬、是否办妥学校要求的实习协议与备案。敞口计量路径: 按违规用工实际被追索的金额计入。',
  },

  // ============ 第十四章 餐饮门店 · 排班工时与加班计薪 ============
  {
    module: 'labour',
    chapter: '14',
    orderIndex: 1,
    kind: 'self-reported',
    formula:
      '加班工资敞口 = {affectedHeadcount} × {monthlyOvertimeHours} × {avgHourlyRate} × {overtimePremiumMultiple} —— 营业时段超出标准工时且未取得加班审批的部分, 按《劳动法》第36条的标准工时口径与《劳动法》第41条的延长工作时间上限核定后折算; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'monthlyOvertimeHours', label: '月均加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'avgHourlyRate', label: '人均小时工资基数', unit: '元', from: 'answer', scale: 1 },
      { key: 'overtimePremiumMultiple', label: '适用加班工资倍数', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_catering_overtime_workday',
    carrier: true,
    legalBasis: ['《劳动法》第36条', '《劳动法》第41条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      monthlyOvertimeHours: F.monthlyOvertimeHours,
      avgHourlyRate: F.avgHourlyRate,
      overtimePremiumMultiple: F.overtimePremiumMultiple,
    },
    note: '基数来源: 企业自报。加班工资倍数按企业实际适用口径填列; 本项只核算**超出标准工时且未取得加班审批**的部分。14-3〈夜班、连续在岗天数与休息安排的强制底线〉的延长工作时间加班工资并入本项。',
  },
  {
    module: 'labour',
    chapter: '14',
    orderIndex: 2,
    kind: 'statutory',
    formula:
      '休息日与法定节假日加班工资敞口 = {affectedHeadcount} × ({restDayOvertimeHours} × 2 + {holidayOvertimeHours} × 3) × {avgHourlyRate} —— 休息日加班按不低于工资200%、法定休假日加班按不低于工资300%计发(依《劳动法》第44条); 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'restDayOvertimeHours', label: '月均休息日加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'holidayOvertimeHours', label: '月均法定节假日加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'avgHourlyRate', label: '人均小时工资基数', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * (t1 * 2 + t2 * 3) * t3',
    exposureKey: 'industry_catering_overtime_rest_holiday',
    carrier: true,
    legalBasis: ['《劳动法》第44条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      restDayOvertimeHours: F.restDayOvertimeHours,
      holidayOvertimeHours: F.holidayOvertimeHours,
      avgHourlyRate: F.avgHourlyRate,
    },
    note: '200%/300% 是《劳动法》第44条写明的**法定系数**, 不是估算值; 本式按该标准计算应付加班工资, 企业已通过正常工资或补休支付的部分填列时相应扣减。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '14',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '休息安排不达底线产生的加班工资敞口 = {affectedHeadcount} × {monthlyOvertimeHours} × {avgHourlyRate} × {overtimePremiumMultiple} —— 未保证每日必要休息与每周休息日、连续在岗超限而形成的延长工作时间, 按《劳动法》第38条先行判定为加班后折算; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'monthlyOvertimeHours', label: '月均加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'avgHourlyRate', label: '人均小时工资基数', unit: '元', from: 'answer', scale: 1 },
      { key: 'overtimePremiumMultiple', label: '适用加班工资倍数', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_catering_overtime_workday',
    carrier: false,
    legalBasis: ['《劳动法》第38条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      monthlyOvertimeHours: F.monthlyOvertimeHours,
      avgHourlyRate: F.avgHourlyRate,
      overtimePremiumMultiple: F.overtimePremiumMultiple,
    },
    note: '本项金额并入 14-1〈营业时段跨越标准工时时的加班认定与审批〉, 不重复计入总额。判定式: 是否存在未安排每周休息日、连续在岗天数与延长工作时间超限的排班; 成立时其延长工作时间部分与 14-1 属同一笔加班工资。',
  },

  // ============ 第十五章 餐饮门店 · 健康证与食品安全岗位管理 ============
  {
    module: 'labour',
    chapter: '15',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《食品安全法》, 本项为接触直接入口食品从业人员的健康证明管理(持证上岗、有效期、换岗重办、证件到期提醒), 该法未就健康证明设定可乘的金额标准; 敞口按实际发生额计量(因无证上岗被实际处以的罚款、责令停业损失或食品安全事故赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_catering_health_cert',
    carrier: true,
    legalBasis: ['《食品安全法》'],
    note: '判定式: 接触直接入口食品的岗位人员是否持有效健康证明、证件是否在有效期内、是否与岗位对应可查到具体人。敞口计量路径: 以实际被处罚、被停业或被索赔的金额计量。',
  },
  {
    module: 'labour',
    chapter: '15',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《食品安全法》, 本项为食品安全培训与岗位责任落实到人(培训与考核记录、每日检查责任人、问题整改复核、新上岗人员先培训后上岗), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因记录缺失或责任未落实而实际发生的食品安全事故赔偿与监管处罚), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_catering_food_safety_training',
    carrier: true,
    legalBasis: ['《食品安全法》'],
    note: '判定式: 是否留存培训与考核记录、每日检查是否明确到具体责任人、问题是否有整改复核记录、新上岗人员是否先培训后上岗。敞口计量路径: 以实际发生的处罚、事故赔偿或整改支出计量。',
  },

  // ============ 第十六章 商贸零售 · 促销用工与身份认定 ============
  {
    module: 'labour',
    chapter: '16',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《关于确立劳动关系有关事项的通知》第1条, 本项为大促临时促销员的用工形式认定(由谁招募、谁排班考勤、谁支付报酬), 该条未规定法定赔偿标准; 敞口按实际发生额计量(因认定错误而实际发生的未签书面劳动合同二倍工资、社保补缴或欠薪), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_retail_labour_relation',
    carrier: true,
    legalBasis: ['《关于确立劳动关系有关事项的通知》第1条'],
    note: '判定式: 招募主体、排班考勤主体与报酬支付主体是否同为一家; 同一家即按劳动关系处理。敞口计量路径: 以认定错误后实际发生的二倍工资、社保补缴与欠薪金额计量。',
  },
  {
    module: 'labour',
    chapter: '16',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《关于确立劳动关系有关事项的通知》与《工伤保险条例》, 本项为第三方促销外包的指挥权与责任边界(是否接受本店日常指挥与考核、工伤与欠薪责任如何划分), 上述法条未规定可乘的金额标准; 敞口按实际发生额计量(外包人员被认定为本店员工后实际发生的工资社保差额, 以及实际发生的工伤待遇支付), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_retail_labour_relation',
    carrier: false,
    legalBasis: ['《关于确立劳动关系有关事项的通知》', '《工伤保险条例》'],
    note: '本项金额并入 16-1〈大促临时促销员的身份认定与用工形式〉, 不重复计入总额。判定式: 外包促销人员是否接受本店日常指挥与考核; 工伤待遇部分按实际发生的待遇支出计量。',
  },
  {
    module: 'labour',
    chapter: '16',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《安全生产法》, 本项为无人店/自助收银的岗位设置与值守责任(值守巡检人员安排、设备故障与顾客受伤处置记录、现金短少责任划分、夜间安保与应急), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因值守缺位而实际发生的顾客赔偿、现金短少损失与安全事故处置支出), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_retail_safety_duty',
    carrier: true,
    legalBasis: ['《安全生产法》'],
    note: '判定式: 夜间无人时段是否有值守与巡检安排、岗位职责与交接班是否留痕、现金盘点记录是否完整。敞口计量路径: 以实际发生的赔偿与损失金额计量。',
  },
  {
    module: 'labour',
    chapter: '16',
    orderIndex: 4,
    kind: 'statutory',
    formula:
      '大促期间加班工资敞口 = {affectedHeadcount} × ({workdayOvertimeHours} × 1.5 + {restDayOvertimeHours} × 2 + {holidayOvertimeHours} × 3) × {avgHourlyRate} —— 超出《劳动法》第41条延长工作时间上限(或未经审批)的加班, 按《劳动法》第44条分别以不低于工资150%、200%、300%计发; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'workdayOvertimeHours', label: '月均工作日延长工时加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'restDayOvertimeHours', label: '月均休息日加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'holidayOvertimeHours', label: '月均法定节假日加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'avgHourlyRate', label: '人均小时工资基数', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * (t1 * 1.5 + t2 * 2 + t3 * 3) * t4',
    exposureKey: 'industry_retail_overtime_wage',
    carrier: true,
    legalBasis: ['《劳动法》第41条', '《劳动法》第44条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      workdayOvertimeHours: F.workdayOvertimeHours,
      restDayOvertimeHours: F.restDayOvertimeHours,
      holidayOvertimeHours: F.holidayOvertimeHours,
      avgHourlyRate: F.avgHourlyRate,
    },
    note: '150%/200%/300% 是《劳动法》第44条写明的**法定系数**, 不是估算值; 企业已支付或已安排补休的部分填列时相应扣减。基数来源: 企业自报。17-1〈商场营业时间与员工排班时长的匹配〉的测算并入本项。',
  },

  // ============ 第十七章 商贸零售 · 营业安排与门店合同 ============
  {
    module: 'labour',
    chapter: '17',
    orderIndex: 1,
    kind: 'self-reported',
    formula:
      '排班超时产生的加班工资敞口 = {affectedHeadcount} × {monthlyOvertimeHours} × {avgHourlyRate} × {overtimePremiumMultiple} —— 商场统一营业时间下长期超时排班的超出部分, 按《劳动法》第36条的标准工时口径核定后折算; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'monthlyOvertimeHours', label: '月均加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'avgHourlyRate', label: '人均小时工资基数', unit: '元', from: 'answer', scale: 1 },
      { key: 'overtimePremiumMultiple', label: '适用加班工资倍数', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_retail_overtime_wage',
    carrier: false,
    legalBasis: ['《劳动法》第36条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      monthlyOvertimeHours: F.monthlyOvertimeHours,
      avgHourlyRate: F.avgHourlyRate,
      overtimePremiumMultiple: F.overtimePremiumMultiple,
    },
    note: '本项金额并入 16-4〈大促期间临时用工的工时与加班上限〉, 不重复计入总额。判定式: 各岗位实际排班时长是否长期超出标准工时、休息日是否集中在少数员工; 成立时与 16-4 属同一笔零售加班工资敞口。',
  },
  {
    module: 'labour',
    chapter: '17',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》, 本项为门店租赁/商场扣点合同中的代扣代缴与用工责任条款审核(社保与个税的代扣代缴方式、扣点的人工成本口径、用工责任是否被转嫁给商场或租赁方、代扣金额与实际应发工资是否可核对), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因条款无效或责任转嫁无效而实际发生的社保补缴、个税补缴与追偿损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_retail_store_contract_clause',
    carrier: true,
    legalBasis: ['《劳动合同法》'],
    note: '判定式: 合同是否把用工责任转嫁给商场或租赁方、代扣代缴是否有明确方式与可核对的数据。敞口计量路径: 以实际补缴金额与被追偿损失计量。',
  },
  {
    module: 'labour',
    chapter: '17',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '撤柜/闭店解除的经济补偿敞口 = {affectedHeadcount} × {avgMonthlySalary} × {compensationYears} —— 依《劳动合同法》第40条解除劳动合同并依《劳动合同法》第46条、第47条支付经济补偿, 每满一年支付一个月工资; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgMonthlySalary', label: '人均月工资', unit: '元', from: 'answer', scale: 1 },
      { key: 'compensationYears', label: '经济补偿年限', unit: '年', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'industry_retail_closure_redundancy',
    carrier: true,
    legalBasis: ['《劳动合同法》第40条', '《劳动合同法》第46条', '《劳动合同法》第47条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      avgMonthlySalary: F.avgMonthlySalary,
      compensationYears: F.compensationYears,
    },
    note: '本式按《劳动合同法》第47条的经济补偿标准计算(每满一年支付一个月工资), 属于法定计算口径而非估算; 补偿年限不足一年的按实际折算填列。基数来源: 企业自报。',
  },

  // ============ 第十八章 商贸零售 · 赊账与代销边界 ============
  {
    module: 'labour',
    chapter: '18',
    orderIndex: 1,
    kind: 'self-reported',
    formula:
      '员工代收垫付与越权赊账敞口 = {affectedHeadcount} × {exposureAmount} —— 依《工资支付暂行规定》, 工资不得克扣, 员工无书面授权代收垫付或越权赊账形成的现金短少与坏账由门店实际承担, 按涉及人数与人均实际涉及金额计量; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'exposureAmount', label: '人均涉及金额', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'industry_retail_advance_payment',
    carrier: true,
    legalBasis: ['《工资支付暂行规定》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      exposureAmount: F.exposureAmount,
    },
    note: '{exposureAmount} 按每名员工实际代收、垫付或越权赊账的金额填列(与人数相乘得总额)。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '18',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《关于确立劳动关系有关事项的通知》第1条与《劳动合同法》, 本项为厂商驻店人员的身份认定与结算方式(是否接受本店排班与考核、代销费/场地费与工资的区分), 上述法条未规定可乘的金额标准; 敞口按实际发生额计量(被认定为劳动关系后实际发生的二倍工资、社保补缴与欠薪), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_retail_labour_relation',
    carrier: false,
    legalBasis: ['《关于确立劳动关系有关事项的通知》第1条', '《劳动合同法》'],
    note: '本项金额并入 16-1〈大促临时促销员的身份认定与用工形式〉, 不重复计入总额。判定式: 是否由厂商发薪却按本店排班与考核; 满足从属性特征的按劳动关系处理。',
  },

  // ============ 第十九章 专业服务 · 合伙人、顾问与自由职业者 ============
  {
    module: 'labour',
    chapter: '19',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》与《劳动合同法》, 本项为出资合伙人与劳动者的身份区分与债务责任(是否参与日常劳动并接受内部管理、合伙协议是否写明对外债务分担、退伙结算与出资处理是否明确), 上述法条未规定可乘的金额标准; 敞口按实际发生额计量(被认定为劳动关系后实际发生的未签书面劳动合同二倍工资、社保补缴与经济补偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_service_labour_relation',
    carrier: true,
    legalBasis: ['《民法典》', '《劳动合同法》'],
    note: '判定式: 出资人是否参与日常劳动并接受内部管理、是否同时签署劳动合同; 参与日常劳动并接受管理的按劳动者认定。敞口计量路径: 以认定后实际发生的二倍工资、社保补缴与补偿金额计量。',
  },
  {
    module: 'labour',
    chapter: '19',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《关于确立劳动关系有关事项的通知》第1条, 本项为顾问/自由职业者的从属性认定(是否接受指令并纳入内部流程、是否纳入考勤或考核体系、服务费结算是否与工时挂钩、报酬是否按期固定支付), 该条未规定法定赔偿标准; 敞口按实际发生额计量(认定成立后实际发生的二倍工资、社保补缴与欠薪), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_service_labour_relation',
    carrier: false,
    legalBasis: ['《关于确立劳动关系有关事项的通知》第1条'],
    note: '本项金额并入 19-1〈出资合伙人与劳动者的身份区分与债务责任〉, 不重复计入总额。判定式: 是否接受机构指令、纳入考勤考核、工作成果由机构对外交付并署名。',
  },
  {
    module: 'labour',
    chapter: '19',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》, 本项为顾问费/项目服务费的结算证据与交付验收留痕(书面承揽或服务协议、交付物验收记录、付款凭证与工作量依据的对应、发票金额与结算金额的一致性、能证明实际投入工时的原始记录), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因结算证据缺失而在争议中实际被追索的顾问费/服务费与赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_service_fee_evidence',
    carrier: true,
    legalBasis: ['《劳动合同法》'],
    note: '判定式: 是否有书面承揽或服务协议、交付物是否有验收记录、付款凭证能否对应到工作量依据。敞口计量路径: 以争议中实际被追索的金额计量。',
  },

  // ============ 第二十章 专业服务 · 保密、竞业与成果归属 ============
  {
    module: 'labour',
    chapter: '20',
    orderIndex: 1,
    kind: 'self-reported',
    formula:
      '竞业限制补偿敞口 = {affectedHeadcount} × {avgMonthlySalary} × {noncompeteMonths} × {noncompeteMonthlyRatio} —— 依《劳动合同法》第23条按月支付竞业限制经济补偿, 补偿标准与期限由企业按实际约定填列, 期限不得超过《劳动合同法》第24条限定的范围; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgMonthlySalary', label: '人均月工资', unit: '元', from: 'answer', scale: 1 },
      { key: 'noncompeteMonths', label: '竞业限制期限', unit: '月', from: 'answer', scale: 1 },
      { key: 'noncompeteMonthlyRatio', label: '竞业限制月补偿比例', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_service_noncompete',
    carrier: true,
    legalBasis: ['《劳动合同法》第23条', '《劳动合同法》第24条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      avgMonthlySalary: F.avgMonthlySalary,
      noncompeteMonths: F.noncompeteMonths,
      noncompeteMonthlyRatio: F.noncompeteMonthlyRatio,
    },
    note: '补偿比例与期限由企业按实际约定填列; 《劳动合同法》第24条限定竞业限制期限不超过2年, 期限基数不得填超。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '20',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》第23条与《反不正当竞争法》第10条, 本项为保密协议的范围、期限与违约责任审核(保密信息是否具体列举、是否覆盖客户名单与项目底稿与模板库、保密期限是否明确、违约责任条款是否可实际执行), 上述法条未规定可乘的金额标准; 敞口按实际发生额计量(因保密义务约定无效或违约责任不可执行而实际发生的泄密损失赔偿与违约金被调减后的差额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_service_confidentiality',
    carrier: true,
    legalBasis: ['《劳动合同法》第23条', '《反不正当竞争法》第10条'],
    note: '判定式: 保密信息是否具体列举而非笼统表述、期限是否明确、违约责任是否有可执行的标准。敞口计量路径: 以实际发生的泄密赔偿与违约金差额计量。',
  },
  {
    module: 'labour',
    chapter: '20',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《著作权法》, 本项为客户名单、模板与交付源文件的权属约定(职务作品与外包交付物权属是否书面明确、第三方素材是否另有约定、离职或退伙时源文件与工作账号的交接义务、成果署名与使用范围), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因权属约定不明而实际发生的侵权赔偿、维权费用与项目返工损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_service_ip_ownership',
    carrier: true,
    legalBasis: ['《著作权法》'],
    note: '判定式: 权属条款是否书面明确、第三方素材是否有单独授权、离职退伙交接义务是否写明。敞口计量路径: 以实际发生的侵权赔偿与返工损失计量。',
  },
  {
    module: 'labour',
    chapter: '20',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳动合同法》, 本项为离职/退伙交接清单与留痕(交接清单是否书面化并由双方签字、交接内容是否覆盖资料与账号与印章与客户、交接完成时间与责任终止时点是否可证明、是否存在未完成交接即离职), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因未完成交接而实际发生的资料与账号损失、客户流失损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_service_handover',
    carrier: true,
    legalBasis: ['《劳动合同法》'],
    note: '判定式: 交接清单是否书面签字、交接内容是否覆盖资料账号印章客户、责任终止时点是否有证据。敞口计量路径: 以实际发生的损失金额计量。',
  },
  {
    module: 'labour',
    chapter: '20',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《反不正当竞争法》, 本项为同一客户/同一赛道对手的利益冲突披露与隔离(是否有书面的利益冲突申报与回避机制、同一客户由多个团队对接时由谁协调、顾问同时服务同赛道对手是否披露、保密信息在团队之间如何隔离), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因利益冲突未披露而实际发生的商业秘密泄露赔偿与客户索赔), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_service_conflict_disclosure',
    carrier: true,
    legalBasis: ['《反不正当竞争法》'],
    note: '判定式: 是否存在书面的申报与回避机制、跨团队对接是否有人协调、保密信息是否有隔离措施。敞口计量路径: 以实际发生的泄露赔偿与索赔金额计量。',
  },

  // ============ 第二十一章 科技互联网 · 灵活用工与外包边界 ============
  {
    module: 'labour',
    chapter: '21',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《关于确立劳动关系有关事项的通知》第4条与《工伤保险条例》, 本项为外包团队的现场指挥权与工伤责任划分(是否接受本方现场指挥与排班、事故由谁组织救援并承担费用、合同是否约定工伤责任与保险要求、是否核验承包方为作业人员投保), 上述法条未规定可乘的金额标准; 敞口按实际发生额计量(外包人员被认定为本方员工或事故由本方承担后实际发生的赔偿、救援费用与工伤待遇支付), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_tech_outsourcing_liability',
    carrier: true,
    legalBasis: ['《关于确立劳动关系有关事项的通知》第4条', '《工伤保险条例》'],
    note: '判定式: 现场指挥与排班是否由本方行使、承包方是否为作业人员投保是否核验。敞口计量路径: 以事故后实际发生的赔偿与费用计量。',
  },
  {
    module: 'labour',
    chapter: '21',
    orderIndex: 2,
    kind: 'self-reported',
    formula:
      '平台人员报酬个税代扣敞口 = {affectedHeadcount} × {exposureAmount} —— 依《个人所得税法》, 支付报酬的个人由支付方代扣代缴个人所得税; 未代扣或少扣导致补缴的税款与被实际加收的滞纳金、罚款由企业承担, 按涉及人数与人均实际涉及金额计量; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'exposureAmount', label: '人均涉及金额', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'industry_tech_platform_tax_withholding',
    carrier: true,
    legalBasis: ['《个人所得税法》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      exposureAmount: F.exposureAmount,
    },
    note: '{exposureAmount} 按每名平台人员实际被追缴的税款与滞纳金、罚款金额填列(与人数相乘得总额)。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '21',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '灵活用工参保地与缴费基数口径的社保补缴敞口 = {affectedHeadcount} × {insuranceBase} × {insuranceRate} × {months} —— 依《社会保险法》, 未在用工所在地依法参保或未按实际工资口径申报缴费基数的, 需按参保地现行口径补缴; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'insuranceBase', label: '参保缴费基数', unit: '元', from: 'answer', scale: 1 },
      { key: 'insuranceRate', label: '参保单位费率', unit: '比例', from: 'answer', scale: 1 },
      { key: 'months', label: '涉及月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_tech_social_insurance',
    carrier: true,
    legalBasis: ['《社会保险法》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      insuranceBase: F.insuranceBase,
      insuranceRate: F.insuranceRate,
      months: F.months,
    },
    note: '缴费基数与单位费率由企业按参保地现行口径填列, 各地不同, 本表不预设任何费率。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '21',
    orderIndex: 4,
    kind: 'self-reported',
    formula:
      '远程与混合办公加班工资敞口 = {affectedHeadcount} × {monthlyOvertimeHours} × {avgHourlyRate} × {overtimePremiumMultiple} —— 居家或远程期间发生并经认定的加班, 按《劳动法》第36条的标准工时口径与《劳动法》第41条的延长工作时间上限核定后折算; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'monthlyOvertimeHours', label: '月均加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'avgHourlyRate', label: '人均小时工资基数', unit: '元', from: 'answer', scale: 1 },
      { key: 'overtimePremiumMultiple', label: '适用加班工资倍数', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_tech_overtime_wage',
    carrier: true,
    legalBasis: ['《劳动法》第36条', '《劳动法》第41条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      monthlyOvertimeHours: F.monthlyOvertimeHours,
      avgHourlyRate: F.avgHourlyRate,
      overtimePremiumMultiple: F.overtimePremiumMultiple,
    },
    note: '基数来源: 企业自报。加班认定以工时记录与审批留痕为前提, 无留痕的时长不计入本式。',
  },

  // ============ 第二十二章 科技互联网 · 竞业、知识产权与股权 ============
  {
    module: 'labour',
    chapter: '22',
    orderIndex: 1,
    kind: 'self-reported',
    formula:
      '竞业限制补偿敞口 = {affectedHeadcount} × {avgMonthlySalary} × {noncompeteMonths} × {noncompeteMonthlyRatio} —— 依《劳动合同法》第23条按月支付竞业限制经济补偿, 补偿标准与期限由企业按实际约定填列, 期限不得超过《劳动合同法》第24条限定的范围; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgMonthlySalary', label: '人均月工资', unit: '元', from: 'answer', scale: 1 },
      { key: 'noncompeteMonths', label: '竞业限制期限', unit: '月', from: 'answer', scale: 1 },
      { key: 'noncompeteMonthlyRatio', label: '竞业限制月补偿比例', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_tech_noncompete',
    carrier: true,
    legalBasis: ['《劳动合同法》第23条', '《劳动合同法》第24条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      avgMonthlySalary: F.avgMonthlySalary,
      noncompeteMonths: F.noncompeteMonths,
      noncompeteMonthlyRatio: F.noncompeteMonthlyRatio,
    },
    note: '补偿比例与期限由企业按实际约定填列; 《劳动合同法》第24条限定竞业限制期限不超过2年, 期限基数不得填超。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '22',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《著作权法》与《专利法》, 本项为职务作品、职务发明的权属约定(劳动合同与保密协议是否写明代码与设计稿与发明成果的归属、使用个人设备与个人账号开发时的归属是否另行约定、离职后成果交付与配合办理手续的义务、创作过程与版本记录是否保留), 上述法条未规定可乘的金额标准; 敞口按实际发生额计量(因权属约定不明而实际发生的侵权赔偿、专利权属争议费用与研发成果流失损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_tech_ip_ownership',
    carrier: true,
    legalBasis: ['《著作权法》', '《专利法》'],
    note: '判定式: 归属条款是否书面写明、个人开发情形是否另行约定、离职后配合办理义务是否约定。敞口计量路径: 以实际发生的赔偿与争议费用计量。',
  },
  {
    module: 'labour',
    chapter: '22',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《著作权法》, 本项为开源组件与第三方素材的授权合规与台账(是否建立台账、许可证类型是否与商业使用方式匹配、是否记录版本与来源、许可证变更后是否重新评估、引入前是否经审核并留痕), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因许可证违约而实际被主张的赔偿、组件下架与替换成本及开源合规整改支出), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_tech_open_source',
    carrier: true,
    legalBasis: ['《著作权法》'],
    note: '判定式: 是否有台账、许可证与商业使用方式是否匹配、引入前是否审核留痕。敞口计量路径: 以实际被主张的赔偿与整改支出计量。',
  },
  {
    module: 'labour',
    chapter: '22',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《公司法》, 本项为股权激励的授予、成熟、离职回购条款审核(授予条件与成熟节奏是否写明、离职时的回购价格与流程是否按公司实际情况约定、回购价款的支付安排是否明确、激励文件是否履行内部决策程序), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因激励文件未履行内部决策程序或回购安排无支付能力而实际发生的纠纷赔偿与激励价值贬损), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_tech_equity_incentive',
    carrier: true,
    legalBasis: ['《公司法》'],
    note: '判定式: 授予与成熟节奏是否写明、回购价格与支付安排是否明确、是否履行内部决策程序。敞口计量路径: 以实际发生的纠纷赔偿与价值贬损计量。',
  },

  // ============ 第二十三章 建筑劳务 · 分包、挂靠与用工主体责任 ============
  {
    module: 'labour',
    chapter: '23',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《关于确立劳动关系有关事项的通知》第4条, 本项为违法转包/分包给无资质主体时的用工主体责任(承包主体是否具备用工主体资格、事故时由谁承担工伤保险责任、合同是否明确各方责任边界、实际施工人与合同约定是否一致), 该条未规定法定赔偿标准; 敞口按实际发生额计量(因承担用工主体责任而实际发生的劳动报酬支付、工伤保险赔偿与诉讼费用), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_construction_employer_liability',
    carrier: false,
    legalBasis: ['《关于确立劳动关系有关事项的通知》第4条'],
    note: '本项金额并入 23-2〈用工主体责任的边界〉, 不重复计入总额。判定式: 是否存在转包、违法分包或挂靠; 承包主体是否具备用工主体资格。',
  },
  {
    module: 'labour',
    chapter: '23',
    orderIndex: 2,
    kind: 'self-reported',
    formula:
      '用工主体责任项下的劳动报酬支付敞口 = {affectedHeadcount} × {avgMonthlySalary} × {months} —— 依《关于确立劳动关系有关事项的通知》与《工伤保险条例》, 用工主体责任包含支付劳动报酬与承担工伤保险赔偿两项, 本式计量其中的劳动报酬部分; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgMonthlySalary', label: '人均月工资', unit: '元', from: 'answer', scale: 1 },
      { key: 'months', label: '未付月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'industry_construction_employer_liability',
    carrier: true,
    legalBasis: ['《关于确立劳动关系有关事项的通知》', '《工伤保险条例》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      avgMonthlySalary: F.avgMonthlySalary,
      months: F.months,
    },
    note: '基数来源: 企业自报。工伤保险赔偿部分属另一笔款项, 按 23-5〈工伤认定不以存在劳动关系为前提〉与 24-1〈工伤保险项目参保的办理与覆盖范围〉的口径单独计量。',
  },
  {
    module: 'labour',
    chapter: '23',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《建筑法》, 本项为分包对象资质审核与留痕(分包前是否核验资质证书与安全生产许可证、是否核对项目负责人与特种作业人员配备、审核记录与核验资料是否留档、资质到期后是否重新审核), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因分包给无资质主体而实际发生的行政处罚、工程款损失与连带赔偿责任), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_construction_qualification',
    carrier: true,
    legalBasis: ['《建筑法》'],
    note: '判定式: 分包前是否核验资质与安全生产许可证、审核记录是否留档、到期后是否重新审核。敞口计量路径: 以实际发生的处罚与连带赔偿计量。',
  },
  {
    module: 'labour',
    chapter: '23',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《建筑法》, 本项为挂靠经营与出借资质的行政与民事责任(是否存在以出借资质方式承揽工程、实际组织施工的人是否具备相应资质、项目印章与账户管理是否与实际施工人脱钩、发现挂靠后是否停止合作并留存证据), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因挂靠被查处或合同无效而实际发生的罚款、工程款损失与赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_construction_affiliation',
    carrier: true,
    legalBasis: ['《建筑法》'],
    note: '判定式: 是否存在出借资质承揽工程、印章与账户是否与实际施工人脱钩。敞口计量路径: 以实际被查处与被索赔的金额计量。',
  },
  {
    module: 'labour',
    chapter: '23',
    orderIndex: 5,
    kind: 'self-reported',
    formula:
      '工伤待遇赔付敞口 = {injuryCaseCount} × {avgInjuryCompensation} —— 依《关于执行〈工伤保险条例〉若干问题的意见》与《人力资源社会保障部关于执行〈工伤保险条例〉若干问题的意见（三）》, 违法分包情形下工人仍可申请工伤认定, 用人单位需先行支付工伤待遇; 基数来源: 企业自报',
    terms: [
      { key: 'injuryCaseCount', label: '涉及工伤人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgInjuryCompensation', label: '人均工伤待遇支出', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'industry_construction_injury_compensation',
    carrier: true,
    legalBasis: ['《关于执行〈工伤保险条例〉若干问题的意见》', '《人力资源社会保障部关于执行〈工伤保险条例〉若干问题的意见（三）》'],
    fields: {
      injuryCaseCount: F.injuryCaseCount,
      avgInjuryCompensation: F.avgInjuryCompensation,
    },
    note: '工伤待遇支出按企业实际支付口径填列(不含已由工伤保险基金支付的部分)。基数来源: 企业自报。24-4〈工伤认定的申报主体与时限〉的敞口并入本项。',
  },

  // ============ 第二十四章 建筑劳务 · 工伤参保与工资支付 ============
  {
    module: 'labour',
    chapter: '24',
    orderIndex: 1,
    kind: 'self-reported',
    formula:
      '工伤保险未参保的补缴敞口 = {affectedHeadcount} × {insuranceBase} × {injuryInsuranceRate} × {months} —— 依《工伤保险条例》, 未按项目参加工伤保险的, 应当补缴工伤保险费; 费率由企业按参保地现行标准填列; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'insuranceBase', label: '参保缴费基数', unit: '元', from: 'answer', scale: 1 },
      { key: 'injuryInsuranceRate', label: '工伤保险费率', unit: '比例', from: 'answer', scale: 1 },
      { key: 'months', label: '未参保月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_construction_injury_insurance',
    carrier: true,
    legalBasis: ['《工伤保险条例》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      insuranceBase: F.insuranceBase,
      injuryInsuranceRate: F.injuryInsuranceRate,
      months: F.months,
    },
    note: '工伤保险费率由企业按参保地现行标准填列, 本表不预设任何费率。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '24',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《工资支付暂行规定》, 本项为工资代发与「表、账、钱、证」一一对应(是否由项目或公司账户按实名名单代发工资、工资表与考勤记录与签收单与转账凭证能否一一对应、是否存在现金发放而无签收凭证), 该规定未规定可乘的金额标准; 敞口按实际发生额计量(因工资错发、漏发或无法举证而实际发生的补发工资、赔偿与追偿损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_construction_wage_payment',
    carrier: true,
    legalBasis: ['《工资支付暂行规定》'],
    note: '判定式: 是否由实名名单代发、工资表与考勤签收转账凭证是否一一对应、有无无凭证的现金发放。敞口计量路径: 以实际发生的补发与赔偿金额计量。',
  },
  {
    module: 'labour',
    chapter: '24',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《保障农民工工资支付条例》, 本项为实名制工资表、考勤、签收与转账凭证的留存(实名制与工资专户是否落实、工资表与支付凭证的留存期限是否满足规定、考勤与签收记录是否同步留存、离职人员工资记录是否移交归档), 该条例未规定可乘的金额标准; 敞口按实际发生额计量(因记录缺失被责令补付或清欠而实际发生的工资补付、滞纳与处罚), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_construction_wage_ledger',
    carrier: true,
    legalBasis: ['《保障农民工工资支付条例》'],
    note: '判定式: 实名制与工资专户是否落实、留存期限是否达标、离职人员工资记录是否移交归档。敞口计量路径: 以实际被责令补付或清欠的金额计量。',
  },
  {
    module: 'labour',
    chapter: '24',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《工伤保险条例》第17条, 本项为工伤认定的申报主体与时限(单位是否明确由谁提出工伤认定申请、工人自行申请的时限是否有内部预警、申报材料是否同步告知员工), 该条为程序性时限规范, 未规定可乘的金额标准; 敞口按实际发生额计量(因超期未申报导致工伤待遇由单位承担而实际发生的待遇支出), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_construction_injury_compensation',
    carrier: false,
    legalBasis: ['《工伤保险条例》第17条'],
    note: '本项金额并入 23-5〈工伤认定不以存在劳动关系为前提〉, 不重复计入总额。判定式: 是否指定申报责任人并对工人自行申请的时限设置预警。',
  },
  {
    module: 'labour',
    chapter: '24',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《安全生产法》, 本项为安全生产培训、持证上岗与事故报告(入场安全教育与三级安全教育是否留痕、特种作业人员是否持证上岗且证件在有效期内、事故是否按规定上报并配合调查、隐患排查与整改记录是否留存), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因培训缺失或无证上岗发生事故而实际产生的赔偿、行政处罚与停工损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_construction_safety_training',
    carrier: true,
    legalBasis: ['《安全生产法》'],
    note: '判定式: 入场与三级教育是否留痕、特种作业证件是否在有效期内、事故是否按规定上报。敞口计量路径: 以事故后实际发生的赔偿与处罚计量。',
  },

  // ============ 第二十五章 制造加工 · 计件工资与工时 ============
  {
    module: 'labour',
    chapter: '25',
    orderIndex: 1,
    kind: 'statutory',
    formula:
      '计件工资完成定额任务后延长工作时间的加班工资敞口 = {affectedHeadcount} × ({workdayOvertimeHours} × 1.5 + {restDayOvertimeHours} × 2 + {holidayOvertimeHours} × 3) × {avgHourlyRate} —— 依《劳动法》第44条, 延长工作时间按不低于工资150%、休息日按不低于200%、法定休假日按不低于300%计发; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'workdayOvertimeHours', label: '月均工作日延长工时加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'restDayOvertimeHours', label: '月均休息日加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'holidayOvertimeHours', label: '月均法定节假日加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'avgHourlyRate', label: '人均小时工资基数', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * (t1 * 1.5 + t2 * 2 + t3 * 3) * t4',
    exposureKey: 'industry_manufacturing_overtime_wage',
    carrier: true,
    legalBasis: ['《劳动法》第44条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      workdayOvertimeHours: F.workdayOvertimeHours,
      restDayOvertimeHours: F.restDayOvertimeHours,
      holidayOvertimeHours: F.holidayOvertimeHours,
      avgHourlyRate: F.avgHourlyRate,
    },
    note: '150%/200%/300% 是《劳动法》第44条写明的**法定系数**, 不是估算值; 计件工资制下加班费仍以小时工资折算。基数来源: 企业自报。25-3〈轮班制与加班上限的执行〉的测算并入本项。',
  },
  {
    module: 'labour',
    chapter: '25',
    orderIndex: 2,
    kind: 'self-reported',
    formula:
      '工资扣减敞口 = {affectedHeadcount} × {avgMonthlySalary} × {months} × {deductionRatio} —— 依《工资支付暂行规定》, 扣减工资须有经民主程序制定并公示的制度依据, 不合规的扣减部分需补发; 扣减比例由企业按实际执行口径填列; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgMonthlySalary', label: '人均月工资', unit: '元', from: 'answer', scale: 1 },
      { key: 'months', label: '涉及月数', unit: '月', from: 'answer', scale: 1 },
      { key: 'deductionRatio', label: '工资扣减比例', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_manufacturing_wage_deduction',
    carrier: true,
    legalBasis: ['《工资支付暂行规定》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      avgMonthlySalary: F.avgMonthlySalary,
      months: F.months,
      deductionRatio: F.deductionRatio,
    },
    note: '扣减比例按企业实际执行口径填列; 扣减后低于当地最低工资标准的, 低于部分的差额一并计入。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '25',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '轮班制超出延长工作时间上限的加班工资敞口 = {affectedHeadcount} × {monthlyOvertimeHours} × {avgHourlyRate} × {overtimePremiumMultiple} —— 依《劳动法》第41条, 每日延长工作时间与每月加班总时长超过法定上限的部分需按加班处理; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'monthlyOvertimeHours', label: '月均加班小时数', unit: '小时', from: 'answer', scale: 1 },
      { key: 'avgHourlyRate', label: '人均小时工资基数', unit: '元', from: 'answer', scale: 1 },
      { key: 'overtimePremiumMultiple', label: '适用加班工资倍数', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3',
    exposureKey: 'industry_manufacturing_overtime_wage',
    carrier: false,
    legalBasis: ['《劳动法》第41条'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      monthlyOvertimeHours: F.monthlyOvertimeHours,
      avgHourlyRate: F.avgHourlyRate,
      overtimePremiumMultiple: F.overtimePremiumMultiple,
    },
    note: '本项金额并入 25-1〈计件工资的加班费计算口径与制度依据〉, 不重复计入总额。判定式: 每日延长工作时间与每月加班总时长是否超限; 成立时其加班工资与 25-1 属同一笔加班工资敞口。',
  },

  // ============ 第二十六章 制造加工 · 高温作业与季节性赶工 ============
  {
    module: 'labour',
    chapter: '26',
    orderIndex: 1,
    kind: 'self-reported',
    formula:
      '高温津贴欠发敞口 = {affectedHeadcount} × {heatAllowanceMonthly} × {months} —— 依《防暑降温措施管理办法》, 符合高温津贴发放条件的岗位应按省级标准逐月发放并在工资清单中单独列明; 津贴标准由企业按省级规定填列; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'heatAllowanceMonthly', label: '月高温津贴标准', unit: '元', from: 'answer', scale: 1 },
      { key: 'months', label: '涉及月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'industry_manufacturing_heat_allowance',
    carrier: true,
    legalBasis: ['《防暑降温措施管理办法》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      heatAllowanceMonthly: F.heatAllowanceMonthly,
      months: F.months,
    },
    note: '津贴标准按省级规定填列, 各地不同, 本表不预设任何金额; 发放月份按实际发放月数填列。基数来源: 企业自报。',
  },
  {
    module: 'labour',
    chapter: '26',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《防暑降温措施管理办法》, 本项为高温天气的分级管控(气温40℃以上停止室外露天作业、37℃至40℃时全天作业不超过6小时并避开最高气温时段、35℃以上不得安排加班、应急方案与停工记录留存), 该办法未规定可乘的金额标准; 敞口按实际发生额计量(因违规作业而实际发生的职业健康损害赔偿、停工损失与行政处罚), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_manufacturing_heat_control',
    carrier: true,
    legalBasis: ['《防暑降温措施管理办法》'],
    note: '判定式: 排班与停工记录是否按气温分级执行、35℃以上是否仍安排加班。敞口计量路径: 以实际发生的赔偿、停工损失与处罚计量。',
  },
  {
    module: 'labour',
    chapter: '26',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '以物资充抵高温津贴形成的欠发敞口 = {affectedHeadcount} × {heatAllowanceMonthly} × {months} —— 依《防暑降温措施管理办法》, 防暑降温物资不得充抵高温津贴, 以物资折抵的部分视同未发放; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'heatAllowanceMonthly', label: '月高温津贴标准', unit: '元', from: 'answer', scale: 1 },
      { key: 'months', label: '涉及月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'industry_manufacturing_heat_allowance',
    carrier: false,
    legalBasis: ['《防暑降温措施管理办法》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      heatAllowanceMonthly: F.heatAllowanceMonthly,
      months: F.months,
    },
    note: '本项金额并入 26-1〈高温津贴的发放条件、标准与工资总额列明〉, 不重复计入总额。',
  },
  {
    module: 'labour',
    chapter: '26',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《防暑降温措施管理办法》与《女职工劳动保护特别规定》, 本项为怀孕女职工与未成年工的高温作业禁令及排班执行, 上述法条未规定可乘的金额标准; 敞口按实际发生额计量(因顶岗替班规避禁令而实际发生的职业健康损害赔偿、行政处罚与工伤待遇支出), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_manufacturing_heat_special',
    carrier: true,
    legalBasis: ['《防暑降温措施管理办法》', '《女职工劳动保护特别规定》'],
    note: '判定式: 高温天气排班是否排除怀孕女职工与未成年工、排班表能否证明禁令被实际执行、有无顶岗替班。敞口计量路径: 以实际发生的赔偿与处罚计量。',
  },

  // ============ 第二十七章 制造加工 · 职业病与特殊用工 ============
  {
    module: 'labour',
    chapter: '27',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《职业病防治法》, 本项为职业病危害因素告知与岗前/在岗/离岗体检(是否逐岗告知危害因素、体检是否按要求安排并保存结果、体检是否由有资质的机构承担、职业禁忌证人员的调岗处理是否留痕), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因未告知或未体检而实际发生的职业病诊疗费用、赔偿与行政处罚), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_manufacturing_occupational_health',
    carrier: true,
    legalBasis: ['《职业病防治法》'],
    note: '判定式: 是否逐岗告知危害因素、三类体检是否按要求安排并留存结果、禁忌证人员是否留痕调岗。敞口计量路径: 以实际发生的诊疗与赔偿金额计量。',
  },
  {
    module: 'labour',
    chapter: '27',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《职业病防治法》, 本项为职业健康监护档案的建立与保存(是否建立档案并书面告知劳动者、保存期限是否满足规定、调岗与复岗是否按新的危害因素重新体检、档案是否可随时提供给劳动者查阅), 该法未规定可乘的金额标准; 敞口按实际发生额计量(因档案缺失或未重新体检而实际发生的职业病诊疗与赔偿支出), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_manufacturing_occupational_health',
    carrier: false,
    legalBasis: ['《职业病防治法》'],
    note: '本项金额并入 27-1〈职业病危害因素告知与岗前/在岗/离岗体检〉, 不重复计入总额。判定式: 档案是否建档并书面告知、调岗复岗是否重新体检、是否可随时查阅。',
  },
  {
    module: 'labour',
    chapter: '27',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《劳务派遣暂行规定》, 本项为劳务派遣的辅助性/临时性/替代性审查(派遣岗位是否属于三类岗位、派遣人数是否不超过用工总量的10%、同工同酬是否落实、派遣协议与派遣手续是否齐备、派遣人员是否纳入本单位日常管理), 该规定未规定可乘的金额标准; 敞口按实际发生额计量(因违法派遣被责令整改而实际发生的补缴社保、差额工资与行政处罚), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'industry_manufacturing_dispatch',
    carrier: true,
    legalBasis: ['《劳务派遣暂行规定》'],
    note: '判定式: 岗位性质是否属于辅助性/临时性/替代性、派遣比例与用工总量的比例是否合规、同工同酬是否落实。敞口计量路径: 以实际被责令补缴与补付的金额计量。',
  },
  {
    module: 'labour',
    chapter: '27',
    orderIndex: 4,
    kind: 'self-reported',
    formula:
      '异地用工敞口 = {affectedHeadcount} × {insuranceBase} × {insuranceRate} × {months} + {injuryCaseCount} × {avgInjuryCompensation} —— 依《社会保险法》与《工伤保险条例》, 前段为未在用工所在地参保期间的社保补缴, 后段为工伤发生时由用人单位先行垫付的工伤待遇; 基数来源: 企业自报',
    terms: [
      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'insuranceBase', label: '参保缴费基数', unit: '元', from: 'answer', scale: 1 },
      { key: 'insuranceRate', label: '参保单位费率', unit: '比例', from: 'answer', scale: 1 },
      { key: 'months', label: '未参保月数', unit: '月', from: 'answer', scale: 1 },
      { key: 'injuryCaseCount', label: '涉及工伤人数', unit: '人', from: 'answer', scale: 1 },
      { key: 'avgInjuryCompensation', label: '人均工伤待遇支出', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2 * t3 + t4 * t5',
    exposureKey: 'industry_manufacturing_out_of_town',
    carrier: true,
    legalBasis: ['《社会保险法》', '《工伤保险条例》'],
    fields: {
      affectedHeadcount: F.affectedHeadcount,
      insuranceBase: F.insuranceBase,
      insuranceRate: F.insuranceRate,
      months: F.months,
      injuryCaseCount: F.injuryCaseCount,
      avgInjuryCompensation: F.avgInjuryCompensation,
    },
    note: '缴费基数与单位费率由企业按参保地现行口径填列; 工伤待遇先行支付金额按企业实际垫付口径填列。基数来源: 企业自报。',
  },
];
