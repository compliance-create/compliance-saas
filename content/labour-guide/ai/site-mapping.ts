// =====================================================
// 章节映射: 书里的 9篇/37章  ⇄  站点的 labour 模块 12章/79项
//
// ⚠ 为什么需要这张表:
//    书是"按知识点组织的实务书", 站点是"按审核流程组织的清单", 两边**不是一一对应**。
//    直接把书的 37 章当站点章节用, 会和现有 79 项审核清单对不上;
//    直接用书的 214 条答疑顶掉现有 79 项, 又会把站点已经标好的风险等级/量化口径打乱。
//    所以: **书的四大件作为"内容增强层"挂在现有 79 项旁边**, 而不是替换。
//
// ⚠ 本表是**人工对照**的结果, 但两边的章名/项名都取自代码与数据集, 可以核对:
//    站点侧: src/lib/data/labour-items.ts
//    书侧:   content/labour-guide/data/parts.json
//
// ⚠ 标注 gap 的行 = 书里**没有**对应的独立章节, 该站点章节的内容要继续用现有的 79 项。
// =====================================================

export type SiteChapterNo = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

export type MappingRow = {
  /** 站点章序号 */
  site: SiteChapterNo;
  siteTitle: string;
  /** 站点这一章现有的审核项(取自 src/lib/data/labour-items.ts) */
  siteItems: string[];
  /** 书里对应的章 id(p1c1 形式) */
  bookChapterIds: string[];
  /** 书里对应的章名 */
  bookChapterNames: string[];
  /** true = 书里没有对应章节, 该站点章继续只用现有 79 项 */
  gap: boolean;
  /** 接入建议 */
  note: string;
};

export const CHAPTER_MAPPING: MappingRow[] = [
  {
    site: 1,
    siteTitle: '第一章  招聘与入职环节',
    siteItems: ['用工主体资格', '禁止就业歧视', '招聘信息告知', '禁止扣押财物', '职工名册建档', '入职体检合规', '背景调查授权'],
    bookChapterIds: ['p1c1', 'p1c2', 'p1c3', 'p1c4', 'p1c6'],
    bookChapterNames: ['招聘广告', '招聘主体', '背景调查', '体检与录用通知', '入职资料'],
    gap: false,
    note: '招聘广告/背景调查两章的答疑最厚, 可直接补进"禁止就业歧视""招聘信息告知""背景调查授权"三项的依据',
  },
  {
    site: 2,
    siteTitle: '第二章  劳动合同的订立',
    siteItems: ['书面劳动合同签订时限', '合同必备条款', '合同期限类型合法', '无固定期限合同签订', '试用期合规', '合同文本签章与留存', '专项培训与竞业限制', '禁止约定违约金'],
    bookChapterIds: ['p2c1', 'p1c5', 'p5c2', 'p5c3'],
    bookChapterNames: ['劳动合同订立', '试用期', '竞业限制', '专项培训与服务期'],
    gap: false,
    note: '试用期的法定期限表在"表 1-1", 可作为"试用期合规"这项的对照表直接挂上去',
  },
  {
    site: 3,
    siteTitle: '第三章  规章制度与民主管理',
    siteItems: ['规章制度制定程序', '规章制度公示告知', '规章制度内容合法性', '重大事项平等协商', '工会组织与作用'],
    bookChapterIds: ['p7c1', 'p7c2'],
    bookChapterNames: ['规章制度生效要件', '规章制度的制定'],
    gap: false,
    note: '书里有两张流程图(规章制度制定及修订流程图 / 规章制度制定注意事项图), 直接配给这一章',
  },
  {
    site: 4,
    siteTitle: '第四章  工作时间与休息休假',
    siteItems: ['标准工时执行', '特殊工时审批', '加班时限控制', '加班工资支付', '法定节假日落实', '带薪年休假落实', '休假申请与记录'],
    bookChapterIds: ['p4c1', 'p4c2', 'p4c3', 'p4c4', 'p4c5', 'p4c6'],
    bookChapterNames: ['工时考勤', '加班管理', '年休假管理', '病假管理', '医疗期管理', '女职工三期及其他假期'],
    gap: false,
    note: '这一章书里有 6 张流程图/指引图(加班管理流程表/请休假流程表/病假申请流程图/医疗期满用人单位工作流程图等), 是四张流程图最密的一章',
  },
  {
    site: 5,
    siteTitle: '第五章  工资与薪酬支付',
    siteItems: ['工资支付形式与周期', '最低工资保障', '同工同酬', '禁止克扣与拖欠', '工资清单与签收', '假期工资与病假工资', '高温津贴等专项津贴'],
    bookChapterIds: ['p3c1', 'p3c2', 'p3c3'],
    bookChapterNames: ['薪酬架构', '薪酬计算', '薪酬发放'],
    gap: false,
    note: '书里有"薪资结构的拆分思路图""薪酬支付的合法性指引图"两张图, 适合给老板看',
  },
  {
    site: 6,
    siteTitle: '第六章  社会保险与福利',
    siteItems: ['依法参保', '工伤保险与认定', '住房公积金缴纳', '商业保险与福利', '社保关系转移接续'],
    bookChapterIds: ['p6c0'],
    bookChapterNames: ['社会保险'],
    gap: false,
    note: '书里"社会保险"是**整篇即一章**(第六篇), 案例与法条最多; 有"社保实操流程图"',
  },
  {
    site: 7,
    siteTitle: '第七章  劳动安全卫生与特殊保护',
    siteItems: ['劳动安全卫生设施', '劳动防护用品', '岗前与在岗培训', '职业健康检查', '女职工特殊保护', '未成年工特殊保护', '工时与劳动强度'],
    bookChapterIds: [],
    bookChapterNames: [],
    gap: true,
    note: '⚠ 书里**没有**独立的职业安全卫生章(只有医疗期/女职工三期里散着健康检查的内容)。这一章继续用现有 79 项, 别硬套',
  },
  {
    site: 8,
    siteTitle: '第八章  劳动合同的履行与变更',
    siteItems: ['按约履行', '劳动合同变更程序', '客观情况变化与岗位调整', '工资调整合法性', '考勤与劳动纪律执行'],
    bookChapterIds: ['p2c2', 'p2c3'],
    bookChapterNames: ['劳动合同变更', '劳动合同的续订、续延'],
    gap: false,
    note: '书里"劳动合同变更实操流程图""劳动合同临近期满的处理流程图"两张图可直接挂这一章',
  },
  {
    site: 9,
    siteTitle: '第九章  劳动合同的解除与终止',
    siteItems: ['劳动者单方解除', '劳动者被迫解除', '用人单位过错性辞退', '非过错性辞退', '经济性裁员', '不得解除情形', '劳动合同终止情形', '经济补偿计算', '违法解除/终止赔偿', '离职证明与档案转移'],
    bookChapterIds: ['p8c1', 'p8c2', 'p8c3', 'p8c4', 'p8c5', 'p8c6', 'p8c7', 'p8c8', 'p8c9'],
    bookChapterNames: ['协商解除劳动关系', '员工主动辞职', '员工被动辞职', '企业单方解除(过失性辞退)', '企业单方解除(非过错性辞退)', '企业单方解除的手续', '劳动合同终止', '经济性裁员', '离职交接'],
    gap: false,
    note: '书里这一篇有 9 张流程图(协商解除/主动辞职/被迫辞职/严重违规解除/不胜任解除/客观情况重大变化解除/送达/到期后操作指引/经济性裁员), 是流程图最密的一篇',
  },
  {
    site: 10,
    siteTitle: '第十章  劳务派遣、非全日制与灵活用工',
    siteItems: ['劳务派遣单位资质', '劳务派遣用工范围', '同工同酬与社保', '派遣连带责任', '非全日制用工', '外包与灵活用工'],
    bookChapterIds: ['p9c1', 'p9c2', 'p9c3', 'p9c4'],
    bookChapterNames: ['退休返聘用工', '在校实习生用工', '非全日制用工', '劳务外包与劳务派遣'],
    gap: false,
    note: '有"实习生用工管理流程图"可配给第十章',
  },
  {
    site: 11,
    siteTitle: '第十一章  监督检查与争议应对',
    siteItems: ['用工台账与档案管理', '配合行政检查', '加付赔偿金风险', '争议协商与调解', '仲裁时效管理', '群体性事件预案'],
    bookChapterIds: [],
    bookChapterNames: [],
    gap: true,
    note: '⚠ 书里**没有**对应的独立章节, 但 55 个经典案例(简介/焦点/判决/律师解读)本身就是争议应对的素材 —— 建议作为"案例库"挂进来, 而不是当成章节',
  },
  {
    site: 12,
    siteTitle: '第十二章  个人信息保护与新型用工风险',
    siteItems: ['劳动者个人信息保护', '监控与考勤数据', '竞业限制边界', '内部培训与归属', '平台经济与远程办公', '反就业歧视与反骚扰'],
    bookChapterIds: ['p5c1', 'p1c3', 'p5c2'],
    bookChapterNames: ['商业秘密保护', '背景调查', '竞业限制'],
    gap: false,
    note: '书里"背景调查"章讲个人信息授权、"商业秘密保护"讲保密措施与"竞业限制要素表", 可补这三项的依据与表',
  },
];

/** 反查: 站点的某章能拿到书里的哪些章 */
export function bookChaptersForSite(site: SiteChapterNo): MappingRow | undefined {
  return CHAPTER_MAPPING.find((r) => r.site === site);
}

/** 正查: 书里的某章挂在站点的哪一章 */
export function siteForBookChapter(bookChapterId: string): MappingRow | undefined {
  return CHAPTER_MAPPING.find((r) => r.bookChapterIds.includes(bookChapterId));
}

/** 书里没有对应站点章的站点章(需要继续用现有 79 项) */
export const GAPS: MappingRow[] = CHAPTER_MAPPING.filter((r) => r.gap);
