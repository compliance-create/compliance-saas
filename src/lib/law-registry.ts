// =====================================================
// 统一法条表 —— 全站唯一的「规范级」法律依据来源 (2026-12-01)
//
// ⚠⚠⚠ **为什么要有这张表**
//   站点上原本有**三套**互不相认的法律依据写法:
//     ① 实务库展示层 (content/labour-guide/datasets/5-site-safe.json)
//        —— 43 个法名 / 154 条条文级引用
//     ② 劳动用工合规清单 (src/lib/data/labour-items.ts + labour-industry-items.ts)
//        —— 133 项 / 136 种不同写法
//     ③ 法条校验器 (src/lib/legal-citation-check.ts) 的名称别名表
//        —— 只认民法典/民诉法/仲裁法 + 劳动法系**一部分**
//   结果: 同一个规范在不同页面叫不同名字; 引用格式 `第8条` / `第12、13条` /
//   `第12-15条` / `第40条第3项` 混用; **已废止的规范照样出现在依据里**;
//   地方性法规与全国口径混在一起, 全国客户会误以为通用。
//
//   这张表把三者**归一**: 一个规范 = 一个简称(= 引用键 = 页面显示名)、
//   一套效力层级 / 时效状态 / 适用范围标注。
//
// ⚠ **为什么它是"派生层"而不是改写源**
//   实务库那一侧的内容是书派生的展示层(版权红线: 不得改写、不得入库原始素材),
//   清单那一侧是已入库的生产数据。所以统一的方式是**在旁边加一层**,
//   让两边的引用都指向同一张表, 而不是把两边的文本改写成同一个文件。
//
// ⚠ **法律名称归一的老规矩不许破**
//   认不出的法律名 **不许偷偷换成别的法**(见 normalizeLawName)。
//   归一失败 = 守卫判红, 由人处理, 不是由程序猜。
//
// ⚠ **时效性 —— 本表是唯一权威**
//   实务库的法条是**书内快照**, 不代表现行有效版本(见 content/labour-guide/README.md)。
//   本表的 status 是唯一回答"这条依据现在还有效吗"的地方;
//   status 标为 repealed / superseded 的, 一律不许作为审核依据引用。
//   核查基准日 2026-12-01; 未核实项 status='unknown' + verified=false,
//   守卫会把它们单列成「待核实」清单(不判红, 但也不许说"现行有效")。
//
// 口径与纪律见 content/labour-guide/docs/COPYRIGHT.md 与 AGENTS.md。
// =====================================================

// ---------- 效力层级 ----------

/**
 * 规范的效力层级 —— 决定它在报告里怎么标。
 * ⚠ 本表**不做**冲突裁决, 只如实标注层级。
 */
export type LawLevel =
  | 'law'                    // 法律 (全国人大及其常委会)
  | 'administrative-regulation' // 行政法规 (国务院)
  | 'department-rule'        // 部门规章 (部委令)
  | 'judicial-interpretation' // 司法解释 (最高人民法院)
  | 'local-regulation'       // 地方性法规 (省/设区的市人大及其常委会)
  | 'local-government-rule'  // 地方政府规章 (省/市政府)
  | 'normative-document'     // 规范性文件 (部委文件, 无规章位阶)
  | 'judicial-guidance'      // 司法文件 / 审判指引 / 法院意见 (不具普遍约束力)
  ;

/** 人读的层级标签 */
export const LAW_LEVEL_LABELS: Record<LawLevel, string> = {
  law: '法律',
  'administrative-regulation': '行政法规',
  'department-rule': '部门规章',
  'judicial-interpretation': '司法解释',
  'local-regulation': '地方性法规',
  'local-government-rule': '地方政府规章',
  'normative-document': '规范性文件',
  'judicial-guidance': '司法指引',
};

// ---------- 时效状态 ----------

/**
 * - in-force    现行有效, 且没有修正记录
 * - amended     现行有效, 有过修正 (lastAmended 有值)
 * - superseded  被其他规范**替代**
 * - repealed    **已废止**
 * - unknown     未核实 —— 守卫要把它挑出来, 不能当成"有效"
 */
export type LawStatus = 'in-force' | 'amended' | 'superseded' | 'repealed' | 'unknown';

/** 人读的时效标签 */
export const LAW_STATUS_LABELS: Record<LawStatus, string> = {
  'in-force': '现行有效',
  amended: '现行有效(有修正)',
  superseded: '已被替代',
  repealed: '已废止',
  unknown: '待核实',
};

/** 还能不能当审核依据 */
export function isUsableAsBasis(status: LawStatus): boolean {
  return status === 'in-force' || status === 'amended';
}

// ---------- 规范条目 ----------

export type LawEntry = {
  /** 规范简称 —— 同时是引用串里显示的名字与引用键 */
  shortName: string;
  /**
   * 对外显示名 —— 只在"简称不足以指认"时才需要(如司法解释、地方司法文件)。
   * ⚠ 不填就用 shortName。
   */
  displayName?: string;
  /** 规范全称(官方表述) */
  fullName: string;
  /** 效力层级 */
  level: LawLevel;
  /** 时效状态 */
  status: LawStatus;
  /** 施行日期 YYYY-MM-DD */
  effectiveDate?: string;
  /** 最近一次修正日期 YYYY-MM-DD */
  lastAmended?: string;
  /**
   * 适用地区 —— **只对地方性法规/地方政府规章/地方司法文件填**。
   * undefined = 全国适用。
   */
  region?: string;
  /** 被哪部规范替代(status='superseded'/'repealed' 时填对方的简称) */
  supersededBy?: string;
  /** 已失效的条文号(同一规范内部) */
  invalidArticles?: number[];
  /** 补充说明(只对有坑的条目写) */
  note?: string;
  /**
   * 是否已联网核实过时效。
   * ⚠ false = 还没核 —— 守卫会把它列进「待核实」清单, 但**不判红**
   *   (信息不全不等于内容错误)。核完改成 true。
   */
  verified?: boolean;
};

// =====================================================
// 规范表本体
// =====================================================
//
// ⚠ 口径:
//   1. 收录范围 =
//        · 劳动用工实务库 + 劳动用工合规清单 两边引用到的全部规范
//        · 税务合规清单引用到的规范 (2026-12-01 起 —— 那批依据里**有已废止的
//          《增值税暂行条例》**, 不收进表里就没法用机械守卫挡住)
//      **合同模块的法条仍不在本表** —— 它有 12 处依据根本不是法条(企业内部规定、
//      "相关单行法"这类泛指), 归一口径要单独定(见 AGENTS.md 第 0 步记录)。
//   2. 地方性法规**保留但标注适用范围** —— 全国通用项为主, 地方项明确标
//      「仅××地区适用」, 不让全国客户误以为通用。
//   3. 简称 = 页面显示名 = 引用键 = 归一后的返回值, 三者同一个, 杜绝两套名字。
// =====================================================

export const LAW_REGISTRY: Record<string, LawEntry> = {
  // ---------- 法律 ----------
  劳动法: {
    shortName: '劳动法',
    fullName: '中华人民共和国劳动法',
    level: 'law',
    status: 'amended',
    effectiveDate: '1995-01-01',
    lastAmended: '2018-12-29',
    note: '1994 年通过, 2009 年、2018 年两次修正。2025-01-01 起施行的《关于实施渐进式延迟法定退休年龄的决定》会影响退休年龄与劳动合同终止相关计算, 但那是配套决定, 不是对《劳动法》的修正。',
    verified: true,
  },
  劳动合同法: {
    shortName: '劳动合同法',
    fullName: '中华人民共和国劳动合同法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2008-01-01',
    lastAmended: '2012-12-28',
    note: '2007 年通过, 2012 年修正(修正内容自 2013-07-01 施行)。',
    verified: true,
  },
  劳动合同法实施条例: {
    shortName: '劳动合同法实施条例',
    fullName: '中华人民共和国劳动合同法实施条例',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2008-09-18',
    note: '国务院令第535号 —— 公布之日起施行, 未作修正。',
    verified: true,
  },
  社会保险法: {
    shortName: '社会保险法',
    fullName: '中华人民共和国社会保险法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2011-07-01',
    lastAmended: '2018-12-29',
    verified: true,
  },
  工会法: {
    shortName: '工会法',
    fullName: '中华人民共和国工会法',
    level: 'law',
    status: 'amended',
    effectiveDate: '1992-04-03',
    lastAmended: '2021-12-24',
    verified: true,
  },
  就业促进法: {
    shortName: '就业促进法',
    fullName: '中华人民共和国就业促进法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2008-01-01',
    lastAmended: '2015-04-24',
    verified: true,
  },
  职业病防治法: {
    shortName: '职业病防治法',
    fullName: '中华人民共和国职业病防治法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2002-05-01',
    lastAmended: '2017-11-27',
    verified: false,
  },
  安全生产法: {
    shortName: '安全生产法',
    fullName: '中华人民共和国安全生产法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2002-11-01',
    lastAmended: '2021-06-10',
    note: '2021 年修正自 2021-09-01 起施行。',
    verified: false,
  },
  个人信息保护法: {
    shortName: '个人信息保护法',
    fullName: '中华人民共和国个人信息保护法',
    level: 'law',
    status: 'in-force',
    effectiveDate: '2021-11-01',
    verified: false,
  },
  劳动争议调解仲裁法: {
    shortName: '劳动争议调解仲裁法',
    fullName: '中华人民共和国劳动争议调解仲裁法',
    level: 'law',
    status: 'in-force',
    effectiveDate: '2008-05-01',
    verified: true,
  },
  妇女权益保障法: {
    shortName: '妇女权益保障法',
    fullName: '中华人民共和国妇女权益保障法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2023-01-01',
    lastAmended: '2022-10-30',
    verified: true,
  },
  人口与计划生育法: {
    shortName: '人口与计划生育法',
    fullName: '中华人民共和国人口与计划生育法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2002-09-01',
    lastAmended: '2021-08-20',
    note: '⚠ 2025 年**未**修订(常见误传)。2025 年的配套是政策文件(育儿补贴制度实施方案、国卫办人口发〔2025〕24号), 不是立法。',
    verified: true,
  },
  民法典: {
    shortName: '民法典',
    fullName: '中华人民共和国民法典',
    level: 'law',
    status: 'in-force',
    effectiveDate: '2021-01-01',
    verified: false,
  },
  反不正当竞争法: {
    shortName: '反不正当竞争法',
    fullName: '中华人民共和国反不正当竞争法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2025-10-15',
    lastAmended: '2025-06-27',
    note: '⚠ 2025-06-27 第二次修订, 自 2025-10-15 起施行。按 2019 年修正版引用即已过期。',
    verified: true,
  },
  著作权法: {
    shortName: '著作权法',
    fullName: '中华人民共和国著作权法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2021-06-01',
    lastAmended: '2020-11-11',
    verified: false,
  },
  专利法: {
    shortName: '专利法',
    fullName: '中华人民共和国专利法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2021-06-01',
    lastAmended: '2020-10-17',
    verified: false,
  },
  公司法: {
    shortName: '公司法',
    fullName: '中华人民共和国公司法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2024-07-01',
    lastAmended: '2023-12-29',
    verified: false,
  },
  保险法: {
    shortName: '保险法',
    fullName: '中华人民共和国保险法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2015-04-24',
    lastAmended: '2015-04-24',
    verified: false,
  },
  建筑法: {
    shortName: '建筑法',
    fullName: '中华人民共和国建筑法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2019-04-23',
    lastAmended: '2019-04-23',
    verified: false,
  },
  食品安全法: {
    shortName: '食品安全法',
    fullName: '中华人民共和国食品安全法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2021-04-29',
    lastAmended: '2021-04-29',
    verified: false,
  },
  个人所得税法: {
    shortName: '个人所得税法',
    fullName: '中华人民共和国个人所得税法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2019-01-01',
    lastAmended: '2018-08-31',
    note: '2011-06-30 通过, 主席令第48号公布; 2018-08-31 第二次修正(主席令第9号), 修正内容自2019-01-01施行。第三条(税率: 综合所得3%-45%, 经营所得5%-35%, 利息股息红利、财产租赁、财产转让、偶然所得20%)、第六条(应纳税所得额)、第九条(公益性捐赠不超过年度利润总额12%, 超12%结转三年)、**第十一条(综合所得汇算清缴: 次年3月1日至6月30日)**、**第十二条(经营所得: 按年计算、季预缴、次年3月31日前汇算清缴)**。',
    // ⚠ 2026-12-01: 税务模块开始引用本法(经营所得/综合所得汇算清缴), 已联网核实 → verified: true
    verified: true,
  },
  // ⚠ 简称用「民诉法」而不是「民事诉讼法」: 法条校验器的单测把
  //   normalizeLawName('《中华人民共和国民事诉讼法》') === '民诉法' 钉死了,
  //   而且校验消息里会显示成《民诉法》, 改简称等于改用户看得到的东西。
  民诉法: {
    shortName: '民诉法',
    fullName: '中华人民共和国民事诉讼法',
    level: 'law',
    status: 'in-force',
    verified: false,
  },
  仲裁法: {
    shortName: '仲裁法',
    fullName: '中华人民共和国仲裁法',
    level: 'law',
    status: 'in-force',
    verified: false,
  },
  民诉法解释: {
    shortName: '民诉法解释',
    displayName: '最高人民法院关于适用《中华人民共和国民事诉讼法》的解释',
    fullName: '最高人民法院关于适用《中华人民共和国民事诉讼法》的解释',
    level: 'judicial-interpretation',
    status: 'in-force',
    verified: false,
  },

  // ---------- 行政法规 ----------
  工伤保险条例: {
    shortName: '工伤保险条例',
    fullName: '工伤保险条例',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '2011-01-01',
    lastAmended: '2010-12-20',
    note: '国务院令第586号修改, 自 2011-01-01 起施行。',
    verified: true,
  },
  职工带薪年休假条例: {
    shortName: '职工带薪年休假条例',
    fullName: '职工带薪年休假条例',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '2008-01-01',
    lastAmended: '2013-12-11',
    verified: true,
  },
  女职工劳动保护特别规定: {
    shortName: '女职工劳动保护特别规定',
    fullName: '女职工劳动保护特别规定',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2012-04-28',
    note: '国务院令第619号 —— 已取代 1988 年《女职工劳动保护规定》。',
    verified: true,
  },
  保障农民工工资支付条例: {
    shortName: '保障农民工工资支付条例',
    fullName: '保障农民工工资支付条例',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2020-05-01',
    note: '国务院令第724号。',
    verified: true,
  },
  住房公积金管理条例: {
    shortName: '住房公积金管理条例',
    fullName: '住房公积金管理条例',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '2002-05-01',
    lastAmended: '2019-03-02',
    verified: false,
  },
  全国年节及纪念日放假办法: {
    shortName: '全国年节及纪念日放假办法',
    fullName: '全国年节及纪念日放假办法',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '2013-12-11',
    lastAmended: '2024-11-10',
    note: '⚠ 2024-11-10 第四次修订 —— 春节放假自 2025 年起由 3 天增至 4 天。',
    verified: true,
  },
  劳动保障监察条例: {
    shortName: '劳动保障监察条例',
    fullName: '劳动保障监察条例',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2004-11-01',
    note: '国务院令第423号。',
    verified: false,
  },
  职工工作时间规定: {
    shortName: '职工工作时间规定',
    displayName: '国务院关于职工工作时间的规定',
    fullName: '国务院关于职工工作时间的规定',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '1995-03-25',
    lastAmended: '1995-09-01',
    note: '国务院令第174号, 1995-09-01 国务院令第209号修改。',
    verified: false,
  },

  // ---------- 部门规章 ----------
  工资支付暂行规定: {
    shortName: '工资支付暂行规定',
    fullName: '工资支付暂行规定',
    level: 'department-rule',
    status: 'in-force',
    effectiveDate: '1995-01-01',
    note: '劳部发〔1994〕489号 —— 工资支付周期、克扣扣款、停工停产工资的核心口径, 实践中仍普遍援引。',
    verified: true,
  },
  最低工资规定: {
    shortName: '最低工资规定',
    fullName: '最低工资规定',
    level: 'department-rule',
    status: 'in-force',
    effectiveDate: '2004-03-01',
    note: '劳动和社会保障部令第21号。',
    verified: true,
  },
  劳务派遣暂行规定: {
    shortName: '劳务派遣暂行规定',
    fullName: '劳务派遣暂行规定',
    level: 'department-rule',
    status: 'in-force',
    effectiveDate: '2014-03-01',
    note: '人力资源社会保障部令第22号。',
    verified: true,
  },
  社会保险法实施条例: {
    shortName: '社会保险法实施条例',
    displayName: '实施《中华人民共和国社会保险法》若干规定',
    fullName: '实施《中华人民共和国社会保险法》若干规定',
    level: 'department-rule',
    status: 'in-force',
    effectiveDate: '2011-12-13',
    note: '人力资源社会保障部令第13号。',
    verified: true,
  },
  集体合同规定: {
    shortName: '集体合同规定',
    fullName: '集体合同规定',
    level: 'department-rule',
    status: 'in-force',
    effectiveDate: '2004-05-01',
    note: '劳动和社会保障部令第22号。',
    verified: true,
  },
  企业职工带薪年休假实施办法: {
    shortName: '企业职工带薪年休假实施办法',
    fullName: '企业职工带薪年休假实施办法',
    level: 'department-rule',
    status: 'in-force',
    effectiveDate: '2008-09-18',
    note: '人力资源和社会保障部令第1号。',
    verified: true,
  },
  就业服务与就业管理规定: {
    shortName: '就业服务与就业管理规定',
    fullName: '就业服务与就业管理规定',
    level: 'department-rule',
    status: 'in-force',
    note: '劳动和社会保障部令第26号。',
    verified: false,
  },
  企业年金办法: {
    shortName: '企业年金办法',
    fullName: '企业年金办法',
    level: 'department-rule',
    status: 'amended',
    effectiveDate: '2018-02-01',
    lastAmended: '2017-12-18',
    note: '⚠ 现行文本是人力资源社会保障部令第36号(2017-12-18 公布, 2018-02-01 施行), 已取代原劳动保障部令第33号。',
    verified: true,
  },
  特种作业人员安全技术培训考核管理规定: {
    shortName: '特种作业人员安全技术培训考核管理规定',
    fullName: '特种作业人员安全技术培训考核管理规定',
    level: 'department-rule',
    status: 'amended',
    effectiveDate: '2015-06-01',
    lastAmended: '2015-05-29',
    note: '国家安全生产监督管理总局令第30号。',
    verified: false,
  },
  非全日制用工若干问题的意见: {
    shortName: '非全日制用工若干问题的意见',
    displayName: '关于非全日制用工若干问题的意见',
    fullName: '关于非全日制用工若干问题的意见',
    level: 'department-rule',
    status: 'in-force',
    note: '劳社部发〔2003〕12号。',
    verified: false,
  },

  // ---------- 规范性文件 ----------
  确立劳动关系通知: {
    shortName: '确立劳动关系通知',
    displayName: '关于确立劳动关系有关事项的通知',
    fullName: '关于确立劳动关系有关事项的通知',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2005-05-25',
    note: '劳社部发〔2005〕12号 —— 事实劳动关系三要素(主体资格、劳动管理、有报酬劳动)的认定标准。',
    verified: true,
  },
  医疗期规定: {
    shortName: '医疗期规定',
    displayName: '企业职工患病或非因工负伤医疗期规定',
    fullName: '企业职工患病或非因工负伤医疗期规定',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '1995-01-01',
    note: '劳部发〔1994〕479号(常见误引为 477 号)。',
    verified: true,
  },
  医疗期规定实施通知: {
    shortName: '医疗期规定实施通知',
    displayName: '关于贯彻《企业职工患病或非因工负伤医疗期规定》的通知',
    fullName: '关于贯彻《企业职工患病或非因工负伤医疗期规定》的通知',
    level: 'normative-document',
    status: 'in-force',
    note: '劳部发〔1995〕289号 —— 医疗期计算与病假工资下限的具体口径。',
    verified: false,
  },
  经济性裁减人员规定: {
    shortName: '经济性裁减人员规定',
    displayName: '企业经济性裁减人员规定',
    fullName: '企业经济性裁减人员规定',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '1995-01-01',
    note: '劳部发〔1994〕289号。',
    verified: true,
  },
  不定时工作制审批办法: {
    shortName: '不定时工作制审批办法',
    displayName: '关于企业实行不定时工作制和综合计算工时工作制的审批办法',
    fullName: '关于企业实行不定时工作制和综合计算工时工作制的审批办法',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '1995-01-01',
    note: '劳部发〔1994〕503号。',
    verified: true,
  },
  劳动法实施意见: {
    shortName: '劳动法实施意见',
    displayName: '关于贯彻执行《中华人民共和国劳动法》若干问题的意见',
    fullName: '关于贯彻执行《中华人民共和国劳动法》若干问题的意见',
    level: 'normative-document',
    status: 'in-force',
    note: '劳部发〔1995〕309号。',
    verified: false,
  },
  劳动合同制度通知: {
    shortName: '劳动合同制度通知',
    displayName: '关于实行劳动合同制度若干问题的通知',
    fullName: '关于实行劳动合同制度若干问题的通知',
    level: 'normative-document',
    status: 'in-force',
    note: '劳部发〔1995〕309号。',
    verified: false,
  },
  职工流动通知: {
    shortName: '职工流动通知',
    displayName: '关于企业职工流动若干问题的通知',
    fullName: '关于企业职工流动若干问题的通知',
    level: 'normative-document',
    status: 'in-force',
    note: '劳部发〔1995〕309号。',
    verified: false,
  },
  工资总额组成解释: {
    shortName: '工资总额组成解释',
    displayName: '国家统计局《关于工资总额组成的规定》若干具体范围的解释',
    fullName: '国家统计局《关于工资总额组成的规定》若干具体范围的解释',
    level: 'normative-document',
    status: 'in-force',
    verified: false,
  },
  职工福利费通知: {
    shortName: '职工福利费通知',
    displayName: '关于企业加强职工福利费财务管理的通知',
    fullName: '关于企业加强职工福利费财务管理的通知',
    level: 'normative-document',
    status: 'in-force',
    note: '财综字〔1997〕27号。',
    verified: false,
  },
  防暑降温措施管理办法: {
    shortName: '防暑降温措施管理办法',
    fullName: '防暑降温措施管理办法',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2012-07-01',
    note: '安监总安健〔2012〕89号。',
    verified: false,
  },
  新就业形态指导意见: {
    shortName: '新就业形态指导意见',
    displayName: '关于维护新就业形态劳动者劳动保障权益的指导意见',
    fullName: '关于维护新就业形态劳动者劳动保障权益的指导意见',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2021-07-16',
    note: '人社部发〔2021〕56号。',
    verified: true,
  },
  未成年工特殊保护规定: {
    shortName: '未成年工特殊保护规定',
    fullName: '未成年工特殊保护规定',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '1995-01-01',
    note: '⚠ 现行文号是劳部发〔1994〕498号(自 1995-01-01 施行), 已取代常被引用的劳部发〔1991〕9号旧版。',
    verified: true,
  },
  职业学校学生实习管理规定: {
    shortName: '职业学校学生实习管理规定',
    fullName: '职业学校学生实习管理规定',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2021-09-01',
    note: '教育部等八部门印发。',
    verified: false,
  },
  工伤保险意见: {
    shortName: '工伤保险意见',
    // ⚠ 内层用〈〉而不是《》: 官方标题就是《关于执行〈工伤保险条例〉若干问题的意见》
    //   (内层引用另一部法规时, 官方排版用单角书名号)。
    //   用《》写内层会让 wrapDisplayName 把**外层**降成〈〉 → 印成
    //   「〈关于执行《工伤保险条例》若干问题的意见〉」这种双层怪写法。
    displayName: '关于执行〈工伤保险条例〉若干问题的意见',
    fullName: '关于执行〈工伤保险条例〉若干问题的意见',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2013-04-25',
    note: '人社部发〔2013〕34号 —— 第七条明确"具备用工主体资格的承包单位将业务转包、分包给不具备用工主体资格的组织或自然人"时, 该组织或自然人招用的劳动者发生工伤, 由具备用工主体资格的承包单位承担工伤保险责任。',
    verified: true,
  },
  工伤保险意见三: {
    shortName: '工伤保险意见三',
    // ⚠ 同上: 内层用〈〉(官方标题写法)
    displayName: '人力资源社会保障部关于执行〈工伤保险条例〉若干问题的意见（三）',
    fullName: '人力资源社会保障部关于执行〈工伤保险条例〉若干问题的意见（三）',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2025-11-13',
    note: '人社部发〔2025〕62号 —— 2025-11-13 印发之日起执行, 共十二条, 细化工作时间/工作场所/因工作原因/上下班途中/居家办公突发疾病等工伤认定口径。',
    verified: true,
  },

  // ---------- 司法解释 ----------
  劳动争议解释一: {
    shortName: '劳动争议解释一',
    displayName: '最高人民法院关于审理劳动争议案件适用法律问题的解释（一）',
    fullName: '最高人民法院关于审理劳动争议案件适用法律问题的解释（一）',
    level: 'judicial-interpretation',
    status: 'amended',
    effectiveDate: '2021-01-01',
    lastAmended: '2025-09-01',
    note: '法释〔2020〕26号。旧称《…适用法律若干问题的解释(一)》(法释〔2009〕41号、〔2013〕11号) 已被本解释取代。第三十二条第一款自 2025-09-01 起失效。',
    invalidArticles: [32],
    verified: true,
  },
  劳动争议解释二: {
    shortName: '劳动争议解释二',
    displayName: '最高人民法院关于审理劳动争议案件适用法律问题的解释（二）',
    fullName: '最高人民法院关于审理劳动争议案件适用法律问题的解释（二）',
    level: 'judicial-interpretation',
    status: 'in-force',
    effectiveDate: '2025-09-01',
    note: '⚠ 法释〔2025〕12号: 2025-02-17 审委会通过, 2025-07-31 公布, 2025-09-01 施行, 共 21 条。全称用「适用法律**问题**」(旧四部用「若干问题」)。它只废止了《解释(一)》第三十二条第一款。',
    verified: true,
  },
  劳动争议解释四: {
    shortName: '劳动争议解释四',
    displayName: '最高人民法院关于审理劳动争议案件适用法律若干问题的解释（四）',
    fullName: '最高人民法院关于审理劳动争议案件适用法律若干问题的解释（四）',
    level: 'judicial-interpretation',
    status: 'repealed',
    effectiveDate: '2013-02-01',
    supersededBy: '劳动争议解释一',
    note: '⚠ 法释〔2013〕4号 —— 已于 **2021-01-01** 依据《最高人民法院关于废止部分司法解释及相关规范性文件的决定》(法释〔2020〕16号)整体废止, 内容被《解释(一)》吸收替代。实务库展示层仍有引用, 必须剔除。',
    verified: true,
  },

  // ---------- 地方性法规(标注适用范围) ----------
  北京市劳动合同规定: {
    shortName: '北京市劳动合同规定',
    fullName: '北京市劳动合同规定',
    level: 'local-regulation',
    status: 'in-force',
    region: '北京',
    effectiveDate: '2008-01-01',
    note: '北京市人民政府令第204号。',
    verified: false,
  },
  北京市工资支付规定: {
    shortName: '北京市工资支付规定',
    fullName: '北京市工资支付规定',
    level: 'local-regulation',
    status: 'amended',
    region: '北京',
    effectiveDate: '2004-01-22',
    lastAmended: '2007-11-23',
    note: '北京市人民政府第142号令, 2007 年修改。',
    verified: false,
  },
  天津市劳动合同管理指引: {
    shortName: '天津市劳动合同管理指引',
    displayName: '天津市用人单位劳动合同管理工作指引',
    fullName: '天津市用人单位劳动合同管理工作指引',
    level: 'local-government-rule',
    status: 'in-force',
    region: '天津',
    effectiveDate: '2019-12-24',
    note: '津人社局函〔2019〕102号 —— 提示性指引文件, 非强制性规范。',
    verified: true,
  },
  天津市劳动合同实施细则: {
    shortName: '天津市劳动合同实施细则',
    displayName: '天津市贯彻落实《中华人民共和国劳动合同法》若干问题实施细则',
    fullName: '天津市贯彻落实《中华人民共和国劳动合同法》若干问题实施细则',
    level: 'local-regulation',
    status: 'repealed',
    region: '天津',
    effectiveDate: '2018-08-01',
    supersededBy: '天津市劳动合同实施细则现行版',
    note: '⚠ 津人社规字〔2018〕14号 —— 已于 **2023-07-31 废止**; 现行文件是津人社规字〔2023〕7号(2023-07-29 印发, 2023-08-01 起施行, 2028-07-31 废止)。',
    verified: true,
  },
  天津市劳动合同实施细则现行版: {
    shortName: '天津市劳动合同实施细则现行版',
    displayName: '天津市贯彻落实劳动合同法若干问题实施细则',
    fullName: '天津市贯彻落实劳动合同法若干问题实施细则',
    level: 'local-regulation',
    status: 'in-force',
    region: '天津',
    effectiveDate: '2023-08-01',
    note: '津人社规字〔2023〕7号 —— 有效期至 2028-07-31。',
    verified: true,
  },
  山东省劳动合同条例: {
    shortName: '山东省劳动合同条例',
    fullName: '山东省劳动合同条例',
    level: 'local-regulation',
    status: 'in-force',
    region: '山东',
    effectiveDate: '2013-10-01',
    lastAmended: '2013-08-01',
    verified: false,
  },
  山东省企业工资支付规定: {
    shortName: '山东省企业工资支付规定',
    fullName: '山东省企业工资支付规定',
    level: 'local-regulation',
    status: 'in-force',
    region: '山东',
    note: '第十六条: 工资支付日期遇法定节假日或休息日的, 应在节假日或休息日前最近的工作日支付; 应当每月至少支付给劳动者一次工资。',
    verified: true,
  },
  深圳市员工工资支付条例: {
    shortName: '深圳市员工工资支付条例',
    fullName: '深圳市员工工资支付条例',
    level: 'local-regulation',
    status: 'amended',
    region: '广东(深圳)',
    effectiveDate: '2004-12-01',
    lastAmended: '2025-10-30',
    note: '⚠ 2025-10-30 完成第四次修正(经 2025-12-04 广东省人大常委会批准), 引用 2022 年修正版即已过期。',
    verified: false,
  },
  湖南省工资支付监督管理办法: {
    shortName: '湖南省工资支付监督管理办法',
    fullName: '湖南省工资支付监督管理办法',
    level: 'local-government-rule',
    status: 'in-force',
    region: '湖南',
    note: '2022 年修订版第十三条: 用人单位应当至少每月向劳动者支付一次工资。',
    verified: true,
  },

  // ---------- 地方司法文件(标注适用范围) ----------
  深圳劳动争议裁判指引: {
    shortName: '深圳劳动争议裁判指引',
    displayName: '深圳市中级人民法院关于审理劳动争议案件的裁判指引',
    fullName: '深圳市中级人民法院关于审理劳动争议案件的裁判指引',
    level: 'judicial-guidance',
    status: 'in-force',
    region: '广东(深圳)',
    effectiveDate: '2015-09-02',
    note: '深中法发〔2015〕13号。',
    verified: true,
  },
  天津劳动争议审理指南: {
    shortName: '天津劳动争议审理指南',
    displayName: '天津法院劳动争议案件审理指南',
    fullName: '天津法院劳动争议案件审理指南',
    level: 'judicial-guidance',
    status: 'unknown',
    region: '天津',
    verified: false,
  },
  上海高院劳动合同意见: {
    shortName: '上海高院劳动合同意见',
    displayName: '上海市高级人民法院关于适用《中华人民共和国劳动合同法》若干问题的意见',
    fullName: '上海市高级人民法院关于适用《中华人民共和国劳动合同法》若干问题的意见',
    level: 'judicial-guidance',
    status: 'unknown',
    region: '上海',
    verified: false,
  },
  浙江高院劳动争议意见: {
    shortName: '浙江高院劳动争议意见',
    displayName: '浙江省高级人民法院民一庭关于审理劳动争议案件若干问题的意见',
    fullName: '浙江省高级人民法院民一庭关于审理劳动争议案件若干问题的意见',
    level: 'judicial-guidance',
    status: 'unknown',
    region: '浙江',
    verified: false,
  },
  广州中院民事审判解答: {
    shortName: '广州中院民事审判解答',
    displayName: '广州市中级人民法院民事审判若干问题的解答',
    fullName: '广州市中级人民法院民事审判若干问题的解答',
    level: 'judicial-guidance',
    status: 'unknown',
    region: '广东(广州)',
    verified: false,
  },

  // ============================================================
  // 税务合规模块 (2026-12-01 新增)
  // ============================================================
  // 背景: 税务模块的 legalBasis 原来是手写中文串, 从没进过这张表, 也从没被
  //   任何守卫覆盖过 —— 所以清单里引用了**已废止 11 个月**的《增值税暂行条例》
  //   都没人发现。
  // 逐条核实官方来源(人大网 / 国务院公报 / 财政部 / 税务总局政策法规库 /
  //   省级税务局)后收进来, 并补上 `invalidArticles` —— 税务规范性文件大量是
  //   "部分有效"(文件在, 某些条款已被后续公告废止), 只记文件级状态不够用。
  //
  // ⚠ 条号口径: 增值税法与实施条例**不是**旧条例的条号顺延 ——
  //   旧条例第二条(税率)→ 新法第十条; 旧条例第八条(抵扣)→ 新法第十六条第三款
  //   + 实施条例第十一、十二条; 旧条例第十条(不得抵扣)→ 新法第二十二条。
  //   引用前必须对原文。

  // ---------- 法律 ----------
  增值税法: {
    shortName: '增值税法',
    fullName: '中华人民共和国增值税法',
    level: 'law',
    status: 'in-force',
    effectiveDate: '2026-01-01',
    note: '2024-12-25 十四届全国人大常委会第十三次会议通过, 主席令第41号公布。共6章38条。第三十八条: 本法自2026年1月1日起施行,《中华人民共和国增值税暂行条例》同时废止。',
    verified: true,
  },
  刑法: {
    shortName: '刑法',
    fullName: '中华人民共和国刑法',
    level: 'law',
    status: 'amended',
    effectiveDate: '1997-10-01',
    lastAmended: '2023-12-29',
    note: '第二百零五条(虚开增值税专用发票罪)经《刑法修正案(八)》修正(删去第二款死刑, 增设第二百零五条之一); 定罪量刑标准已依法释〔2024〕4号调整。',
    verified: true,
  },
  税收征收管理法: {
    shortName: '税收征收管理法',
    fullName: '中华人民共和国税收征收管理法',
    level: 'law',
    status: 'amended',
    effectiveDate: '1995-01-01',
    lastAmended: '2015-04-24',
    note: '第三十二条(滞纳金, 按日万分之五)、第六十二条(未按期申报的罚款)。⚠ 增值税法本身**不写罚则**, 逾期申报后果只能引这部法。',
    verified: true,
  },
  企业所得税法: {
    shortName: '企业所得税法',
    fullName: '中华人民共和国企业所得税法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2008-01-01',
    lastAmended: '2018-12-29',
    note: '主席令第63号公布; 2017年主席令第64号第一次修正, 2018年主席令第23号第二次修正。第二十八条(小型微利企业优惠)、第四条(税率)、第十条(扣除)、第五十四条(分季预缴与汇算清缴)。',
    verified: true,
  },
  印花税法: {
    shortName: '印花税法',
    fullName: '中华人民共和国印花税法',
    level: 'law',
    status: 'in-force',
    effectiveDate: '2022-07-01',
    note: '主席令第八十九号公布。所引税目税率系法的附件《印花税税目税率表》, 不单列文号。⚠ 二手资料里有"2025 修订版"的说法, 但未见官方修正案 —— 如出现人大常委会修改决定, 状态改为 amended。',
    verified: true,
  },

  // ---------- 行政法规 ----------
  增值税法实施条例: {
    shortName: '增值税法实施条例',
    fullName: '中华人民共和国增值税法实施条例',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2026-01-01',
    note: '国务院令第826号, 2025-12-25 公布, 与《增值税法》同步施行。共54条。⚠ 条例里**没有**"月销10万免征"和"3%减按1%" —— 那两项在《增值税法》第二十三条授权的 财政部 税务总局公告2026年第10号 里。',
    verified: true,
  },
  增值税暂行条例: {
    shortName: '增值税暂行条例',
    fullName: '中华人民共和国增值税暂行条例',
    level: 'administrative-regulation',
    status: 'repealed',
    effectiveDate: '1994-01-01',
    supersededBy: '增值税法',
    note: '⚠ 2026-01-01 起随《增值税法》施行而废止(增值税法第三十八条明文废止)。**不许再当依据引用** —— 收进表里就是为了让守卫能挡住它。',
    verified: true,
  },
  发票管理办法: {
    shortName: '发票管理办法',
    fullName: '中华人民共和国发票管理办法',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '1994-01-01',
    lastAmended: '2023-07-20',
    note: '国务院令第764号(2023-07-20 公布施行), 现行43条。删旧第18条(跨省临时经营保证金)、旧第34条(发票填写情况核对卡) → 旧19~33条变现行18~32条(前移1), 旧35~45条变现行33~43条(前移2)。现行第二十条=拒收权, 第二十一条=开具时限/栏目/如实开具, 第二十八条=存根联保存5年。',
    verified: true,
  },
  个人所得税法实施条例: {
    shortName: '个人所得税法实施条例',
    fullName: '中华人民共和国个人所得税法实施条例',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2019-01-01',
    note: '国务院令第707号。',
    verified: true,
  },
  企业所得税法实施条例: {
    shortName: '企业所得税法实施条例',
    fullName: '中华人民共和国企业所得税法实施条例',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '2008-01-01',
    lastAmended: '2024-12-06',
    note: '国务院令第512号; 第一次修订国务院令第714号(2019-04-23); 第二次修订国务院令第797号(2024-12-06 公布, 2025-01-20 施行)。⚠ 视同销售现为**第二十五条**; 原第九条是权责发生制原则, 不是视同销售。',
    verified: true,
  },

  // ---------- 部门规章 ----------
  会计档案管理办法: {
    shortName: '会计档案管理办法',
    fullName: '会计档案管理办法',
    level: 'department-rule',
    status: 'in-force',
    effectiveDate: '2016-01-01',
    note: '财政部、国家档案局令第79号。第十四条 + 附表1: 保管期限分永久、定期两类, 定期分10年和30年两档 —— 原始凭证/记账凭证/总账明细账/日记账 30年, 纳税申报表 10年, 年度财务会计报告 永久。同时废止原财会字〔1998〕32号。',
    verified: true,
  },
  发票管理办法实施细则: {
    shortName: '发票管理办法实施细则',
    fullName: '中华人民共和国发票管理办法实施细则',
    level: 'department-rule',
    status: 'amended',
    effectiveDate: '1994-01-01',
    lastAmended: '2024-01-15',
    note: '国家税务总局令第56号(2024-01-15 第四次修正)。第二十四条 = 开具时限规则(必须在发生经营业务确认营业收入时开具发票); 第四十条 = 不得用白条/不合规发票税前扣除与财务报销。',
    verified: true,
  },

  // ---------- 规范性文件 ----------
  '财政部 税务总局公告2026年第10号': {
    shortName: '财政部 税务总局公告2026年第10号',
    fullName: '财政部 税务总局关于增值税法施行后增值税优惠政策衔接事项的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2026-01-01',
    note: '2026-01-30 发布。第一条: 增值税起征点标准(按月10万 / 按季30万 / 按次1000元), 执行至 2027-12-31。第六条: 在2025年12月31日前制发文件规定的国内环节增值税优惠政策同时停止执行 —— 所以 财政部 税务总局公告2023年第19号 已停止执行。',
    verified: true,
  },
  '财政部 税务总局公告2026年第13号': {
    shortName: '财政部 税务总局公告2026年第13号',
    fullName: '财政部 税务总局关于增值税进项税额抵扣等有关事项的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2026-01-01',
    note: '2026-01-30 发布。第一条: 进项税额抵扣口径(旅客运输、通行费、无法划分不得抵扣的进项税额、完税凭证资料); 第四条: 纳税义务发生时间。末款"此前规定与本公告规定不一致的, 以本公告为准"。',
    verified: true,
  },
  '财政部 税务总局公告2023年第12号': {
    shortName: '财政部 税务总局公告2023年第12号',
    fullName: '财政部 税务总局关于进一步支持小微企业和个体工商户发展有关税费政策的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2023-01-01',
    note: '2023-08-02 发布, 政策执行期至 2027-12-31。第三条: 小型微利企业减按25%计算应纳税所得额, 按20%的税率缴纳企业所得税 → **实际税负 5%**, 没有 10% 那一档。⚠ 原清单写的"财税〔2023〕12号"这个文号不存在, 是张冠李戴。',
    verified: true,
  },
  '财政部 税务总局公告2023年第19号': {
    shortName: '财政部 税务总局公告2023年第19号',
    fullName: '财政部 税务总局关于增值税小规模纳税人减免增值税政策的公告',
    level: 'normative-document',
    status: 'superseded',
    effectiveDate: '2023-08-01',
    supersededBy: '财政部 税务总局公告2026年第10号',
    note: '⚠ 自 2025-12-31 起停止执行(内容被 财政部 税务总局公告2026年第10号 第一条、第六条承接)。**不许再当依据引用**。',
    verified: true,
  },
  国家税务总局公告2019年第45号: {
    shortName: '国家税务总局公告2019年第45号',
    fullName: '国家税务总局关于取消增值税扣税凭证认证确认期限等增值税征管问题的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2019-03-01',
    note: '第一条: 增值税一般纳税人取得2017年1月1日及以后开具的增值税专用发票、海关进口增值税专用缴款书、机动车销售统一发票、收费公路通行费增值税电子普通发票, **取消认证确认、稽核比对、申报抵扣的期限** —— 所以"360天内认证抵扣"是过时说法。第五条曾废止, 后经修订恢复部分内容。',
    verified: true,
  },
  国家税务总局公告2019年第31号: {
    shortName: '国家税务总局公告2019年第31号',
    fullName: '国家税务总局关于国内旅客运输服务进项税抵扣等增值税征管问题的公告',
    level: 'normative-document',
    status: 'amended',
    effectiveDate: '2019-10-01',
    invalidArticles: [3, 5],
    note: '第三条(先进制造业期末留抵退税)依国家税务总局公告2022年第4号废止; 第五条(货代小规模代开专票)依公告2019年第45号废止; 附件1退(抵)税申请表依公告2021年第10号废止。⚠ 抵扣细则已由 财政部 税务总局公告2026年第13号 接续, 引用宜改指13号。',
    verified: true,
  },
  国家税务总局公告2018年第62号: {
    shortName: '国家税务总局公告2018年第62号',
    fullName: '国家税务总局关于个人所得税自行纳税申报有关问题的公告',
    level: 'normative-document',
    status: 'amended',
    effectiveDate: '2019-01-01',
    invalidArticles: [4],
    note: '第一条第二款依公告2021年第2号失效(2021-02-08); 第一条、第四条依公告2022年第1号、2023年第3号相继失效(2022-02-08、2023-02-02)。⚠ 涉及综合所得汇算清缴的清单应改引各年度汇算公告, 不要引本公告第一、四条。',
    verified: true,
  },
  国家税务总局公告2018年第63号: {
    shortName: '国家税务总局公告2018年第63号',
    fullName: '国家税务总局关于国家重大水利工程建设基金等政府非税收入项目征管职责划转有关事项的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2019-01-01',
    note: '全文有效。⚠ 内容是政府非税收入征管职责划转, 与经营所得汇算清缴**主题不符** —— 原清单拿它当"经营所得汇算清缴"的依据是错引, 已替换。',
    verified: true,
  },
  国家税务总局公告2014年第39号: {
    shortName: '国家税务总局公告2014年第39号',
    fullName: '国家税务总局关于纳税人对外开具增值税专用发票有关问题的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2014-08-01',
    note: '全文有效。"有实际业务不属于虚开"三情形: ①销售货物/提供应税劳务应税服务 ②收取款项或取得索取销售款项凭据 ③发票内容相符且合法取得并以自己名义开具。',
    verified: true,
  },
  国家税务总局公告2012年第25号: {
    shortName: '国家税务总局公告2012年第25号',
    fullName: '国家税务总局关于1元以下应纳税额和滞纳金处理问题的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2012-08-01',
    note: '全文有效。主管税务机关开具的缴税凭证上的应纳税额和滞纳金为 1 元以下的, 应纳税额和滞纳金为零。⚠ 这是**征管口径**(凭证金额归零), 不是"不足 1 角免纳" —— 后者出自已废止的《印花税暂行条例》第三条, 印花税法已取消尾数规定。',
    verified: true,
  },
  企业所得税税前扣除凭证管理办法: {
    shortName: '企业所得税税前扣除凭证管理办法',
    fullName: '国家税务总局关于发布《企业所得税税前扣除凭证管理办法》的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2018-10-01',
    note: '国家税务总局公告2018年第28号。第四条(三性: 真实性/合法性/关联性)、第九条、第十二条(不合规发票不得作为税前扣除凭证)、第十五至十七条(60日补开、未补开不得扣除、追补不超5年)。',
    verified: true,
  },
  个体工商户个人所得税计税办法: {
    shortName: '个体工商户个人所得税计税办法',
    fullName: '个体工商户个人所得税计税办法',
    level: 'department-rule',
    status: 'amended',
    note: '国家税务总局令第35号公布, 2018年修正。第二条: 实行查账征收的个体工商户应当按照本办法计算并申报缴纳个人所得税; 第五条(权责发生制); 第七条(收入总额减除成本、费用、税金、损失、其他支出及可弥补亏损后的余额为应纳税所得额)。个人独资企业、合伙企业若实行查账征税办法, 其生产经营所得比照本办法确定(财税〔2000〕91号附件1第六条)。⚠ 旧的《个体工商户个人所得税计税办法(试行)》(国税发〔1997〕43号)已被本办法第四十三条废止。',
    verified: true,
  },
  企业文件材料归档范围和档案保管期限规定: {
    shortName: '企业文件材料归档范围和档案保管期限规定',
    fullName: '企业文件材料归档范围和档案保管期限规定',
    level: 'department-rule',
    status: 'in-force',
    note: '国家档案局令第10号。附表 11.4: 11.4.1 战略合作协议、重要谈判的合同协议 = 永久; 11.4.2 长期合同或协议及其补充件 = 重要的永久 / 一般的 30 年; 11.4.3 短期合同或协议及其补充件 = 重要的 30 年 / 一般的 10 年。⚠ 合同**不适用**《会计档案管理办法》附表 —— 79号令附表里没有"合同"这一项。',
    verified: true,
  },
  个人所得税专项附加扣除暂行办法: {
    shortName: '个人所得税专项附加扣除暂行办法',
    fullName: '个人所得税专项附加扣除暂行办法',
    level: 'normative-document',
    status: 'amended',
    effectiveDate: '2019-01-01',
    lastAmended: '2023-01-01',
    note: '国发〔2018〕41号印发。扣除标准已被国发〔2023〕13号提高: 3岁以下婴幼儿照护、子女教育 1000→2000 元/月, 赡养老人 2000→3000 元/月(自2023-01-01起)。',
    verified: true,
  },

  // ---------- 地方规范性文件(标注适用范围) ----------
  天津市税务局公告2023年第5号: {
    shortName: '天津市税务局公告2023年第5号',
    fullName: '国家税务总局天津市税务局等五部门关于优化调整社会保险费申报缴纳流程的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2024-01-01',
    region: '天津',
    note: '⚠ **仅天津适用**。且**不是**"2024 起天津试点" —— 社保费划转征收是全国 2019-01-01 起, 天津企业职工社保费实际自 2020-11-21 起交税务征收; 2024-01-01 起变的只是"用人单位自行向税务部门申报"这个流程。',
    verified: true,
  },
};

// =====================================================
// 名称别名 —— 把各处写法归一到规范简称
// =====================================================
//
// ⚠ 归一失败**不许猜**: normalizeLawName 认不出来就返回 null,
//   由守卫报出来给人处理。
// ⚠ 键一律写成**去书名号后的样子**(= bareName 的结果), 否则查不到:
//   `〈…〉` 与 `《…》` 都会被剥掉, 所以「天津市贯彻落实〈劳动合同法〉…」
//   与「天津市贯彻落实《中华人民共和国劳动合同法〉…」要落到同一个键。
// ⚠ 司法解释的 `(一)/(二)/(四)` 是**区分依据**, 不能剥 —— 所以只剥书名号, 不剥括号。
// ⚠ 兜底子串匹配按 key **长度倒序**跑,
//   所以「劳动合同法实施条例」必须排在「劳动合同法」前面。
const LAW_ALIAS_RAW: Record<string, string> = {
  // ===== 全称 → 简称(短名由 registry 自映射补上, 这里只写"多出来的写法") =====
  '中华人民共和国劳动法': '劳动法',
  '中华人民共和国劳动合同法': '劳动合同法',
  '中华人民共和国劳动合同法实施条例': '劳动合同法实施条例',
  '中华人民共和国社会保险法': '社会保险法',
  '中华人民共和国工会法': '工会法',
  '中华人民共和国就业促进法': '就业促进法',
  '中华人民共和国职业病防治法': '职业病防治法',
  '中华人民共和国安全生产法': '安全生产法',
  '中华人民共和国个人信息保护法': '个人信息保护法',
  '中华人民共和国劳动争议调解仲裁法': '劳动争议调解仲裁法',
  '中华人民共和国妇女权益保障法': '妇女权益保障法',
  '中华人民共和国人口与计划生育法': '人口与计划生育法',
  '中华人民共和国民法典': '民法典',
  '中华人民共和国反不正当竞争法': '反不正当竞争法',
  '中华人民共和国著作权法': '著作权法',
  '中华人民共和国专利法': '专利法',
  '中华人民共和国公司法': '公司法',
  '中华人民共和国保险法': '保险法',
  '中华人民共和国建筑法': '建筑法',
  '中华人民共和国食品安全法': '食品安全法',
  '中华人民共和国个人所得税法': '个人所得税法',
  '中华人民共和国民事诉讼法': '民诉法',
  '中华人民共和国仲裁法': '仲裁法',
  '最高人民法院关于适用中华人民共和国民事诉讼法的解释': '民诉法解释',
  '国务院关于职工工作时间的规定': '职工工作时间规定',

  // ===== 司法解释(括号是**区分依据**, 不能剥) =====
  // ⚠ 旧名《…适用法律若干问题的解释(一)》与现名《…适用法律问题的解释(一)》
  //   是**同一部**(现名法释〔2020〕26号), 所以归一到同一个简称。
  '最高人民法院关于审理劳动争议案件适用法律问题的解释(一)': '劳动争议解释一',
  '最高人民法院关于审理劳动争议案件适用法律问题的解释（二）': '劳动争议解释二',
  '最高人民法院关于审理劳动争议案件适用法律问题的解释(二)': '劳动争议解释二',
  '最高人民法院关于审理劳动争议案件适用法律问题的解释': '劳动争议解释一',
  '最高人民法院关于审理劳动争议案件适用法律若干问题的解释(一)': '劳动争议解释一',
  '最高人民法院关于审理劳动争议案件适用法律若干问题的解释（四）': '劳动争议解释四',
  '最高人民法院关于审理劳动争议案件适用法律若干问题的解释(四)': '劳动争议解释四',
  '最高人民法院关于审理劳动争议案件适用法律若干问题的解释': '劳动争议解释一',

  // ===== 实务库那种"去书名号 + 〈〉"形态 =====
  '天津市贯彻落实劳动合同法若干问题实施细则': '天津市劳动合同实施细则现行版',
  '上海市高级人民法院关于适用劳动合同法若干问题的意见': '上海高院劳动合同意见',
  '关于执行工伤保险条例若干问题的意见': '工伤保险意见',
  '企业实行不定时工作制和综合计算工时工作制的审批办法': '不定时工作制审批办法',
  '关于执行工伤保险条例若干问题的意见（三）': '工伤保险意见三',
  '关于执行工伤保险条例若干问题的意见(三)': '工伤保险意见三',
  '关于非全日制用工若干问题的意见': '非全日制用工若干问题的意见',
  '劳动和社会保障部关于非全日制用工若干问题的意见': '非全日制用工若干问题的意见',
  '劳动部关于企业职工流动若干问题的通知': '职工流动通知',
  '劳动部关于实行劳动合同制度若干问题的通知': '劳动合同制度通知',
  '劳动部关于贯彻企业职工患病或非因工负伤医疗期规定的通知': '医疗期规定实施通知',
  '国家统计局关于工资总额组成的规定若干具体范围的解释': '工资总额组成解释',
  '实施中华人民共和国社会保险法若干规定': '社会保险法实施条例',

  // ===== 裸文号 =====
  '劳社部发〔2005〕12号': '确立劳动关系通知',
  '劳社部发〔2005〕12号第1条': '确立劳动关系通知',
  '劳社部发〔2005〕12号第4条': '确立劳动关系通知',
  '人社部发〔2013〕34号': '工伤保险意见',
  '人社部发〔2025〕62号': '工伤保险意见三',
};

/** 去掉书名号类符号 —— 归一的第一步 */
export function bareName(name: string): string {
  return (name ?? '').replace(/[《》〈〉「」]/g, '').trim();
}

/**
 * 去掉**所有层**的书名号(含嵌套)。
 *
 * ⚠ 为什么需要: 官方法规名常把内层法规再包一层书名号, 比如
 *   「关于贯彻执行《中华人民共和国劳动法》若干问题的意见」。
 *   bareName 只剥最外层, 剥完还剩内层的《》 → 查不到别名表。
 */
export function deepBare(name: string): string {
  return (name ?? '').replace(/[《》〈〉「」]/g, '').trim();
}

/**
 * 从一段引用里取出规范名。
 *
 * ⚠ 规则(按顺序试, 顺序不能换):
 *   1. **以〈开头** → 外层引号就是〈〉(嵌套规范名的写法),
 *      取到配对的〉为止;
 *   2. 否则找《》 —— **配对扫描**, 内层再套《》也能正确配对
 *      (「《关于执行《工伤保险条例》若干问题的意见》」取的是整个名字,
 *       不是内层的《工伤保险条例》);
 *   3. 都没有 → 返回空, 交给后面的分支(裸文号 / 条号前截取)。
 *
 * ⚠ 为什么不把〈〉当通用外层引号:
 *   实务库里的「天津市贯彻落实〈劳动合同法〉若干问题实施细则」里,
 *   〈〉是**内嵌**引用(引的是《劳动合同法》), 不是整个规范名的引号 ——
 *   当成外层会把规范名截成「劳动合同法」, 认错法。
 *
 * ⚠ 2026-12-01 实测踩到: 旧实现用 /《([^》]+)》/ 只取第一对,
 *   遇到嵌套写法会把规范名截断 —— 守卫的「归一幂等」检查当场报红。
 *
 * @see extractBookTitleName
 */
export function extractBookTitleName(text: string): string {
  const s = text ?? '';
  // ① 以〈开头 → 外层引号就是〈〉(嵌套规范名的写法)
  if (s.startsWith('〈')) {
    const j = s.indexOf('〉');
    if (j > 0) return s.slice(1, j).trim();
  }
  // ② 否则找《》 —— 配对扫描, 内层再套《》也能正确配对
  const i = s.indexOf('《');
  if (i >= 0) {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === '《') depth++;
      else if (s[j] === '》') {
        depth--;
        if (depth === 0) return s.slice(i + 1, j).trim();
      }
    }
  }
  return '';
}

/** 归一后的别名表 —— 键是去书名号后的样子 */
export const LAW_ALIAS: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  // ① **registry 派生变体(权威优先)**: 简称 + 全称 + 去掉"中华人民共和国"的全称。
  //    先注册这层, 才不会被下面手写特例截胡 —— 比如"天津市贯彻落实劳动合同法若干
  //    问题实施细则"必须指向**现行版**(津人社规字〔2023〕7号), 不能指向已废止的旧版。
  for (const [key, e] of Object.entries(LAW_REGISTRY)) {
    const full = bareName(e.fullName);
    const variants = new Set<string>([key, full, full.replace(/^中华人民共和国/, '')]);
    for (const v of variants) {
      // ⚠ deepBare: 官方法规名常把内层法规再包一层书名号
      //   (「关于贯彻执行《中华人民共和国劳动法》若干问题的意见」),
      //   剥掉最外层还剩内层的《》 → 那一种形态也得能查到。
      for (const b of [bareName(v).trim(), deepBare(v)]) {
        if (b && !out[b]) out[b] = key;
      }
    }
  }
  // ② 手写特例 —— registry 派生不出来的写法(括号变体、裸文号、前缀变体)
  for (const [k, v] of Object.entries(LAW_ALIAS_RAW)) {
    for (const b of [bareName(k), deepBare(k)]) {
      if (b && !out[b]) out[b] = v;
    }
  }
  return out;
})();

/** 兜底子串匹配用的 key 列表(长度倒序, 长的先匹配) */
export const LAW_ALIAS_KEYS_BY_LEN = Object.keys(LAW_ALIAS).sort((a, b) => b.length - a.length);

/**
 * 去掉空格后的别名索引 (2026-12-01)
 *
 * 为什么需要:
 *   税务规范性文件的文号在实践中常写成**带空格**的形态 ——
 *   「财政部 税务总局公告 2023 年第 19 号」「国税总局 2019 年第 31 号」。
 *   而规范简称里**本身也有空格**(「财政部 税务总局公告2026年第10号」中间那个空格
 *   是两个部委之间的分隔), 所以光"把输入去空格"不够 —— 得**两边都去空格**再查。
 *
 * ⚠ 只做**精确查表**, 不做模糊匹配: 去空格后必须整串等于某个键才命中,
 *   否则一律认不出 → 由守卫报红。绝不可能把 A 法认成 B 法。
 * ⚠ 若两个不同的键去空格后撞车(理论上不该发生), 这个键**直接不收录** ——
 *   宁可认不出, 不可瞎猜。
 */
export const LAW_ALIAS_SQUEEZED: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  const conflict = new Set<string>();
  for (const [k, v] of Object.entries(LAW_ALIAS)) {
    const s = k.replace(/\s+/g, '');
    if (!s) continue;
    if (out[s] && out[s] !== v) conflict.add(s);
    else out[s] = v;
  }
  for (const s of conflict) delete out[s];
  return out;
})();

/**
 * 兜底子串匹配时, 判断 key 在 bare 里是不是**一段完整的名**。
 *
 * ⚠⚠ 为什么必须有边界检查 (2026-12-01 真踩到):
 *   「火星劳动法」里含有「劳动法」→ 无边界子串匹配会把它认成《劳动法》,
 *   那等于**凭空替用户换了一部法** —— 正是项目铁律里禁止的那件事。
 *   规则: key 前面的字符不能是汉字/数字, 后面也不能是(除非 key 本身以它结尾)。
 *   「中华人民共和国劳动法」→ key「劳动法」前面是「华」→ 拒绝(正确,
 *   它本来就有精确键); 「火星劳动法」→ 前面是「星」→ 拒绝 ✅。
 */
function isWholeSegment(bare: string, key: string): boolean {
  const idx = bare.indexOf(key);
  if (idx < 0) return false;
  const before = idx === 0 ? '' : bare[idx - 1];
  const after = bare[idx + key.length] ?? '';
  const isWordChar = (c: string) => /[一-龥A-Za-z0-9]/.test(c);
  if (before && isWordChar(before)) return false;
  if (after && isWordChar(after)) return false;
  return true;
}

/**
 * 把法律名称归一到规范简称; **认不出返回 null**。
 *
 * ⚠ 归一不了就返回 null, 由守卫报出来 —— 绝不偷偷换成别的法。
 *   (老规矩: 认不出的法名不许偷换, 否则会把用户的引用改写成另一部法的第 N 条。)
 */
export function normalizeLawName(name: string): string | null {
  if (!name) return null;
  const bare = bareName(name).replace(/最高人民法院关于适用.*?的解释/g, '民诉法解释');
  if (LAW_ALIAS[bare]) return LAW_ALIAS[bare];
  // ⚠ 2026-12-01: 文号里的空格**不是规范名的一部分** ——
  //   「财政部 税务总局公告 2023 年第 19 号」和「财政部 税务总局公告2023年第19号」
  //   是同一部规范。两边都去空格后**精确**查一次(不做模糊匹配)。
  const squeezed = bare.replace(/\s+/g, '');
  if (squeezed !== bare && LAW_ALIAS_SQUEEZED[squeezed]) return LAW_ALIAS_SQUEEZED[squeezed];
  // 兜底: 子串包含。按 key 长度**倒序**匹配,
  // 否则「劳动合同法实施条例」会被「劳动合同法」先截胡。
  for (const k of LAW_ALIAS_KEYS_BY_LEN) {
    if (k.length >= 3 && isWholeSegment(bare, k)) return LAW_ALIAS[k];
  }
  if (bare.includes('民法典')) return '民法典';
  if (bare.includes('民事诉讼法')) return '民诉法';
  if (bare.includes('仲裁法')) return '仲裁法';
  return null;
}

// =====================================================
// 条号归一
// =====================================================

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 贰: 2, 两: 2, 三: 3, 叁: 3, 四: 4, 肆: 4,
  五: 5, 伍: 5, 六: 6, 陆: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9,
};
const CN_UNITS: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };

/** 把中文条号转成数字: 「第六百六十七条」→ 667 */
export function cnArticleToNumber(s: string): number | null {
  if (!s) return null;
  let total = 0;
  let section = 0;
  let num = 0;
  let seen = false;
  for (const ch of s) {
    if (ch in CN_DIGITS) {
      num = CN_DIGITS[ch];
      seen = true;
    } else if (ch in CN_UNITS) {
      section += (num === 0 ? 1 : num) * CN_UNITS[ch];
      num = 0;
      seen = true;
    } else if (ch === '万' || ch === '萬') {
      section += num;
      total += (section || 1) * 10000;
      section = 0;
      num = 0;
      seen = true;
    } else {
      break; // 到「条」为止
    }
  }
  if (!seen) return null;
  const v = total + section + num;
  return v > 0 ? v : null;
}

/**
 * 把条号文本归一成数字数组
 * 「第六百六十七条」→ [667]
 * 「第188条」→ [188]
 * 「第16-18条」→ [16,17,18]
 * 「第510、511条」→ [510,511]
 */
export function normalizeArticle(article: string): number[] {
  if (!article) return [];
  const out: number[] = [];

  // 区间: 第16-18条 / 第18-23条
  for (const m of article.matchAll(/第\s*(\d+)\s*[-–~至]\s*(\d+)\s*条/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 0 && b >= a && b - a < 200) for (let i = a; i <= b; i++) out.push(i);
  }
  // 顿号并列: 第510、511条
  for (const m of article.matchAll(/第\s*(\d+(?:\s*[、,，]\s*\d+)*)\s*条/g)) {
    for (const part of m[1].split(/[、,，]/)) {
      const n = Number(part.trim());
      if (n > 0) out.push(n);
    }
  }
  // 中文数字: 第六百六十七条
  for (const m of article.matchAll(/第\s*([零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟]+)\s*条/g)) {
    const n = cnArticleToNumber(m[1]);
    if (n) out.push(n);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

// =====================================================
// 引用解析 —— 把一句引用拆成 (规范简称, 条号)
// =====================================================

export type ParsedCitation = {
  /** 归一后的规范简称; 认不出 = null */
  lawName: string | null;
  /** 条号(阿拉伯数字, 升序去重) */
  articles: number[];
  /** 「条 + 项」形式, 如 ['第40条第3项'] */
  clauses: string[];
  /** 原始串 */
  raw: string;
  /** 解析是否成功 */
  ok: boolean;
  /** 失败原因(给守卫/人看) */
  reason?: string;
};

/**
 * 解析一句法条引用。
 *
 * 支持的写法(实测覆盖两边的全部形态):
 *   《劳动合同法》第8条
 *   《劳动法》第12、13条
 *   《劳动合同法》第12-15条
 *   《劳动合同法》第40条第3项
 *   《劳动合同法》(无条号)
 *   劳动合同法第8条            (无书名号 —— 实务库那种)
 *   劳社部发〔2005〕12号       (裸文号)
 *   《关于确立劳动关系有关事项的通知》(劳社部发[2005]12号)
 */
export function parseCitation(raw: string): ParsedCitation {
  const text = (raw ?? '').trim();
  const fail = (reason: string): ParsedCitation => ({
    lawName: null, articles: [], clauses: [], raw: text, ok: false, reason,
  });
  if (!text) return fail('空引用');

  // ① 规范名: 取**最外层**那一对书名号(嵌套写法不能只按《》抓)
  let name = '';
  const bm = extractBookTitleName(text);
  if (bm) {
    name = bm;
  } else {
    // ② 裸文号: 劳社部发〔2005〕12号 / 人社部发〔2025〕62号
    const dm = text.match(
      /([一-龥]{2,10}(?:部|厅|局|总局|委员会)?\s*(?:发|函|字)?\s*[〔\[［(（]\s*\d{4}\s*[〕\]］)）]\s*\d+\s*号)/,
    );
    if (dm) {
      name = dm[1];
    } else {
      // ③ 无书名号: 取条号之前的部分
      name = text.split(/第\s*[\d零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟]/)[0];
    }
  }
  // ⚠ **不要在这里剥括号** —— 司法解释的 `(一)/(二)/(四)` 是**区分依据**:
  //   剥了之后「…适用法律问题的解释(二)」会变成「…适用法律问题的解释」,
  //   被当成《解释(一)》, 那就把解释(二)错认成解释(一)了。
  name = name.trim();

  // ④ 条号: 从整句里抽(括注里的说明文字不含「第N条」, 抽不出多余条号)
  const articles = normalizeArticle(text);
  const clauses: string[] = [];
  for (const m of text.matchAll(/第\s*(\d+)\s*条\s*第\s*(\d+)\s*项/g)) {
    clauses.push(`第${m[1]}条第${m[2]}项`);
  }

  if (!name) return fail('引不出规范名称');
  const lawName = normalizeLawName(name);
  if (!lawName) {
    return fail(`法律名称「${name}」不在统一法条表覆盖范围`);
  }
  return { lawName, articles, clauses, raw: text, ok: true };
}

/** 取规范条目 */
export function getLawEntry(shortName: string | null | undefined): LawEntry | undefined {
  if (!shortName) return undefined;
  if (LAW_REGISTRY[shortName]) return LAW_REGISTRY[shortName];
  const n = normalizeLawName(shortName);
  return n ? LAW_REGISTRY[n] : undefined;
}

/** 对外显示名(没登记 displayName 就用简称) */
export function lawDisplayName(entry: LawEntry | undefined): string {
  if (!entry) return '';
  return entry.displayName ?? entry.shortName;
}

/**
 * 这部规范**还能不能当依据**。
 *
 * ⚠ 这是"能不能**当依据**"的判据 —— 用于法条引用校验、AI 的 legalBasis 池。
 *   「待核实」(unknown) 的规范**不能**当依据。
 *   ⚠ 与 isLawDisplayable(能不能**展示**)是两件事, 别混用。
 */
export function isLawUsable(shortName: string | null | undefined): boolean {
  const e = getLawEntry(shortName);
  if (!e) return true; // 认不出来的规范: 不在这里拦(另有守卫报红)
  return isUsableAsBasis(e.status);
}

/**
 * 这部规范**还能不能展示在页面上**。
 *
 * ⚠ 与 isLawUsable(能不能当依据)是**两件事**:
 *   · 已废止 / 已被替代 → **不能展示**(印出来就是教用户去查一份已经不能用的文件)
 *   · 待核实(unknown)   → **要展示**, 但徽标写「待核实」
 *     (地方司法文件就在这一档: 上海市高院意见 / 天津法院审理指南 / 广州中院解答 …)
 *
 * ⚠⚠ 2026-12-01 踩过的坑:
 *   早先读取边界直接用了 isLawUsable, 结果这 4 部地方司法文件被**静默丢掉** ——
 *   用户拍板的是"地方性法规**保留**但明确标注适用范围", 静默丢掉等于把"标注"
 *   变成了"删除"。而且 lawBadge 里专门给 unknown 写了「待核实」分支,
 *   丢掉它那个分支就成了死代码 —— 设计意图就是"要展示, 只是要标清楚"。
 */
export function isLawDisplayable(shortName: string | null | undefined): boolean {
  const e = getLawEntry(shortName);
  if (!e) return true; // 认不出来的规范: 不在这里拦(另有守卫报红)
  return e.status !== 'repealed' && e.status !== 'superseded';
}

/**
 * 页面上的适用范围标签。
 * - 全国适用 → '全国适用'
 * - 地方 → '仅××地区适用'
 */
export function scopeLabel(entry: LawEntry | undefined): string {
  if (!entry) return '';
  if (entry.region) return `仅${entry.region}适用`;
  return '全国适用';
}

/**
 * 页面上的效力标签, 如「法律 · 全国适用」「地方性法规 · 仅天津适用」。
 * ⚠ 状态未知时不写「现行有效」—— 没核实过就不能说有效。
 */
export function lawBadge(entry: LawEntry | undefined): string {
  if (!entry) return '';
  const level = LAW_LEVEL_LABELS[entry.level];
  const scope = scopeLabel(entry);
  const scopePart = scope ? ` · ${scope}` : '';
  if (entry.status === 'unknown') return `${level}${scopePart} · 待核实`;
  return `${level}${scopePart}`;
}

/** 页面用的规范视图 */
export type LawView = {
  /** 归一后的规范简称; 认不出 = null */
  lawName: string | null;
  /** 规范全称 */
  fullName: string | null;
  /** 效力标签, 如「法律 · 全国适用」 */
  badge: string;
  /** 是否地方性规范(地方性法规/地方政府规章/地方司法文件) */
  regional: boolean;
  /** 适用地区 */
  region?: string;
  /** 时效状态 */
  status: LawStatus | null;
  /** 还能不能当依据 */
  usable: boolean;
};

/**
 * 按规范名取页面用的视图信息。
 *
 * ⚠ 认不出的规范名 → badge 为空、usable 为 true:
 *   不在这里静默拦掉(那是守卫的活), 但也不会替它编一个效力层级。
 */
export function lawView(name: string | null | undefined): LawView {
  const lawName = name ? normalizeLawName(name) : null;
  const entry = lawName ? LAW_REGISTRY[lawName] : undefined;
  if (!entry) {
    return {
      lawName: null,
      fullName: null,
      badge: '',
      regional: false,
      region: undefined,
      status: null,
      usable: true,
    };
  }
  return {
    lawName: entry.shortName,
    fullName: entry.fullName,
    badge: lawBadge(entry),
    regional: Boolean(entry.region),
    region: entry.region,
    status: entry.status,
    usable: isUsableAsBasis(entry.status),
  };
}

/**
 * 把解析结果渲染成统一的引用串。
 * 「《劳动合同法》第8条」/「《劳动合同法》第8、9条」/「《劳动合同法》」
 *
 * ⚠ 显示名优先用 displayName(司法解释等简称不足以指认的规范)。
 */
export function formatCitation(lawName: string, articles: number[] = []): string {
  const display = `《${lawDisplayName(getLawEntry(lawName)) || lawName}》`;
  if (!articles.length) return display;
  return `${display}第${articles.join('、')}条`;
}

/**
 * 把一句**原始引用**归一成统一写法。
 *
 * ⚠ 归一只做三件事:
 *   1. 规范名 → 注册表里的显示名(《》包起来; 内层有《》时外层降成〈〉);
 *   2. 条号表达式**原样保留**(第12-15条 不拆成 第12、13、14、15条 ——
 *      区间是原文的意思, 拆开反而丢信息);
 *   3. 编辑说明**保留**(知情权边界、规章制度这类括注)。
 *
 * ⚠⚠ **文号括注一律剔除**(2026-12-01 定):
 *   「《关于确立劳动关系有关事项的通知》(劳社部发〔2005〕12号)」与
 *   「《关于确立劳动关系有关事项的通知》」指的是**同一部**文件 ——
 *   如果两种写法都算"规范形式", 那这个规范就有**两个不动点**,
 *   「写法唯一口径」就是假的(实测清单里 7 处不带文号 / 2 处带文号)。
 *   官方**标题**就是「关于确立劳动关系有关事项的通知」, 拿标题能查到原文;
 *   文号没有丢 —— 它在注册表的 `note` 里(要查文号查注册表, 别查显示串)。
 *
 * ⚠ 归一不了(认不出的规范名)就返回 null, **不许猜**。
 */
export function canonicalizeCitation(raw: string): string | null {
  const p = parseCitation(raw);
  if (!p.ok || !p.lawName) return null;
  const entry = getLawEntry(p.lawName);
  if (!entry) return null;

  // ① 条号表达式: 取第一个「第…条」(可带「第N项」), **非贪婪**,
  //    否则 `第8条(知情权边界)` 会把括注一起吞进去。
  const artMatch = raw.match(/第[^》]*?条(?:\s*第\s*\d+\s*项)?/);
  const art = artMatch ? artMatch[0].trim() : '';

  // ② 文号: 形如 (劳社部发〔2005〕12号) —— 半角/全角方括号都收
  //    ⚠ 只用来**识别**(好把它从编辑说明里排除), 不进输出 ——
  //    见函数头: 带不带文号必须只有一种规范写法。
  const docNoMatch = raw.match(/[(（]\s*([^）)]*[〔\[［(（]\s*\d{4}\s*[〕\]］)）][^）)]*号)\s*[)）]/);
  const docNoRaw = docNoMatch ? docNoMatch[1] : '';

  // ③ 编辑说明: 尾部括注里既不是文号、也不是条文的一部分的那种
  let note = '';
  const tail = raw.slice(raw.lastIndexOf('》') + 1);
  const noteMatch = tail.match(/[(（]([^）)]*)[)）]\s*$/);
  if (
    noteMatch &&
    !/^第/.test(noteMatch[1]) &&
    // ⚠ 文号已经被 ② 识别走了, 这里再取一遍就重复了
    noteMatch[1] !== docNoRaw
  ) {
    note = `（${noteMatch[1]}）`;
  }

  return `${wrapDisplayName(lawDisplayName(entry))}${art}${note}`;
}

/**
 * 给显示名套书名号。
 * ⚠ 显示名内部还有书名号的(官方的嵌套写法, 如
 *   「关于贯彻执行《中华人民共和国劳动法》若干问题的意见」),
 *   外层要用〈〉而不是《》—— 否则会印成「《…《…》…》」双层书名号,
 *   而且再归一一次还会变(不幂等)。
 */
export function wrapDisplayName(displayName: string): string {
  const dn = displayName ?? '';
  if (!dn) return '';
  return /[《》]/.test(dn) ? `〈${dn}〉` : `《${dn}》`;
}
