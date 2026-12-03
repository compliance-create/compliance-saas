// =====================================================
// 合同审核模块 —— 逐项「计算依据(量化公式)」登记表
// =====================================================
//
// ⚠ 2026-12-03 新增。背景: 报告里每一项的「量化影响」栏印的都是
//   「合同合规风险识别项(定性), 未配置量化公式, 不计入金额估算」
//   —— 客户看到的是「**没配公式**」, 像是个坑。本表给**每一项定性项**
//   配一条具体、可复算、**不编钱**的计算依据。
//
// ⚠ 本表只覆盖**定性项**(`!item.impactKey || /qualitative$/.test(item.impactKey)`,
//   共 104 项)。已挂定量 impactKey 的 13 项(1::1/1::4/1::6/1::8/2::6/3::11/
//   4::1/4::2/4::3/4::5/6::6/10::1/11::3/12::7)**不登记** —— 它们的公式由
//   impact-engine.ts 的 ImpactRule.formula 提供, 两处各写一份就会口径打架。
//
// ⚠ 三类公式(kind) —— 判据是「该项引的法条本身有没有可乘的金额标准」:
//   ① 'statutory'     法条直接写明倍数/上限 → 公式 = 基数 × 法定系数
//                      (本表: 6::8 定金双倍返还、13::3 民间借贷 4 倍 LPR 上限)
//   ② 'self-reported' 法条只规定义务、没有法定倍数, 但敞口能按
//                      「数量 × 金额」计量 → 基数由**企业自报**, 公式注明
//                      「基数来源: 企业自报」
//   ③ 'recognition'   程序性/管理性/禁止性规范 → **不折算金额**, 但必须写清
//                      「判定式 + 敞口计量路径」: 以「不折算金额」开头、
//                      含「实际发生额」、含该项法条原文
//
// ⚠ 纪律(合同模块历史上踩过的坑):
//   ① **同一笔敞口只算一次** —— 同一类敞口的多项共用一个 exposureKey,
//      且**有且仅有一个** carrier:true(计入报告总额); 其余 carrier:false,
//      并在 note 里写明「本项金额并入〈某项〉, 不重复计入总额」。
//      (原规则里效力瑕疵/管辖/举证/违约金各横跨多项各算一遍, 同一笔敞口
//       被乘 N 倍, 报告金额直接失真。)
//   ② **不编数字** —— 利率/比例/数量/金额一律是**基数**, 由企业填;
//      不出现「行业平均」「经验值」「预计」这类编造数字。
//   ③ **法条逐字照抄** —— legalBasis 逐条取自 src/lib/data/contract-items.ts
//      同一项的 legalBasis(原样复制, 不改写、不新增); formula 里至少出现
//      其中一条原文。
//   ④ 金额单位统一**元**; 比例类 unit='比例'。
// =====================================================

import type { QuantBasisEntry } from '../quant-basis-types';

export const contractQuantBasis: QuantBasisEntry[] = [
  // ---------------------------------------------------------------
  // 一、合同主体资格审查 (1::2 / 1::3 / 1::5 / 1::7)
  // 敞口类别: contract_subject_qualification
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '1',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第13条, 本项为民事主体权利能力与行为能力的核验, 法条只规定主体资格的范围, 未规定法定赔偿标准; 敞口按实际发生额计量(因主体资格瑕疵导致的实际赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_subject_qualification',
    carrier: true,
    legalBasis: ['《民法典》第13条', '《民法典》第17条', '《民法典》第19条', '《民法典》第20条', '《民法典》第59条'],
    note: '本项是「合同主体资格审查」类敞口的单点承载项; 同类项(1::3/1::5/1::7)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '1',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第61条, 本项为法定代表人/负责人身份与代表权的核验, 法条只规定代表权的归属, 未规定法定赔偿标准; 敞口按实际发生额计量(因签署人身份或授权瑕疵导致的实际赔偿/损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_subject_qualification',
    carrier: false,
    legalBasis: ['《民法典》第61条', '《民法典》第105条'],
    note: '本项与〈1::2 民事权利能力与行为能力〉属同一敞口类别; 本项金额并入〈1::2 民事权利能力与行为能力〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '1',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第505条, 本项为超越经营范围的效力审查, 法条明确不得仅以超越经营范围认定合同无效, 未规定法定赔偿标准; 敞口按实际发生额计量(因该瑕疵被主张后实际发生的返还、折价补偿与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_subject_qualification',
    carrier: false,
    legalBasis: ['《民法典》第505条'],
    note: '本项与〈1::2 民事权利能力与行为能力〉属同一敞口类别; 本项金额并入〈1::2 民事权利能力与行为能力〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '1',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《最高人民法院关于公布失信被执行人名单信息的若干规定》第1条, 本项为交易对手失信被执行人名单的核查, 法条只规定列入情形与名单库, 未规定法定赔偿标准; 敞口按实际发生额计量(因对手方失信导致的实际坏账与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_subject_qualification',
    carrier: false,
    legalBasis: [
      '《最高人民法院关于公布失信被执行人名单信息的若干规定》第1条',
      '《最高人民法院关于公布失信被执行人名单信息的若干规定》第7条',
    ],
    note: '本项与〈1::2 民事权利能力与行为能力〉属同一敞口类别; 本项金额并入〈1::2 民事权利能力与行为能力〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 二、合同形式与成立要件 (2::1 / 2::2 / 2::3 / 2::4 / 2::5 / 2::7 / 2::8)
  // 敞口类别: contract_formation_defect
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '2',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第490条, 本项为书面形式与合同成立的程序性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因形式要件瑕疵导致重新订立或补充的成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_formation_defect',
    carrier: true,
    legalBasis: ['《民法典》第469条', '《民法典》第490条'],
    note: '本项是「合同形式与成立要件」类敞口的单点承载项; 同类项(2::2/2::3/2::4/2::5/2::7/2::8)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '2',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第472条, 本项为要约与要约邀请的定性区分, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因定性错误导致缔约目的落空的实际损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_formation_defect',
    carrier: false,
    legalBasis: ['《民法典》第472条', '《民法典》第473条'],
    note: '本项与〈2::1 合同形式〉属同一敞口类别; 本项金额并入〈2::1 合同形式〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '2',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第474-478条, 本项为要约生效与撤回、撤销时点的程序性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因要约撤回或撤销时点争议导致的实际损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_formation_defect',
    carrier: false,
    legalBasis: ['《民法典》第474-478条'],
    note: '本项与〈2::1 合同形式〉属同一敞口类别; 本项金额并入〈2::1 合同形式〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '2',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第480-484条, 本项为承诺生效方式的程序性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因承诺效力争议导致的实际损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_formation_defect',
    carrier: false,
    legalBasis: ['《民法典》第480-484条'],
    note: '本项与〈2::1 合同形式〉属同一敞口类别; 本项金额并入〈2::1 合同形式〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '2',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第490-493条, 本项为合同成立时间与地点的认定核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因成立时间或地点争议导致的实际损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_formation_defect',
    carrier: false,
    legalBasis: ['《民法典》第490-493条'],
    note: '本项与〈2::1 合同形式〉属同一敞口类别; 本项金额并入〈2::1 合同形式〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '2',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第491条, 本项为数据电文/电子合同的成立与存证核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因电子合同效力存疑或举证不能导致的实际损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_formation_defect',
    carrier: false,
    legalBasis: ['《民法典》第491条', '《电子签名法》第3条', '《电子签名法》第13条', '《电子签名法》第14条'],
    note: '本项与〈2::1 合同形式〉属同一敞口类别; 本项金额并入〈2::1 合同形式〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '2',
    orderIndex: 8,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第495条, 本项为预约合同订立与违反预约的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因预约违约实际发生的赔偿与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_formation_defect',
    carrier: false,
    legalBasis: ['《民法典》第495条'],
    note: '本项与〈2::1 合同形式〉属同一敞口类别; 本项金额并入〈2::1 合同形式〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 三、主要条款完整性 (3::1 ~ 3::10 / 3::12 / 3::13)
  // 敞口类别: contract_clause_defect
  // 口径: 条款缺失/约定不明 → 补充或重新缔约成本(企业自报)
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 1,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 条款缺失时按协议补充或重新订立, 重做成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: true,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项是「主要条款完整性」类敞口的单点承载项; 同类项(3::2~3::10/3::12/3::13)只做定性判定, 其金额并入本项, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 2,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 标的约定不明的按协议补充, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 数量与计量方式约定不明的按协议补充, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 4,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 质量标准与验收方式约定不明的按协议补充, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 5,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 价款与报酬约定不明的按协议补充, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 6,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 履行期限约定不明的按协议补充, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 7,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 履行地点与方式约定不明的按协议补充, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 8,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第596条, 包装方式与运输费用承担约定不明的按交易习惯确定, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第596条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 9,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 付款方式与节点约定不明的按协议补充, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 10,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第470条, 违约责任条款缺失的按法定责任方式确定, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第470条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 12,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第502条, 生效条件与有效期约定不明的按法定方式认定, 补充或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第502条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '3',
    orderIndex: 13,
    kind: 'self-reported',
    formula:
      '条款缺失敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份合同补充或重新缔约成本 {remediationCostYuan}(元); 依《民法典》第509条, 通知与送达地址约定缺失将影响通知到达与效力, 补充条款或重新缔约成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'remediationCostYuan', label: '单份合同补充或重新缔约成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_clause_defect',
    carrier: false,
    legalBasis: ['《民法典》第509条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      remediationCostYuan: { type: 'number', label: '单份合同补充或重新缔约成本(元)', min: 0 },
    },
    note: '本项与〈3::1 当事人〉属同一敞口类别; 本项金额并入〈3::1 当事人〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 四、合同效力审查 (4::4 / 4::6 / 4::7 / 4::8)
  // 敞口类别: contract_validity_form
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '4',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第502条, 本项为批准、登记、备案等手续的形式核验, 法条明确未办手续不影响合同效力, 未规定法定赔偿标准; 敞口按实际发生额计量(因手续未办导致的实际损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_validity_form',
    carrier: true,
    legalBasis: ['《民法典》第502条'],
    note: '本项是「合同效力与形式」类敞口的单点承载项; 同类项(4::6/4::7/4::8)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '4',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第505条, 本项为超越经营范围的效力审查, 法条明确不得仅以超越经营范围认定合同无效, 未规定法定赔偿标准; 敞口按实际发生额计量(因该瑕疵被主张后实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_validity_form',
    carrier: false,
    legalBasis: ['《民法典》第505条'],
    note: '本项与〈4::4 形式合规〉属同一敞口类别; 本项金额并入〈4::4 形式合规〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '4',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第506条, 本项为免责条款效力的定性核验, 法条只规定免责条款无效的情形, 未规定法定赔偿标准; 敞口按实际发生额计量(因免责条款无效而被主张的赔偿与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_validity_form',
    carrier: false,
    legalBasis: ['《民法典》第506条'],
    note: '本项与〈4::4 形式合规〉属同一敞口类别; 本项金额并入〈4::4 形式合规〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '4',
    orderIndex: 8,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第507条, 本项为争议解决条款独立性的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因条款独立性争议导致的实际损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_validity_form',
    carrier: false,
    legalBasis: ['《民法典》第507条'],
    note: '本项与〈4::4 形式合规〉属同一敞口类别; 本项金额并入〈4::4 形式合规〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 五、合同履行与抗辩权 (5::1 ~ 5::9)
  // 敞口类别: contract_performance_defence
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第509条, 本项为全面履行与通知、协助、保密等附随义务的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因不全面履行实际发生的赔偿与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_performance_defence',
    carrier: false,
    legalBasis: ['《民法典》第509条'],
    note: '本项与〈5::3 约定不明处理〉属同一敞口类别; 本项金额并入〈5::3 约定不明处理〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第509条, 本项为绿色履行(避免浪费资源、污染环境)的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因绿色义务违约实际发生的损失与支出), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_performance_defence',
    carrier: false,
    legalBasis: ['《民法典》第509条'],
    note: '本项与〈5::3 约定不明处理〉属同一敞口类别; 本项金额并入〈5::3 约定不明处理〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '约定不明补正敞口 = 涉及合同份数 {affectedContractCount}(份) × 单份补充协商或鉴定成本 {negotiationCostYuan}(元); 依《民法典》第511条, 约定不明应当协议补充, 不能达成补充协议的按相关条款或交易习惯确定, 补正成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'affectedContractCount', label: '涉及合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'negotiationCostYuan', label: '单份补充协商或鉴定成本', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_performance_defence',
    carrier: true,
    legalBasis: ['《民法典》第510条', '《民法典》第511条'],
    fields: {
      affectedContractCount: { type: 'number', label: '涉及合同份数', min: 0 },
      negotiationCostYuan: { type: 'number', label: '单份补充协商或鉴定成本(元)', min: 0 },
    },
    note: '本项是「合同履行与抗辩权」类敞口的单点承载项; 同类项(5::1/5::2/5::4~5::9)只做定性判定, 其金额并入本项, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第511条, 本项为政府定价或指导价适用的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因价格标准争议实际发生的价差与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_performance_defence',
    carrier: false,
    legalBasis: ['《民法典》第511条'],
    note: '本项与〈5::3 约定不明处理〉属同一敞口类别; 本项金额并入〈5::3 约定不明处理〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第525条, 本项为同时履行抗辩权行使条件的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因抗辩权误用实际发生的赔偿与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_performance_defence',
    carrier: false,
    legalBasis: ['《民法典》第525条'],
    note: '本项与〈5::3 约定不明处理〉属同一敞口类别; 本项金额并入〈5::3 约定不明处理〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第526条, 本项为先履行抗辩权行使条件的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因抗辩权误用实际发生的赔偿与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_performance_defence',
    carrier: false,
    legalBasis: ['《民法典》第526条'],
    note: '本项与〈5::3 约定不明处理〉属同一敞口类别; 本项金额并入〈5::3 约定不明处理〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第527条, 本项为不安抗辩权行使条件的定性核验, 法条要求有确切证据证明对方经营状况严重恶化且未规定法定赔偿标准; 敞口按实际发生额计量(因无证据贸然中止履行被认定违约的实际赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_performance_defence',
    carrier: false,
    legalBasis: ['《民法典》第527条', '《民法典》第528条'],
    note: '本项与〈5::3 约定不明处理〉属同一敞口类别; 本项金额并入〈5::3 约定不明处理〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 8,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第533条, 本项为情势变更成立要件的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因重新协商或解除实际发生的成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_performance_defence',
    carrier: false,
    legalBasis: ['《民法典》第533条'],
    note: '本项与〈5::3 约定不明处理〉属同一敞口类别; 本项金额并入〈5::3 约定不明处理〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '5',
    orderIndex: 9,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第591条, 本项为减损义务的定性核验, 法条只规定未采取适当措施致损失扩大的不得就扩大部分请求赔偿, 未规定法定赔偿标准; 敞口按实际发生额计量(因未减损实际发生的赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_performance_defence',
    carrier: false,
    legalBasis: ['《民法典》第591条'],
    note: '本项与〈5::3 约定不明处理〉属同一敞口类别; 本项金额并入〈5::3 约定不明处理〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 六、违约责任与救济 (6::1 ~ 6::5 / 6::7 ~ 6::11)
  // 敞口类别: contract_breach_liability(定性) / contract_payment_claim(金钱敞口)
  //           / contract_deposit_penalty(定金)
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第577条, 本项为违约责任方式(继续履行、补救措施、赔偿损失)的定性核验, 法条只规定责任方式而未规定法定赔偿标准; 敞口按实际发生额计量(因违约实际发生的赔偿与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_breach_liability',
    carrier: true,
    legalBasis: ['《民法典》第577条'],
    note: '本项是「违约责任定性」类敞口的单点承载项; 同类项(6::2/6::4/6::9/6::10)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第578条, 本项为预期违约的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因预期违约实际发生的替代履行成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_breach_liability',
    carrier: false,
    legalBasis: ['《民法典》第578条'],
    note: '本项与〈6::1 违约责任总则〉属同一敞口类别; 本项金额并入〈6::1 违约责任总则〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 3,
    kind: 'self-reported',
    formula:
      '欠付敞口 = 欠付金额 {arrearsAmountYuan}(元) × 逾期月利率 {overdueMonthlyRate}(比例) × 欠付月数 {arrearsMonths}(月); 依《民法典》第579条, 未支付价款、报酬的对方可以请求支付, 资金占用损失按企业自报的月利率与月数计量(基数来源: 企业自报)',
    terms: [
      { key: 'arrearsAmountYuan', label: '欠付金额', unit: '元', from: 'answer', scale: 1 },
      { key: 'overdueMonthlyRate', label: '逾期月利率', unit: '比例', from: 'answer', scale: 1 },
      { key: 'arrearsMonths', label: '欠付月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'contract_payment_claim',
    carrier: false,
    legalBasis: ['《民法典》第579条'],
    fields: {
      arrearsAmountYuan: { type: 'number', label: '欠付金额(元)', min: 0 },
      overdueMonthlyRate: { type: 'number', label: '逾期月利率(比例)', min: 0, max: 1 },
      arrearsMonths: { type: 'number', label: '欠付月数(月)', min: 0 },
    },
    note: '本项与〈6::5 损害赔偿范围〉属同一「金钱违约敞口」类别; 本项金额并入〈6::5 损害赔偿范围〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第580条, 本项为非金钱债务不得请求实际履行的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因只能金钱救济实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_breach_liability',
    carrier: false,
    legalBasis: ['《民法典》第580条'],
    note: '本项与〈6::1 违约责任总则〉属同一敞口类别; 本项金额并入〈6::1 违约责任总则〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 5,
    kind: 'self-reported',
    formula:
      '金钱违约敞口 = 违约造成的损失 {breachLossYuan}(元) + 合同履行后可获得的利益 {expectedBenefitYuan}(元) × 利益损失比例 {benefitLossRatio}(比例); 依《民法典》第584条, 损失赔偿额不得超过违约一方订立合同时预见到或应当预见的因违约可能造成的损失, 封顶值由企业自报',
    terms: [
      { key: 'breachLossYuan', label: '违约造成的损失', unit: '元', from: 'answer', scale: 1 },
      { key: 'expectedBenefitYuan', label: '合同履行后可获得的利益', unit: '元', from: 'answer', scale: 1 },
      { key: 'benefitLossRatio', label: '利益损失比例', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 + t1 * t2',
    exposureKey: 'contract_payment_claim',
    carrier: true,
    legalBasis: ['《民法典》第584条'],
    fields: {
      breachLossYuan: { type: 'number', label: '违约造成的损失(元)', min: 0 },
      expectedBenefitYuan: { type: 'number', label: '合同履行后可获得的利益(元)', min: 0 },
      benefitLossRatio: { type: 'number', label: '利益损失比例(比例)', min: 0, max: 1 },
    },
    note: '本项是「金钱违约敞口」的单点承载项(同一笔欠款/违约的赔偿口径只计一次); 同类项(6::3/6::7/6::11)只做计量补充, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 7,
    kind: 'self-reported',
    formula:
      '迟延违约金敞口 = 约定迟延违约金日标准 {latePenaltyPerDayYuan}(元/日) × 迟延天数 {lateDays}(日); 依《民法典》第585条, 约定迟延履行违约金的, 支付违约金后仍应当履行债务, 违约金标准与迟延天数由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'latePenaltyPerDayYuan', label: '约定迟延违约金日标准', unit: '元', from: 'answer', scale: 1 },
      { key: 'lateDays', label: '迟延天数', unit: '天', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_payment_claim',
    carrier: false,
    legalBasis: ['《民法典》第585条'],
    fields: {
      latePenaltyPerDayYuan: { type: 'number', label: '约定迟延违约金日标准(元/日)', min: 0 },
      lateDays: { type: 'number', label: '迟延天数(天)', min: 0 },
    },
    note: '本项与〈6::5 损害赔偿范围〉属同一「金钱违约敞口」类别; 本项金额并入〈6::5 损害赔偿范围〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 8,
    kind: 'statutory',
    formula:
      '定金罚则敞口 = 约定定金金额 {depositAmountYuan}(元) × 1(依《民法典》第587条 双倍返还定金; **净损失为 1 倍** —— 已收的 1 倍定金本就是公司的钱, 真正赔出去的是另外 1 倍) × 致合同目的不达的概率 {depositDefaultProbability}(比例); 定金上限依《民法典》第586条为合同标的额的20%, 超出部分不产生定金效力',
    terms: [
      { key: 'depositAmountYuan', label: '约定定金金额', unit: '元', from: 'answer', scale: 1 },
      { key: 'depositDefaultProbability', label: '致合同目的不达的概率', unit: '比例', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_deposit_penalty',
    carrier: true,
    legalBasis: ['《民法典》第586条', '《民法典》第587条'],
    fields: {
      depositAmountYuan: { type: 'number', label: '约定定金金额(元)', min: 0 },
      depositDefaultProbability: { type: 'number', label: '致合同目的不达的概率(比例)', min: 0, max: 1 },
    },
    note: '本项是「定金」类敞口的单点承载项; 同类项(7::5 定金)只做上限核验, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 9,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第588条, 本项为违约金与定金择一适用的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因择一适用争议实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_breach_liability',
    carrier: false,
    legalBasis: ['《民法典》第588条'],
    note: '本项与〈6::1 违约责任总则〉属同一敞口类别; 本项金额并入〈6::1 违约责任总则〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 10,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第590条, 本项为不可抗力免责范围与通知证明义务的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因免责不成立实际发生的赔偿), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_breach_liability',
    carrier: false,
    legalBasis: ['《民法典》第590条'],
    note: '本项与〈6::1 违约责任总则〉属同一敞口类别; 本项金额并入〈6::1 违约责任总则〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '6',
    orderIndex: 11,
    kind: 'self-reported',
    formula:
      '第三人替代履行敞口 = 需替代履行的合同份数 {substitutedContractCount}(份) × 单份第三人替代履行费用 {substitutionCostYuan}(元); 依《民法典》第581条, 对方可以请求其承担由第三人替代履行的费用, 替代履行费用由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'substitutedContractCount', label: '需替代履行的合同份数', unit: '份', from: 'answer', scale: 1 },
      { key: 'substitutionCostYuan', label: '单份第三人替代履行费用', unit: '元', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1',
    exposureKey: 'contract_payment_claim',
    carrier: false,
    legalBasis: ['《民法典》第581条'],
    fields: {
      substitutedContractCount: { type: 'number', label: '需替代履行的合同份数', min: 0 },
      substitutionCostYuan: { type: 'number', label: '单份第三人替代履行费用(元)', min: 0 },
    },
    note: '本项与〈6::5 损害赔偿范围〉属同一「金钱违约敞口」类别; 本项金额并入〈6::5 损害赔偿范围〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 七、担保条款审查 (7::1 ~ 7::6)
  // 敞口类别: contract_security(担保方式) / contract_deposit_penalty(定金)
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '7',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第692条, 本项为保证方式、保证范围与保证期间的担保形式核验, 法条规定保证期间未约定或约定不明时为主债务履行期限届满之日起6个月, 未规定法定赔偿标准; 敞口按实际发生额计量(因保证责任实际发生的代偿金额与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_security',
    carrier: true,
    legalBasis: ['《民法典》第686条', '《民法典》第691条', '《民法典》第692条'],
    note: '本项是「担保方式」类敞口的单点承载项; 同类项(7::2/7::3/7::4/7::6/13::4)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '7',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第402条, 本项为抵押设立、登记与受偿顺序的担保形式核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因抵押权未设立或未登记实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_security',
    carrier: false,
    legalBasis: [
      '《民法典》第388条',
      '《民法典》第393条',
      '《民法典》第395条',
      '《民法典》第396条',
      '《民法典》第397条',
      '《民法典》第399条',
      '《民法典》第400条',
      '《民法典》第401条',
      '《民法典》第402条',
      '《民法典》第403条',
      '《民法典》第404条',
      '《民法典》第406条',
      '《民法典》第409条',
      '《民法典》第410条',
      '《民法典》第414条',
      '《民法典》第415条',
      '《民法典》第416条',
      '《民法典》第419条',
    ],
    note: '本项与〈7::1 保证〉属同一敞口类别; 本项金额并入〈7::1 保证〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '7',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第429条, 本项为质权设立与登记的担保形式核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因质权未设立或未登记实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_security',
    carrier: false,
    legalBasis: [
      '《民法典》第425条',
      '《民法典》第427条',
      '《民法典》第428条',
      '《民法典》第429条',
      '《民法典》第436条',
      '《民法典》第437条',
      '《民法典》第440条',
      '《民法典》第441条',
      '《民法典》第443条',
      '《民法典》第444条',
      '《民法典》第445条',
      '《民法典》第446条',
    ],
    note: '本项与〈7::1 保证〉属同一敞口类别; 本项金额并入〈7::1 保证〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '7',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第447条, 本项为留置权成立条件的担保形式核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因留置权不成立实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_security',
    carrier: false,
    legalBasis: ['《民法典》第447条', '《民法典》第448条', '《民法典》第449条', '《民法典》第453条', '《民法典》第456条', '《民法典》第457条'],
    note: '本项与〈7::1 保证〉属同一敞口类别; 本项金额并入〈7::1 保证〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '7',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第586条, 定金不得超过主合同标的额的20%(法定上限), 本项为定金担保形式的核验, 超出上限部分不产生定金效力; 敞口按实际发生额计量(因定金上限争议实际发生的返还差额与成本), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_deposit_penalty',
    carrier: false,
    legalBasis: ['《民法典》第586条'],
    note: '本项与〈6::8 定金规则〉属同一敞口类别; 本项金额并入〈6::8 定金规则〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '7',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第392条, 本项为混合担保实现顺序的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因实现顺序争议实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_security',
    carrier: false,
    legalBasis: ['《民法典》第392条'],
    note: '本项与〈7::1 保证〉属同一敞口类别; 本项金额并入〈7::1 保证〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 八、合同变更、转让与解除 (8::1 ~ 8::7)
  // 敞口类别: contract_modification_termination
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '8',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第543条, 本项为合同变更程序与变更效力的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因变更被认定无效或效力争议实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_modification_termination',
    carrier: true,
    legalBasis: ['《民法典》第543条', '《民法典》第544条'],
    note: '本项是「合同变更、转让与解除」类敞口的单点承载项; 同类项(8::2~8::7)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '8',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第545-550条, 本项为债权转让通知生效要件的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因转让对债务人不生效实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_modification_termination',
    carrier: false,
    legalBasis: ['《民法典》第545-550条'],
    note: '本项与〈8::1 合同变更〉属同一敞口类别; 本项金额并入〈8::1 合同变更〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '8',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第551条, 本项为债务转移须经债权人同意的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因未经同意转移实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_modification_termination',
    carrier: false,
    legalBasis: ['《民法典》第551条'],
    note: '本项与〈8::1 合同变更〉属同一敞口类别; 本项金额并入〈8::1 合同变更〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '8',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第553条, 本项为第三人代为履行的定性核验, 法条明确第三人不履行时仍由债务人承担违约责任, 未规定法定赔偿标准; 敞口按实际发生额计量(因第三人未履行实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_modification_termination',
    carrier: false,
    legalBasis: ['《民法典》第553条', '《民法典》第554条'],
    note: '本项与〈8::1 合同变更〉属同一敞口类别; 本项金额并入〈8::1 合同变更〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '8',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第563条, 本项为约定解除与法定解除事由的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因解除条件争议实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_modification_termination',
    carrier: false,
    legalBasis: ['《民法典》第562条', '《民法典》第563条', '《民法典》第564条', '《民法典》第565条'],
    note: '本项与〈8::1 合同变更〉属同一敞口类别; 本项金额并入〈8::1 合同变更〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '8',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第564条, 本项为解除权行使期限(自知道或应当知道解除事由起1年)的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因解除权消灭实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_modification_termination',
    carrier: false,
    legalBasis: ['《民法典》第564条', '《民法典》第565条'],
    note: '本项与〈8::1 合同变更〉属同一敞口类别; 本项金额并入〈8::1 合同变更〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '8',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第566条, 本项为解除后效果与赔偿的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因解除后返还或赔偿争议实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_modification_termination',
    carrier: false,
    legalBasis: ['《民法典》第566条'],
    note: '本项与〈8::1 合同变更〉属同一敞口类别; 本项金额并入〈8::1 合同变更〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 九、争议解决与管辖 (9::1 ~ 9::10)
  // 敞口类别: contract_jurisdiction_dispute
  // ⚠ 与已挂定量规则 unclear_jurisdiction 的 3::11 属同一类敞口,
  //   本表 9::x 只做定性判定, 不另起金额口径。
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第24条, 本项为一般地域管辖连接点的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因管辖争议实际发生的移送、额外诉讼成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: true,
    legalBasis: ['《民诉法》第24条'],
    note: '本项是「争议解决与管辖」类敞口的单点承载项; 同类项(9::2~9::10)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依〈最高人民法院关于适用《中华人民共和国民事诉讼法》的解释〉第18条, 本项为合同履行地认定的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因履行地争议实际发生的额外成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: ['〈最高人民法院关于适用《中华人民共和国民事诉讼法》的解释〉第18条'],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第35条, 本项为协议管辖有效性的定性核验, 法条要求有实际联系且不得违反级别管辖与专属管辖, 未规定法定赔偿标准; 敞口按实际发生额计量(因管辖约定被否定实际发生的额外成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: ['《民诉法》第35条'],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第34条, 本项为专属管辖的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因违反专属管辖实际发生的移送与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: ['《民诉法》第34条'],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第18-21条, 本项为级别管辖的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因管辖级别错误实际发生的移送与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: ['《民诉法》第18-21条'],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《仲裁法》第28条, 本项为仲裁条款效力(约定不明且无法补救的可被认定无效)的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因仲裁条款无效改向法院起诉实际发生的成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: ['《仲裁法》第27条', '《仲裁法》第28条', '《仲裁法》第29条'],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依〈最高人民法院关于适用《中华人民共和国仲裁法》若干问题的解释〉第7条, 本项为既约定仲裁又约定诉讼的效力后果核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因并约定导致条款无效实际发生的成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: ['〈最高人民法院关于适用《中华人民共和国仲裁法》若干问题的解释〉第7条'],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 8,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第130条, 本项为应诉管辖的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因管辖未被异议实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: ['《民诉法》第130条'],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 9,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第130条, 本项为管辖权异议提出期限与审查程序的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因管辖异议实际发生的额外成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: [
      '《民诉法》第128条',
      '《民诉法》第130条',
      '〈最高人民法院关于适用《中华人民共和国民事诉讼法》的解释〉第223条',
    ],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '9',
    orderIndex: 10,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《涉外民事关系法律适用法》第41条, 本项为涉外合同准据法选择的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因准据法争议实际发生的成本与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_jurisdiction_dispute',
    carrier: false,
    legalBasis: ['《涉外民事关系法律适用法》第41条', '《民法典》第467条', '《民诉法》第276条'],
    note: '本项与〈9::1 一般地域管辖〉属同一敞口类别; 本项金额并入〈9::1 一般地域管辖〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 十、诉讼时效 (10::2 ~ 10::8)
  // 敞口类别: contract_limitation_period
  // ⚠ 10::1(普通诉讼时效)已挂 statute_of_limitations, 不在本表登记范围。
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '10',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第188条, 本项为20年最长保护期的时效管理核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因权利超过最长保护期实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_limitation_period',
    carrier: true,
    legalBasis: ['《民法典》第188条'],
    note: '本项是「诉讼时效管理」类敞口的单点承载项; 同类项(10::3~10::8)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '10',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第189条, 本项为分期履行时效起算的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因起算点争议实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_limitation_period',
    carrier: false,
    legalBasis: ['《民法典》第189条'],
    note: '本项与〈10::2 最长保护期〉属同一敞口类别; 本项金额并入〈10::2 最长保护期〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '10',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第196条, 本项为不适用诉讼时效请求权的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因误用时效抗辩实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_limitation_period',
    carrier: false,
    legalBasis: ['《民法典》第196条'],
    note: '本项与〈10::2 最长保护期〉属同一敞口类别; 本项金额并入〈10::2 最长保护期〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '10',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第194条, 本项为时效中止事由与期间的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因中止主张不成立实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_limitation_period',
    carrier: false,
    legalBasis: ['《民法典》第194条'],
    note: '本项与〈10::2 最长保护期〉属同一敞口类别; 本项金额并入〈10::2 最长保护期〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '10',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第195条, 本项为时效中断事由的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因中断未主张实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_limitation_period',
    carrier: false,
    legalBasis: ['《民法典》第195条'],
    note: '本项与〈10::2 最长保护期〉属同一敞口类别; 本项金额并入〈10::2 最长保护期〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '10',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第197条, 本项为诉讼时效利益不得预先放弃的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因约定放弃时效利益无效实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_limitation_period',
    carrier: false,
    legalBasis: ['《民法典》第197条'],
    note: '本项与〈10::2 最长保护期〉属同一敞口类别; 本项金额并入〈10::2 最长保护期〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '10',
    orderIndex: 8,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第198条, 本项为仲裁时效的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因仲裁时效争议实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_limitation_period',
    carrier: false,
    legalBasis: ['《民法典》第198条'],
    note: '本项与〈10::2 最长保护期〉属同一敞口类别; 本项金额并入〈10::2 最长保护期〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 十一、证据与举证 (11::1 / 11::2 / 11::4 / 11::5 / 11::6 / 11::7)
  // 敞口类别: contract_evidence_chain
  // ⚠ 11::3(举证期限)已挂 missing_performance_evidence, 不在本表登记范围。
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '11',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第66条, 本项为证据类型与可采性范围的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因证据不被采信实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_evidence_chain',
    carrier: true,
    legalBasis: ['《民诉法》第66条'],
    note: '本项是「证据与举证」类敞口的单点承载项; 同类项(11::2/11::4~11::7)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '11',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第67条, 本项为举证责任分配的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因举证不能实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_evidence_chain',
    carrier: false,
    legalBasis: ['《民诉法》第67条'],
    note: '本项与〈11::1 证据类型〉属同一敞口类别; 本项金额并入〈11::1 证据类型〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '11',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第73条, 本项为证据原件与复制件提交的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因证据形式不合规实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_evidence_chain',
    carrier: false,
    legalBasis: ['《民诉法》第73条'],
    note: '本项与〈11::1 证据类型〉属同一敞口类别; 本项金额并入〈11::1 证据类型〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '11',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《最高人民法院关于民事诉讼证据的若干规定》第94条, 本项为电子数据真实性与关联性的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因电子数据不被采信实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_evidence_chain',
    carrier: false,
    legalBasis: [
      '《民诉法》第66条',
      '《最高人民法院关于民事诉讼证据的若干规定》第14条',
      '《最高人民法院关于民事诉讼证据的若干规定》第94条',
    ],
    note: '本项与〈11::1 证据类型〉属同一敞口类别; 本项金额并入〈11::1 证据类型〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '11',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第72条, 本项为公证证据效力的定性核验, 法条规定应当作为认定事实的根据但可被相反证据推翻, 未规定法定赔偿标准; 敞口按实际发生额计量(因公证证据被推翻实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_evidence_chain',
    carrier: false,
    legalBasis: ['《民诉法》第72条'],
    note: '本项与〈11::1 证据类型〉属同一敞口类别; 本项金额并入〈11::1 证据类型〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '11',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《档案法》第13条, 本项为合同档案归档与保管的管理性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因证据灭失导致举证不能实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_evidence_chain',
    carrier: false,
    legalBasis: ['《档案法》第13条', '《档案法》第14条', '《档案法》第21条', '《民法典》第188条'],
    note: '本项与〈11::1 证据类型〉属同一敞口类别; 本项金额并入〈11::1 证据类型〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 十二、保全、执行与上诉 (12::1 ~ 12::6)
  // 敞口类别: contract_preservation_appeal
  // ⚠ 12::7(申请执行期间)已挂 enforcement_period, 不在本表登记范围。
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '12',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第104条, 本项为诉前财产保全的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因保全申请错误实际发生的赔偿与费用), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_preservation_appeal',
    carrier: true,
    legalBasis: ['《民诉法》第104条'],
    note: '本项是「保全、执行与上诉」类敞口的单点承载项; 同类项(12::2~12::6)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '12',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第103条, 本项为诉中财产保全的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因保全错误实际发生的赔偿与费用), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_preservation_appeal',
    carrier: false,
    legalBasis: ['《民诉法》第103条'],
    note: '本项与〈12::1 诉前财产保全〉属同一敞口类别; 本项金额并入〈12::1 诉前财产保全〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '12',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第103条, 本项为行为保全的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因行为保全错误实际发生的赔偿与费用), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_preservation_appeal',
    carrier: false,
    legalBasis: ['《民诉法》第103条'],
    note: '本项与〈12::1 诉前财产保全〉属同一敞口类别; 本项金额并入〈12::1 诉前财产保全〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '12',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第84条, 本项为证据保全的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因证据灭失实际无法实现的金额), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_preservation_appeal',
    carrier: false,
    legalBasis: ['《民诉法》第84条'],
    note: '本项与〈12::1 诉前财产保全〉属同一敞口类别; 本项金额并入〈12::1 诉前财产保全〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '12',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第171条, 本项为上诉期限(判决15日、裁定10日)的程序性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因逾期上诉实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_preservation_appeal',
    carrier: false,
    legalBasis: ['《民诉法》第171条', '《民诉法》第85条'],
    note: '本项与〈12::1 诉前财产保全〉属同一敞口类别; 本项金额并入〈12::1 诉前财产保全〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '12',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民诉法》第216条, 本项为再审申请期限与再审事由的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因未依申请再审实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_preservation_appeal',
    carrier: false,
    legalBasis: ['《民诉法》第210条', '《民诉法》第211条', '《民诉法》第216条'],
    note: '本项与〈12::1 诉前财产保全〉属同一敞口类别; 本项金额并入〈12::1 诉前财产保全〉, 不重复计入总额',
  },

  // ---------------------------------------------------------------
  // 十三、特别事项提示 (13::1 ~ 13::9)
  // 敞口类别: 各类专项合同各成一类(合同之间不互相重复计量)
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第604条, 本项为买卖合同所有权与风险转移时点、检验与质量瑕疵责任的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因标的瑕疵或风险转移争议实际发生的赔偿与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_sale',
    carrier: true,
    legalBasis: [
      '《民法典》第209条',
      '《民法典》第224条',
      '《民法典》第225条',
      '《民法典》第226条',
      '《民法典》第227条',
      '《民法典》第228条',
      '《民法典》第595条',
      '《民法典》第598条',
      '《民法典》第604条',
      '《民法典》第605条',
      '《民法典》第606条',
      '《民法典》第620条',
      '《民法典》第621条',
      '《民法典》第622条',
      '《民法典》第623条',
      '《民法典》第635条',
      '《民法典》第636条',
      '《民法典》第641条',
    ],
    note: '本项是「买卖合同」专项敞口的单点承载项; 专项合同之间不互相合并计量',
  },
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 2,
    kind: 'self-reported',
    formula:
      '质量保证金资金占用敞口 = 已预留质量保证金 {reservedDepositYuan}(元) × 资金占用月利率 {capitalCostMonthlyRate}(比例) × 资金占用月数 {occupiedMonths}(月); 预留比例上限依《建设工程质量保证金管理办法》第2条为工程价款结算总额的3%, 占用成本由企业自报(基数来源: 企业自报)',
    terms: [
      { key: 'reservedDepositYuan', label: '已预留质量保证金', unit: '元', from: 'answer', scale: 1 },
      { key: 'capitalCostMonthlyRate', label: '资金占用月利率', unit: '比例', from: 'answer', scale: 1 },
      { key: 'occupiedMonths', label: '资金占用月数', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'contract_construction',
    carrier: true,
    legalBasis: [
      '《民法典》第788-808条',
      '《最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（一）》第1条',
      '《最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（一）》第41条',
      '《最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（二）》第21条',
      '《建设工程质量保证金管理办法》第2条',
      '《建设工程质量管理条例》第40条',
    ],
    fields: {
      reservedDepositYuan: { type: 'number', label: '已预留质量保证金(元)', min: 0 },
      capitalCostMonthlyRate: { type: 'number', label: '资金占用月利率(比例)', min: 0, max: 1 },
      occupiedMonths: { type: 'number', label: '资金占用月数(月)', min: 0 },
    },
    note: '本项是「建设工程合同」专项敞口的单点承载项; 优先级受偿权(18个月)与缺陷责任期(1年/最长2年)只作定性提示, 不另折算金额',
  },
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 3,
    kind: 'statutory',
    formula:
      '超限利息敞口 = 借款本金 {loanPrincipalYuan}(元) × 超上限利差 {excessRateSpread}(比例) × 超限借款期 {overLimitTermMonths}(月); 法定上限依《最高人民法院关于审理民间借贷案件适用法律若干问题的规定》第25条为合同成立时一年期LPR的4倍(超上限利差 = 约定年利率 - 4×LPR, 由企业按合同填入)',
    terms: [
      { key: 'loanPrincipalYuan', label: '借款本金', unit: '元', from: 'answer', scale: 1 },
      { key: 'excessRateSpread', label: '超上限利差', unit: '比例', from: 'answer', scale: 1 },
      { key: 'overLimitTermMonths', label: '超限借款期', unit: '月', from: 'answer', scale: 1 },
    ],
    expr: 't0 * t1 * t2',
    exposureKey: 'contract_loan',
    carrier: true,
    legalBasis: [
      '《民法典》第667-680条',
      '《商业银行法》第11条',
      '《最高人民法院关于审理民间借贷案件适用法律若干问题的规定》第25条',
    ],
    fields: {
      loanPrincipalYuan: { type: 'number', label: '借款本金(元)', min: 0 },
      excessRateSpread: { type: 'number', label: '超上限利差(比例)', min: 0, max: 1 },
      overLimitTermMonths: { type: 'number', label: '超限借款期(月)', min: 0 },
    },
    note: '⚠ 4倍LPR上限是**民间借贷**口径; 金融机构借款适用金融监管部门的利率规则, 不适用本条上限, 由企业按合同实际利率自行判断',
  },
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第681-702条, 本项为保证合同要素(保证方式、保证范围、保证期间)的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因保证责任实际发生的代偿金额与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_security',
    carrier: false,
    legalBasis: ['《民法典》第681-702条'],
    note: '本项与〈7::1 保证〉属同一敞口类别; 本项金额并入〈7::1 保证〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第735-760条, 本项为融资租赁合同要素(所有权保留、租金构成、租赁物瑕疵、留购价款)的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因租赁物瑕疵或租金争议实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_finance_lease',
    carrier: true,
    legalBasis: ['《民法典》第735-760条'],
    note: '本项是「融资租赁」专项敞口的单点承载项; 专项合同之间不互相合并计量',
  },
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第761-769条, 本项为保理合同(应收账款真实性、明示/暗保理、再保理)的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因应收账款不实实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_factoring',
    carrier: true,
    legalBasis: ['《民法典》第761-769条'],
    note: '本项是「保理合同」专项敞口的单点承载项; 专项合同之间不互相合并计量',
  },
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第919-936条, 本项为委托与服务合同义务(亲自处理、报告、转委托限制、费用与报酬)的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因受托人违约实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_entrust_service',
    carrier: true,
    legalBasis: ['《民法典》第919-936条'],
    note: '本项是「委托/服务合同」专项敞口的单点承载项; 专项合同之间不互相合并计量',
  },
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 8,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《民法典》第843-887条, 本项为技术合同知识产权归属与技术成果保密的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因权属或保密违约实际发生的损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_technology',
    carrier: true,
    legalBasis: ['《民法典》第843-887条'],
    note: '本项是「技术合同」专项敞口的单点承载项; 专项合同之间不互相合并计量',
  },
  {
    module: 'contract',
    chapter: '13',
    orderIndex: 9,
    kind: 'recognition',
    formula:
      '不折算金额 —— 依《商业特许经营管理条例》第21条, 本项为特许经营信息披露与备案义务的定性核验, 法条未规定法定赔偿标准; 敞口按实际发生额计量(因未备案或未披露实际发生的支出与损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_franchise',
    carrier: true,
    legalBasis: [
      '《商业特许经营管理条例》第7条',
      '《商业特许经营管理条例》第8条',
      '《商业特许经营管理条例》第12条',
      '《商业特许经营管理条例》第21条',
    ],
    note: '本项是「特许经营」专项敞口的单点承载项; 专项合同之间不互相合并计量',
  },

  // ---------------------------------------------------------------
  // 十四、合同审核流转 (14::1 ~ 14::7)
  // 敞口类别: contract_internal_process
  // ⚠ 本章 7 项的清单 legalBasis 为**空数组**(企业内部流程要求, 无外部法律条款),
  //   因此 formula 无「法条原文」可引, 也不能新增法条 —— 这里如实说明。
  // ---------------------------------------------------------------
  {
    module: 'contract',
    chapter: '14',
    orderIndex: 1,
    kind: 'recognition',
    formula:
      '不折算金额 —— 本项为企业内部合同审核流程(业务发起)的内部管理要求, 清单依据为空(无对应的外部法律条款), 无可乘的法定金额标准; 敞口按实际发生额计量(因流程缺失导致的实际返工、延期损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_internal_process',
    carrier: true,
    legalBasis: [],
    note: '本项是「合同审核流转」类敞口的单点承载项; 同类项(14::2~14::7)只做定性判定, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '14',
    orderIndex: 2,
    kind: 'recognition',
    formula:
      '不折算金额 —— 本项为企业内部合同审核流程(法务初审)的内部管理要求, 清单依据为空(无对应的外部法律条款), 无可乘的法定金额标准; 敞口按实际发生额计量(因流程缺失导致的实际返工、延期损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_internal_process',
    carrier: false,
    legalBasis: [],
    note: '本项与〈14::1 业务发起〉属同一敞口类别; 本项金额并入〈14::1 业务发起〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '14',
    orderIndex: 3,
    kind: 'recognition',
    formula:
      '不折算金额 —— 本项为企业内部合同审核流程(财务审查)的内部管理要求, 清单依据为空(无对应的外部法律条款), 无可乘的法定金额标准; 敞口按实际发生额计量(因流程缺失导致的实际返工、延期损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_internal_process',
    carrier: false,
    legalBasis: [],
    note: '本项与〈14::1 业务发起〉属同一敞口类别; 本项金额并入〈14::1 业务发起〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '14',
    orderIndex: 4,
    kind: 'recognition',
    formula:
      '不折算金额 —— 本项为企业内部合同审核流程(技术/质量审查)的内部管理要求, 清单依据为空(无对应的外部法律条款), 无可乘的法定金额标准; 敞口按实际发生额计量(因流程缺失导致的实际返工、延期损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_internal_process',
    carrier: false,
    legalBasis: [],
    note: '本项与〈14::1 业务发起〉属同一敞口类别; 本项金额并入〈14::1 业务发起〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '14',
    orderIndex: 5,
    kind: 'recognition',
    formula:
      '不折算金额 —— 本项为企业内部合同审核流程(风控审查)的内部管理要求, 清单依据为空(无对应的外部法律条款), 无可乘的法定金额标准; 敞口按实际发生额计量(因流程缺失导致的实际敞口未被发现损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_internal_process',
    carrier: false,
    legalBasis: [],
    note: '本项与〈14::1 业务发起〉属同一敞口类别; 本项金额并入〈14::1 业务发起〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '14',
    orderIndex: 6,
    kind: 'recognition',
    formula:
      '不折算金额 —— 本项为企业内部合同审核流程(用印审批)的内部管理要求, 清单依据为空(无对应的外部法律条款), 无可乘的法定金额标准; 敞口按实际发生额计量(因流程缺失导致的实际返工、延期损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_internal_process',
    carrier: false,
    legalBasis: [],
    note: '本项与〈14::1 业务发起〉属同一敞口类别; 本项金额并入〈14::1 业务发起〉, 不重复计入总额',
  },
  {
    module: 'contract',
    chapter: '14',
    orderIndex: 7,
    kind: 'recognition',
    formula:
      '不折算金额 —— 本项为企业内部合同审核流程(归档与履行跟踪)的内部管理要求, 清单依据为空(无对应的外部法律条款), 无可乘的法定金额标准; 敞口按实际发生额计量(因流程缺失导致的实际返工、逾期损失), 由专项评估确定',
    terms: [],
    expr: null,
    exposureKey: 'contract_internal_process',
    carrier: false,
    legalBasis: [],
    note: '本项与〈14::1 业务发起〉属同一敞口类别; 本项金额并入〈14::1 业务发起〉, 不重复计入总额',
  },
];
