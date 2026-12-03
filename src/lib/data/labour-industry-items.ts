// =====================================================
// 劳动合规模块 - 行业专属审核清单(种子数据)
// 数据来源: docs/INDUSTRY_RISK_TAXONOMY.md(2026-11-27 行业用工风险类型化设计稿)
// 规模: 15 章 54 项(餐饮 8 / 商贸零售 9 / 专业服务 8 / 科技互联网 8 / 建筑劳务 10 / 制造加工 11)
// =====================================================
//
// 这个文件是什么:
//   平台原有 79 项通用劳动用工审核点(见 labour-items.ts), 对所有企业一视同仁 ——
//   餐饮店和精密制造厂看到的是同一张清单, 行业特有的用工地雷(餐饮的健康证、
//   建筑的分包挂靠、制造的计件与高温)一条都没被覆盖。
//   本文件按 6 个行业各补一组**行业专属审核项**, 让最终审核页面因行业而异。
//
// ⚠ 为什么通用项一条不删:
//   通用项是「所有企业都可能踩」的底线, 按行业裁剪等于**主动放过风险** ——
//   删掉社保、加班、未签合同这类通用项, 只看行业差异, 报告会漏掉真正的重灾。
//   所以方案是「通用 79 项(industryScope 为空)+ 行业专属项」并存,
//   差异靠 industryScope 字段区分, 不靠删条目。
//
// ⚠ 为什么行业项一律挂「定性」impactKey(industry_qualitative):
//   金额计算走 impact-engine, 两条路都不能走:
//   1) 复用通用项的 impactKey(如 no_written_contract) → 同一笔损失**计两次**
//      → 报告金额虚高 → 违反平台「不编数字」的红线;
//   2) impactKey 留空 → 当时 computeImpact 会走**兜底公式**
//      (净利 × 0.5%/0.1%/0.02%, 原 impact-engine 的 fallbackByRisk)
//      → 54 项凭空多出净利 10% 左右的金额, 同样是编造。
//      (2026-12-03 起该兜底公式已整体删除, 留空不再造钱;
//       但仍统一挂 industry_qualitative: 报告里要能区分
//       「这项本来就是识别项」与「这项漏配了公式」。)
//   所以行业项统一挂 industry_qualitative: 它在 impactRegistry 里注册了一条
//   **恒返回 0** 的定性规则 → 金额口径与改造前完全一致,
//   行业项只做**风险识别**(报告里分区展示、风险项数因行业而异), 不参与金额计算。
//
// ⚠ 为什么 chapter 必须是纯数字字符串:
//   审核页的章节分组排序是 `.sort(([a], [b]) => Number(a) - Number(b))`,
//   chapter 一旦不是数字, Number() 得到 NaN, 比较结果恒为 false → 排序失效 →
//   侧边栏章节乱序。所以这里只写 '13'~'27', 一个字符都不带前缀后缀。
//   通用项占用 '1'~'12', 行业项从 '13' 起接, 与通用项的稳定键 (chapter, orderIndex)
//   不冲突 —— seed 的幂等更新不会串到用户已有的作答外键。
//
// ⚠ keyPoints 写成可勾选的口径:
//   每一项是「读者照着能判断自己合不合规」的判断点, 不是口号、不是结论。
//   一条 point 覆盖一个独立判断维度, 多个 point 用中文分号「；」分隔。
//
// ⚠ legalBasis 不编条号:
//   查证不到确切条号的, **只写法律名**(如《职业病防治法》《社会保险法》);
//   给了条号的照抄设计稿查证结果。宁可少写, 不许编造。
// =====================================================

import type { ChecklistItemSeed } from '../modules/base';
import { INDUSTRY_QUALITATIVE_IMPACT_KEY } from '../industry-scope';

// 行业项统一用「是否合规 + 现场情况/备注」两个字段。
// 为什么不复制 labour-items.ts 里的那个同名私有函数:
//   它是模块内私有的, 跨文件 import 不到; 复制一份同名私有函数比改公共模块的导出面更安全
//   —— 公共模块是所有模块共用的, 动它的导出面会影响合同/税法模块。
const boolFields = (extra: Record<string, unknown> = {}) => ({
  compliant: { type: 'boolean', label: '是否合规' },
  note: { type: 'text', label: '现场情况/备注' },
  ...extra,
});

/** 行业专属审核项原始定义(impactKey 由导出时统一挂上) */
const industryItemsRaw: ChecklistItemSeed[] = [
  // ============ 第十三章 餐饮门店 · 用工形态与身份认定 (3 项) ============
  {
    chapter: '13',
    chapterTitle: '餐饮门店专属 · 用工形态与身份认定',
    orderIndex: 1,
    title: '钟点工/兼职/实习生的用工形式认定',
    keyPoints: '是否接受门店的排班与考勤管理；是否按门店规章接受考核；报酬由门店还是第三方支付；协议上写「劳务费」「兼职」而实际接受门店管理的，是否仍按劳动关系处理',
    legalBasis: ['《关于确立劳动关系有关事项的通知》第1条'],
    riskLevel: 'HIGH',
    industryScope: 'catering',
    answerSchema: boolFields({}),
  },
  {
    chapter: '13',
    chapterTitle: '餐饮门店专属 · 用工形态与身份认定',
    orderIndex: 2,
    title: '灵活用工平台人员的现场管理与责任边界',
    keyPoints: '平台协议是否写明门店不承担用工责任；排班指挥与现场管理实际由谁负责；发生事故时由谁组织救援并承担费用；门店是否对平台人员实施考勤与安全培训',
    legalBasis: ['《关于确立劳动关系有关事项的通知》', '《劳动合同法》'],
    riskLevel: 'HIGH',
    industryScope: 'catering',
    answerSchema: boolFields({}),
  },
  {
    chapter: '13',
    chapterTitle: '餐饮门店专属 · 用工形态与身份认定',
    orderIndex: 3,
    title: '实习生的岗位限制与禁止加班夜班',
    keyPoints: '是否安排在校生从事与所学专业无关的岗位；是否安排夜班或超过规定时长的加班；是否约定并支付实习报酬；是否办理学校要求的实习协议与备案',
    legalBasis: ['《职业学校学生实习管理规定》'],
    riskLevel: 'MID',
    industryScope: 'catering',
    answerSchema: boolFields({}),
  },

  // ============ 第十四章 餐饮门店 · 排班工时与加班计薪 (3 项) ============
  {
    chapter: '14',
    chapterTitle: '餐饮门店专属 · 排班工时与加班计薪',
    orderIndex: 1,
    title: '营业时段跨越标准工时时的加班认定与审批',
    keyPoints: '营业时段超出标准工时的部分是否被计入加班；排班表之外是否存在未审批的加班；加班是否有书面申请与审批记录；未审批加班发生时是否仍保留考勤证据',
    legalBasis: ['《劳动法》第36条', '《劳动法》第41条'],
    riskLevel: 'HIGH',
    industryScope: 'catering',
    answerSchema: boolFields({}),
  },
  {
    chapter: '14',
    chapterTitle: '餐饮门店专属 · 排班工时与加班计薪',
    orderIndex: 2,
    title: '休息日与法定节假日加班工资倍数执行',
    keyPoints: '休息日加班是否优先安排补休；不能补休时是否按200%支付加班工资；法定节假日加班是否按300%支付；补休安排与加班工资支付凭证是否可追溯到具体日期',
    legalBasis: ['《劳动法》第44条'],
    riskLevel: 'HIGH',
    industryScope: 'catering',
    answerSchema: boolFields({}),
  },
  {
    chapter: '14',
    chapterTitle: '餐饮门店专属 · 排班工时与加班计薪',
    orderIndex: 3,
    title: '夜班、连续在岗天数与休息安排的强制底线',
    keyPoints: '是否保证每日必要的休息与每周休息日；连续在岗天数与延长工作时间是否超过法定上限；夜班之后的休息与调班是否留有记录；连班安排是否经过加班审批',
    legalBasis: ['《劳动法》第38条'],
    riskLevel: 'MID',
    industryScope: 'catering',
    answerSchema: boolFields({}),
  },

  // ============ 第十五章 餐饮门店 · 健康证与食品安全岗位管理 (2 项) ============
  {
    chapter: '15',
    chapterTitle: '餐饮门店专属 · 健康证与食品安全岗位管理',
    orderIndex: 1,
    title: '从业人员健康证明的办理与有效期管理',
    keyPoints: '接触直接入口食品的从业人员是否持有效健康证明；离职或换岗后是否重新办理；证件到期前是否提前提醒；健康证明与岗位的对应关系是否可查到具体人',
    legalBasis: ['《食品安全法》'],
    riskLevel: 'HIGH',
    industryScope: 'catering',
    answerSchema: boolFields({}),
  },
  {
    chapter: '15',
    chapterTitle: '餐饮门店专属 · 健康证与食品安全岗位管理',
    orderIndex: 2,
    title: '食品安全培训与岗位责任落实到人',
    keyPoints: '是否留存食品安全培训与考核记录；每日食品安全检查是否明确到具体责任人；检查发现的问题是否有整改与复核记录；新上岗人员是否先培训后上岗',
    legalBasis: ['《食品安全法》'],
    riskLevel: 'MID',
    industryScope: 'catering',
    answerSchema: boolFields({}),
  },

  // ============ 第十六章 商贸零售 · 促销用工与身份认定 (4 项) ============
  {
    chapter: '16',
    chapterTitle: '商贸零售专属 · 促销用工与身份认定',
    orderIndex: 1,
    title: '大促临时促销员的身份认定与用工形式',
    keyPoints: '由谁招募、谁排班考勤、谁支付报酬；是否签订书面协议并写明用工形式与结算方式；同一促销员跨门店工作时归属哪一家；报酬是否按约定日期全额结清',
    legalBasis: ['《关于确立劳动关系有关事项的通知》第1条'],
    riskLevel: 'HIGH',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },
  {
    chapter: '16',
    chapterTitle: '商贸零售专属 · 促销用工与身份认定',
    orderIndex: 2,
    title: '第三方促销外包的指挥权与责任边界',
    keyPoints: '外包促销人员是否接受本店的日常指挥与考核；发生工伤或欠薪时双方责任如何划分；外包合同是否写明用工责任与事故处理；是否要求外包方为促销人员投保',
    legalBasis: ['《关于确立劳动关系有关事项的通知》', '《工伤保险条例》'],
    riskLevel: 'HIGH',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },
  {
    chapter: '16',
    chapterTitle: '商贸零售专属 · 促销用工与身份认定',
    orderIndex: 3,
    title: '无人店/自助收银的岗位设置与值守责任',
    keyPoints: '是否安排值守与巡检人员；设备故障与顾客受伤时的处置和记录；现金短少的责任划分与盘点记录；夜间无人时段的安保与应急安排；值守人员的岗位职责与交接班记录是否留痕',
    legalBasis: ['《安全生产法》'],
    riskLevel: 'MID',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },
  {
    chapter: '16',
    chapterTitle: '商贸零售专属 · 促销用工与身份认定',
    orderIndex: 4,
    title: '大促期间临时用工的工时与加班上限',
    keyPoints: '临时促销员是否按实际排班计入工时；大促期间每日延长工作时间与每月加班总时长是否超过法定上限；临时用工协议中是否写明工时与加班计薪口径；考勤与加班记录能否追溯到具体促销员',
    legalBasis: ['《劳动法》第41条', '《劳动法》第44条'],
    riskLevel: 'HIGH',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },

  // ============ 第十七章 商贸零售 · 营业安排与门店合同 (3 项) ============
  {
    chapter: '17',
    chapterTitle: '商贸零售专属 · 营业安排与门店合同',
    orderIndex: 1,
    title: '商场营业时间与员工排班时长的匹配',
    keyPoints: '商场统一营业时间下各岗位的实际排班时长；是否存在长期超时排班；休息日是否集中在少数员工身上；排班调整是否提前公示并留有记录；排班表是否与考勤记录一一对应',
    legalBasis: ['《劳动法》第36条'],
    riskLevel: 'MID',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },
  {
    chapter: '17',
    chapterTitle: '商贸零售专属 · 营业安排与门店合同',
    orderIndex: 2,
    title: '门店租赁/商场扣点合同中的代扣代缴与用工责任条款',
    keyPoints: '合同是否约定社保与个税的代扣代缴方式；扣点是否按含人工成本的口径计算；合同是否把用工责任转嫁给商场或租赁方；代扣金额与实际应发工资是否可核对',
    legalBasis: ['《劳动合同法》'],
    riskLevel: 'MID',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },
  {
    chapter: '17',
    chapterTitle: '商贸零售专属 · 营业安排与门店合同',
    orderIndex: 3,
    title: '撤柜、闭店、转租时的员工安置与补偿口径',
    keyPoints: '撤柜或闭店是否提前告知员工；是否有人工安置预案与转岗安排；合同解除的情形与经济补偿的支付安排；工资与补偿的支付时点和凭证是否明确',
    legalBasis: ['《劳动合同法》第40条', '《劳动合同法》第46条', '《劳动合同法》第47条'],
    riskLevel: 'HIGH',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },

  // ============ 第十八章 商贸零售 · 赊账与代销边界 (2 项) ============
  {
    chapter: '18',
    chapterTitle: '商贸零售专属 · 赊账与代销边界',
    orderIndex: 1,
    title: '员工代收货款、垫付与赊账的权限与对账留痕',
    keyPoints: '员工代收现金或垫付货款是否有书面授权与限额；赊账客户是否由员工个人决定；每日对账记录与差异处理是否留存；发生坏账时责任如何认定',
    legalBasis: ['《工资支付暂行规定》'],
    riskLevel: 'MID',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },
  {
    chapter: '18',
    chapterTitle: '商贸零售专属 · 赊账与代销边界',
    orderIndex: 2,
    title: '厂商驻店人员的身份认定与结算方式',
    keyPoints: '厂商派驻的促销、理货人员是否接受本店的排班与考核；结算写成「代销费」「场地费」还是工资；是否存在由厂商发薪却按本店管理的情形；发生欠薪或工伤时由谁承担责任',
    legalBasis: ['《关于确立劳动关系有关事项的通知》第1条', '《劳动合同法》'],
    riskLevel: 'MID',
    industryScope: 'retail',
    answerSchema: boolFields({}),
  },

  // ============ 第十九章 专业服务 · 合伙人、顾问与自由职业者 (3 项) ============
  {
    chapter: '19',
    chapterTitle: '专业服务专属 · 合伙人、顾问与自由职业者',
    orderIndex: 1,
    title: '出资合伙人与劳动者的身份区分与债务责任',
    keyPoints: '出资人是否参与日常劳动并接受内部管理；合伙协议是否写明对外债务的分担方式；退伙结算与出资处理是否明确；合伙人是否同时签署劳动合同',
    legalBasis: ['《民法典》', '《劳动合同法》'],
    riskLevel: 'HIGH',
    industryScope: 'service',
    answerSchema: boolFields({}),
  },
  {
    chapter: '19',
    chapterTitle: '专业服务专属 · 合伙人、顾问与自由职业者',
    orderIndex: 2,
    title: '顾问/自由职业者的从属性认定',
    keyPoints: '是否接受本机构的指令并纳入内部流程；是否纳入考勤或考核体系；服务费结算是否与考勤工时挂钩；报酬是否按期固定支付；工作成果是否由本机构对外交付并署名',
    legalBasis: ['《关于确立劳动关系有关事项的通知》第1条'],
    riskLevel: 'HIGH',
    industryScope: 'service',
    answerSchema: boolFields({}),
  },
  {
    chapter: '19',
    chapterTitle: '专业服务专属 · 合伙人、顾问与自由职业者',
    orderIndex: 3,
    title: '顾问费/项目服务费的结算证据与交付验收留痕',
    keyPoints: '是否有书面承揽或服务协议；交付物是否有验收记录；付款凭证与工作量依据是否对应；发票金额与结算金额是否一致；是否留存能证明实际投入工时的原始记录',
    legalBasis: ['《劳动合同法》'],
    riskLevel: 'MID',
    industryScope: 'service',
    answerSchema: boolFields({}),
  },

  // ============ 第二十章 专业服务 · 保密、竞业与成果归属 (5 项) ============
  {
    chapter: '20',
    chapterTitle: '专业服务专属 · 保密、竞业与成果归属',
    orderIndex: 1,
    title: '竞业限制的人员范围、期限与补偿约定',
    keyPoints: '竞业约定是否只覆盖高管、高级技术人员和其他负有保密义务的人员；约定期限是否超过2年；离职后是否按月支付经济补偿；未约定补偿时是否按离职前12个月平均工资的30%且不低于当地最低工资确定；连续三个月未支付补偿时劳动者是否可解除约定',
    legalBasis: ['《劳动合同法》第23条', '《劳动合同法》第24条'],
    riskLevel: 'HIGH',
    industryScope: 'service',
    answerSchema: boolFields({}),
  },
  {
    chapter: '20',
    chapterTitle: '专业服务专属 · 保密、竞业与成果归属',
    orderIndex: 2,
    title: '保密协议的范围、期限与违约责任',
    keyPoints: '保密信息是否具体列举而非笼统表述；是否覆盖客户名单、项目底稿、模板库与交付源文件；保密期限是否明确；违约责任条款是否可实际执行；离职时保密义务是否书面延续',
    legalBasis: ['《劳动合同法》第23条', '《反不正当竞争法》第10条'],
    riskLevel: 'HIGH',
    industryScope: 'service',
    answerSchema: boolFields({}),
  },
  {
    chapter: '20',
    chapterTitle: '专业服务专属 · 保密、竞业与成果归属',
    orderIndex: 3,
    title: '客户名单、模板与交付源文件的权属约定',
    keyPoints: '职务作品与外包交付物的权属归属是否书面明确；使用第三方素材是否另有约定；离职或退伙时源文件与工作账号的交接义务；成果的署名与使用范围是否写明',
    legalBasis: ['《著作权法》'],
    riskLevel: 'HIGH',
    industryScope: 'service',
    answerSchema: boolFields({}),
  },
  {
    chapter: '20',
    chapterTitle: '专业服务专属 · 保密、竞业与成果归属',
    orderIndex: 4,
    title: '离职/退伙交接清单与留痕',
    keyPoints: '交接清单是否书面化并由双方签字；交接内容是否覆盖资料、账号、印章与客户；交接完成时间与责任终止时点是否可证明；是否存在未完成交接即离职的情形',
    legalBasis: ['《劳动合同法》'],
    riskLevel: 'MID',
    industryScope: 'service',
    answerSchema: boolFields({}),
  },
  {
    chapter: '20',
    chapterTitle: '专业服务专属 · 保密、竞业与成果归属',
    orderIndex: 5,
    title: '同一客户/同一赛道对手的利益冲突披露与隔离',
    keyPoints: '是否有书面的利益冲突申报与回避机制；同一客户由多个团队对接时由谁协调；顾问同时服务同赛道对手是否向机构披露；保密信息在团队之间如何隔离',
    legalBasis: ['《反不正当竞争法》'],
    riskLevel: 'MID',
    industryScope: 'service',
    answerSchema: boolFields({}),
  },

  // ============ 第二十一章 科技互联网 · 灵活用工与外包边界 (4 项) ============
  {
    chapter: '21',
    chapterTitle: '科技互联网专属 · 灵活用工与外包边界',
    orderIndex: 1,
    title: '外包团队的现场指挥权与工伤责任划分',
    keyPoints: '外包人员是否接受本方的现场指挥与排班；发生事故时由谁组织救援与承担费用；外包合同是否约定工伤责任与保险要求；是否核验承包方为作业人员投保',
    legalBasis: ['《关于确立劳动关系有关事项的通知》第4条', '《工伤保险条例》'],
    riskLevel: 'HIGH',
    industryScope: 'tech',
    answerSchema: boolFields({}),
  },
  {
    chapter: '21',
    chapterTitle: '科技互联网专属 · 灵活用工与外包边界',
    orderIndex: 2,
    title: '众包/平台人员的保险覆盖与个税代扣',
    keyPoints: '报酬支付是否与个税申报口径一致；是否取得发票或代扣凭证；是否安排意外保险等保障措施；平台人员的报酬支付凭证是否可追溯到个人；结算周期与代扣税款是否按期划付',
    legalBasis: ['《个人所得税法》'],
    riskLevel: 'HIGH',
    industryScope: 'tech',
    answerSchema: boolFields({}),
  },
  {
    chapter: '21',
    chapterTitle: '科技互联网专属 · 灵活用工与外包边界',
    orderIndex: 3,
    title: '灵活用工的参保地与缴费基数口径',
    keyPoints: '参保主体与参保地如何确定；缴费基数按什么口径申报；申报基数是否在当地上下限范围内；人员增减是否在规定期限内办理增减员；社保缴费凭证是否按人留存',
    legalBasis: ['《社会保险法》'],
    riskLevel: 'HIGH',
    industryScope: 'tech',
    answerSchema: boolFields({}),
  },
  {
    chapter: '21',
    chapterTitle: '科技互联网专属 · 灵活用工与外包边界',
    orderIndex: 4,
    title: '远程与混合办公的工时认定与加班管理',
    keyPoints: '远程办公是否执行工时记录与考勤要求；居家期间发生加班如何认定与支付；远程期间的休息日安排与休息时间是否明确；加班审批与工作记录是否留痕',
    legalBasis: ['《劳动法》第36条', '《劳动法》第41条'],
    riskLevel: 'MID',
    industryScope: 'tech',
    answerSchema: boolFields({}),
  },

  // ============ 第二十二章 科技互联网 · 竞业、知识产权与股权 (4 项) ============
  {
    chapter: '22',
    chapterTitle: '科技互联网专属 · 竞业、知识产权与股权',
    orderIndex: 1,
    title: '竞业限制条款的可执行性',
    keyPoints: '竞业约定是否圈定到具体岗位与具体人员；约定期限是否超过2年；补偿标准与支付方式是否明确；未约定补偿时是否按离职前12个月平均工资的30%且不低于当地最低工资确定',
    legalBasis: ['《劳动合同法》第23条', '《劳动合同法》第24条'],
    riskLevel: 'HIGH',
    industryScope: 'tech',
    answerSchema: boolFields({}),
  },
  {
    chapter: '22',
    chapterTitle: '科技互联网专属 · 竞业、知识产权与股权',
    orderIndex: 2,
    title: '职务作品、职务发明的权属约定',
    keyPoints: '劳动合同与保密协议是否写明代码、设计稿与发明成果的归属；员工使用个人设备与个人账号开发时的归属是否另行约定；离职后成果交付与配合办理手续的义务；是否保留创作过程与版本记录',
    legalBasis: ['《著作权法》', '《专利法》'],
    riskLevel: 'HIGH',
    industryScope: 'tech',
    answerSchema: boolFields({}),
  },
  {
    chapter: '22',
    chapterTitle: '科技互联网专属 · 竞业、知识产权与股权',
    orderIndex: 3,
    title: '开源组件与第三方素材的授权合规与台账',
    keyPoints: '是否建立第三方组件与素材的台账；许可证类型是否与商业使用方式匹配；是否记录版本与来源；许可证发生变更时是否重新评估；引入前是否经过法务或合规审核并留痕',
    legalBasis: ['《著作权法》'],
    riskLevel: 'HIGH',
    industryScope: 'tech',
    answerSchema: boolFields({}),
  },
  {
    chapter: '22',
    chapterTitle: '科技互联网专属 · 竞业、知识产权与股权',
    orderIndex: 4,
    title: '股权激励的授予、成熟、离职回购条款',
    keyPoints: '授予条件与成熟节奏是否写明；离职时的回购价格与流程是否按公司实际情况约定；回购价款的支付安排是否明确；激励文件是否履行内部决策程序',
    legalBasis: ['《公司法》'],
    riskLevel: 'MID',
    industryScope: 'tech',
    answerSchema: boolFields({}),
  },

  // ============ 第二十三章 建筑劳务 · 分包、挂靠与用工主体责任 (5 项) ============
  {
    chapter: '23',
    chapterTitle: '建筑劳务专属 · 分包、挂靠与用工主体责任',
    orderIndex: 1,
    title: '违法转包/分包给无资质主体时的用工主体责任',
    keyPoints: '是否存在转包、违法分包或挂靠；承包主体是否具备用工主体资格；发生事故时由谁承担工伤保险责任；是否在合同中明确各方的责任边界；实际施工人是否与合同约定一致',
    legalBasis: ['《关于确立劳动关系有关事项的通知》第4条'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },
  {
    chapter: '23',
    chapterTitle: '建筑劳务专属 · 分包、挂靠与用工主体责任',
    orderIndex: 2,
    title: '用工主体责任的边界',
    keyPoints: '是否理解用工主体责任限于工资报酬支付与工伤保险赔偿；是否误将用工主体责任等同于应当签订劳动合同与缴纳社保；工程款与人工费是否按约定支付给实际施工人；是否以承担主体责任为由放弃其他法定责任',
    legalBasis: ['《关于确立劳动关系有关事项的通知》', '《工伤保险条例》'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },
  {
    chapter: '23',
    chapterTitle: '建筑劳务专属 · 分包、挂靠与用工主体责任',
    orderIndex: 3,
    title: '分包对象资质审核与留痕',
    keyPoints: '分包前是否核验资质证书与安全生产许可证；是否核对项目负责人与特种作业人员的配备；审核记录与核验资料是否留档；资质到期后是否重新审核',
    legalBasis: ['《建筑法》'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },
  {
    chapter: '23',
    chapterTitle: '建筑劳务专属 · 分包、挂靠与用工主体责任',
    orderIndex: 4,
    title: '挂靠经营与出借资质的行政与民事责任',
    keyPoints: '是否存在以出借资质方式承揽工程；实际组织施工的人是否具备相应资质；项目印章与账户管理是否与实际施工人脱钩；发现挂靠情形后是否停止合作并留存证据',
    legalBasis: ['《建筑法》'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },
  {
    chapter: '23',
    chapterTitle: '建筑劳务专属 · 分包、挂靠与用工主体责任',
    orderIndex: 5,
    title: '工伤认定不以存在劳动关系为前提',
    keyPoints: '是否理解违法分包情形下工人仍可申请工伤认定；考勤、工资支付、安全交底与现场管理记录是否留存；是否明确工伤申请的责任人与协助流程；工人自行申请工伤时的配合机制是否建立',
    legalBasis: ['《关于执行〈工伤保险条例〉若干问题的意见》', '《人力资源社会保障部关于执行〈工伤保险条例〉若干问题的意见（三）》'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },

  // ============ 第二十四章 建筑劳务 · 工伤参保与工资支付 (5 项) ============
  {
    chapter: '24',
    chapterTitle: '建筑劳务专属 · 工伤参保与工资支付',
    orderIndex: 1,
    title: '工伤保险项目参保的办理与覆盖范围',
    keyPoints: '是否按项目办理工伤保险参保；覆盖范围是否包含专业承包单位与劳务分包单位使用的工人；参保信息是否与实际用工人数一致；新增进场人员是否及时纳入保障',
    legalBasis: ['《工伤保险条例》'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },
  {
    chapter: '24',
    chapterTitle: '建筑劳务专属 · 工伤参保与工资支付',
    orderIndex: 2,
    title: '工资代发与「表、账、钱、证」一一对应',
    keyPoints: '是否由项目或公司账户按实名名单代发工资；工资表、考勤记录、签收单与转账凭证能否一一对应；是否存在现金发放而无签收凭证；代发金额与工资表金额是否一致',
    legalBasis: ['《工资支付暂行规定》'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },
  {
    chapter: '24',
    chapterTitle: '建筑劳务专属 · 工伤参保与工资支付',
    orderIndex: 3,
    title: '实名制工资表、考勤、签收与转账凭证的留存',
    keyPoints: '实名制与工资专户是否落实；工资表与支付凭证的留存期限是否满足规定要求；考勤与签收记录是否同步留存；离职人员工资记录是否移交并归档',
    legalBasis: ['《保障农民工工资支付条例》'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },
  {
    chapter: '24',
    chapterTitle: '建筑劳务专属 · 工伤参保与工资支付',
    orderIndex: 4,
    title: '工伤认定的申报主体与时限',
    keyPoints: '单位是否明确由谁在30日内提出工伤认定申请；工人自行申请1年的时限是否有内部预警；工人自行申请的情形是否有人跟进协助；申报材料是否同步告知员工',
    legalBasis: ['《工伤保险条例》第17条'],
    riskLevel: 'MID',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },
  {
    chapter: '24',
    chapterTitle: '建筑劳务专属 · 工伤参保与工资支付',
    orderIndex: 5,
    title: '安全生产培训、持证上岗与事故报告',
    keyPoints: '入场安全教育与三级安全教育是否留痕；特种作业人员是否持证上岗且证件在有效期内；事故是否按规定上报并配合调查；隐患排查与整改记录是否留存',
    legalBasis: ['《安全生产法》'],
    riskLevel: 'HIGH',
    industryScope: 'construction',
    answerSchema: boolFields({}),
  },

  // ============ 第二十五章 制造加工 · 计件工资与工时 (3 项) ============
  {
    chapter: '25',
    chapterTitle: '制造加工专属 · 计件工资与工时',
    orderIndex: 1,
    title: '计件工资的加班费计算口径与制度依据',
    keyPoints: '计件规则与单价构成是否写入薪酬制度；定额任务量如何确定并经民主程序确认；完成定额任务后延长工作时间的加班费如何计发；计件工资与加班工资是否分别列明',
    legalBasis: ['《劳动法》第44条'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
  {
    chapter: '25',
    chapterTitle: '制造加工专属 · 计件工资与工时',
    orderIndex: 2,
    title: '产量未达标时扣减工资的合法性',
    keyPoints: '扣减依据是否来自经民主程序制定并公示的规章制度；扣减的计算规则是否事先告知；是否出现任意扣减或变相罚款；扣减后的工资是否低于当地最低工资标准',
    legalBasis: ['《工资支付暂行规定》'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
  {
    chapter: '25',
    chapterTitle: '制造加工专属 · 计件工资与工时',
    orderIndex: 3,
    title: '轮班制与加班上限的执行',
    keyPoints: '轮班是否适用综合计算工时制并经审批；每日延长工作时间与每月加班总时长是否超限；加班是否有书面审批；轮班交接与休息时间是否留有记录',
    legalBasis: ['《劳动法》第41条'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },

  // ============ 第二十六章 制造加工 · 高温作业与季节性赶工 (4 项) ============
  {
    chapter: '26',
    chapterTitle: '制造加工专属 · 高温作业与季节性赶工',
    orderIndex: 1,
    title: '高温津贴的发放条件、标准与工资总额列明',
    keyPoints: '日最高气温35℃以上室外露天作业或室内无法降至33℃以下时是否发放津贴；津贴标准与发放月份是否符合省级规定；是否在工资清单中单独列明；是否纳入工资总额口径',
    legalBasis: ['《防暑降温措施管理办法》'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
  {
    chapter: '26',
    chapterTitle: '制造加工专属 · 高温作业与季节性赶工',
    orderIndex: 2,
    title: '高温天气分级管控',
    keyPoints: '气温40℃以上是否停止室外露天作业；37℃至40℃时全天作业是否不超过6小时并避开最高气温时段3小时；35℃以上是否禁止安排加班；高温应急方案与停工记录是否留存',
    legalBasis: ['《防暑降温措施管理办法》'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
  {
    chapter: '26',
    chapterTitle: '制造加工专属 · 高温作业与季节性赶工',
    orderIndex: 3,
    title: '不得以防暑降温物资充抵高温津贴',
    keyPoints: '防暑饮料与药品是否免费提供给高温作业人员；是否存在以物资折抵津贴的情形；是否因发放津贴而降低原有工资标准；发放记录是否可追溯到具体人员',
    legalBasis: ['《防暑降温措施管理办法》'],
    riskLevel: 'MID',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
  {
    chapter: '26',
    chapterTitle: '制造加工专属 · 高温作业与季节性赶工',
    orderIndex: 4,
    title: '怀孕女职工与未成年工的高温作业禁令',
    keyPoints: '35℃以上高温天气是否排除了怀孕女职工与未成年工的室外露天作业；33℃以上工作场所是否也排除了这两类人员；排班表能否证明禁令被实际执行；是否存在顶岗替班规避禁令的情形',
    legalBasis: ['《防暑降温措施管理办法》', '《女职工劳动保护特别规定》'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },

  // ============ 第二十七章 制造加工 · 职业病与特殊用工 (4 项) ============
  {
    chapter: '27',
    chapterTitle: '制造加工专属 · 职业病与特殊用工',
    orderIndex: 1,
    title: '职业病危害因素告知与岗前/在岗/离岗体检',
    keyPoints: '噪声、粉尘、化学品等岗位是否逐岗告知危害因素；岗前、在岗与离岗体检是否按要求安排并保存结果；体检是否由有资质的机构承担；职业禁忌证人员的调岗处理是否留痕',
    legalBasis: ['《职业病防治法》'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
  {
    chapter: '27',
    chapterTitle: '制造加工专属 · 职业病与特殊用工',
    orderIndex: 2,
    title: '职业健康监护档案的建立与保存',
    keyPoints: '是否建立职业健康监护档案并书面告知劳动者；档案的保存期限是否满足规定；调岗与复岗是否按新的危害因素重新体检；档案是否可随时提供给劳动者查阅',
    legalBasis: ['《职业病防治法》'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
  {
    chapter: '27',
    chapterTitle: '制造加工专属 · 职业病与特殊用工',
    orderIndex: 3,
    title: '劳务派遣的辅助性/临时性/替代性审查',
    keyPoints: '派遣岗位是否属于辅助性、临时性或替代性岗位；派遣人数是否不超过用工总量的10%；同工同酬是否落实；派遣协议与派遣手续是否齐备；派遣人员是否纳入本单位日常管理',
    legalBasis: ['《劳务派遣暂行规定》'],
    riskLevel: 'HIGH',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
  {
    chapter: '27',
    chapterTitle: '制造加工专属 · 职业病与特殊用工',
    orderIndex: 4,
    title: '异地用工的参保地与工伤待遇先行支付',
    keyPoints: '外省籍员工的参保地如何确定；是否在用工所在地依法参保；发生工伤时由谁先行垫付待遇；先行支付的时限与凭证是否留存；工伤认定材料与就医票据是否由单位统一收集',
    legalBasis: ['《社会保险法》', '《工伤保险条例》'],
    riskLevel: 'MID',
    industryScope: 'manufacturing',
    answerSchema: boolFields({}),
  },
];

/**
 * 行业专属审核项(导出)
 *
 * ⚠ impactKey 在这里**统一**挂上, 不在 54 条里各写一遍:
 *   写在数组里的话, 以后加项的人很可能忘挂 → 那一项就会落进
 *   impact-engine 的兜底公式(净利 × 0.5%) → 金额凭空多一笔。
 *   在导出这一步统一挂, 新增项漏不掉。
 */
export const labourIndustryItems: ChecklistItemSeed[] = industryItemsRaw.map((it) => ({
  ...it,
  impactKey: INDUSTRY_QUALITATIVE_IMPACT_KEY,
}));
