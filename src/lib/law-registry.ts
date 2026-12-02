// =====================================================
// 统一法条表 —— 全站唯一的「规范级」法律依据来源 (2026-12-01)
//
// citation-numeral-exempt: 本文件的 note 字段是**给维护者看的内部备注**, 不进页面(页面只拿 lawView 的 badge/status/region, 不含 note) —— 里面的中文条号是行文习惯, 不印给客户。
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
  /**
   * 该规范的**条文总数** —— 用来校验引用的条号落在范围内。
   *
   * ⚠ 2026-12-01(第十八版): 只看「有没有第X条」是不够的 ——
   *   「《民法典》第5000条」照样能解析出条号, 但民法典只有 1260 条。
   *   不查范围, 「有条号」就会被当成「有效依据」, 提示词层就会把它当权威依据喂给模型。
   * ⚠ undefined = 没登记 —— **不拦**(信息不全 ≠ 内容错误), 与 verified 同理。
   */
  articleCount?: number;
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
    articleCount: 98,
    note: '全文 98 条。第六十条: 用人单位应当自行申报、按时足额缴纳社会保险费, 非因不可抗力等法定事由不得缓缴、减免; 职工应当缴纳的社会保险费由用人单位代扣代缴, 用人单位应当按月将缴纳社会保险费的明细情况告知本人。',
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
    // ⚠ 2026-12-01(第十八版): 合同模块开始引用本法 → 已联网核实 1260 条全文 → verified: true
    articleCount: 1260,
    note: '2020-05-28 通过, 主席令第45号公布, 2021-01-01 施行, 共 7 编 1260 条。合同编通则自第463条起。⚠ 常被引错的条号: 第470条只列 8 项内容(当事人/标的/数量/质量/价款/履行期限地点方式/违约责任/争议解决), 包装运输见第596条、通知送达见第509条、合同生效见第502条; **第504条(越权代表)与第505条(超经营范围)都是「有效」规则, 不是「无效」规则**; 第807条只创设建设工程价款优先受偿权, **不含「18 个月」**(18 个月在最高法建设工程司法解释一第41条); 民法典**全文无「特许经营」条款**。',
    verified: true,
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
    effectiveDate: '2023-09-01',
    lastAmended: '2023-09-01',
    // ⚠ 2026-12-01(第十八版): 合同模块开始引用本法 → 已联网核实 2023 修正版(306 条) → verified: true
    articleCount: 306,
    note: '⚠ 简称用「民诉法」而不是「民事诉讼法」: 法条校验器的单测把 normalizeLawName(\'《中华人民共和国民事诉讼法》\') === \'民诉法\' 钉死了, 而且校验消息里会显示成《民诉法》, 改简称等于改用户看得到的东西。现行版 = 2023-09-01 第五次修正, 2024-01-01 施行, 共 306 条。⚠ 常被引错: **申请执行期间是二年(第250条), 不是三年(那是诉讼时效)**; 管辖权异议 = 第130条(答辩期 15 日见第128条), 应诉管辖 = 第130条第2款; 协议管辖 = 第35条、专属管辖 = 第34条、合同纠纷一般管辖 = 第24条、级别管辖 = **第18-21条**(第22-23条是地域管辖); 证据八类 = 第66条; 涉外编 = 第270-305条(管辖自第276条起), **准据法不在民诉法**(见《涉外民事关系法律适用法》第41条)。',
    verified: true,
  },
  仲裁法: {
    shortName: '仲裁法',
    fullName: '中华人民共和国仲裁法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2026-03-01',
    lastAmended: '2025-09-12',
    // ⚠ 2026-12-01(第十八版): **2025 年全面修订, 条号整体重排** —— 旧条号全部失效
    articleCount: 96,
    note: '⚠⚠ **2025-09-12 第十四届全国人大常委会第十七次会议修订, 2026-03-01 施行, 共 8 章 96 条** —— 是**全面修订**, 不是修正, **条号整体重排**, 旧条号一律失效: 旧第16条 → **第27条**(仲裁协议形式与内容, 第3款为新增的默示协议)、旧第17条 → **第28条**(仲裁协议无效情形)、旧第18条 → **第29条**(仲裁机构约定不明, 补充不成即无效)、旧第20条第2款 → **第31条**(效力异议, 首次开庭前提出)。⚠「同时约定仲裁和诉讼 → 仲裁条款无效」**不在仲裁法里**, 出自《最高人民法院关于适用〈中华人民共和国仲裁法〉若干问题的解释》(法释〔2006〕7号)**第7条**。⚠ 法释〔2006〕7号尚未配套修订, 其正文仍引旧条号 —— 引用时以本条 note 的新号为准。',
    verified: true,
  },
  民诉法解释: {
    shortName: '民诉法解释',
    displayName: '最高人民法院关于适用《中华人民共和国民事诉讼法》的解释',
    fullName: '最高人民法院关于适用《中华人民共和国民事诉讼法》的解释',
    level: 'judicial-interpretation',
    status: 'amended',
    effectiveDate: '2022-04-10',
    lastAmended: '2022-03-22',
    // ⚠ 2026-12-01(第十八版): 合同模块开始引用本解释 → 已联网核实(550 条) → verified: true
    articleCount: 550,
    note: '法释〔2022〕11号; 2014-12-18 通过, 2020 第一次修正, 2022-03-22 第二次修正(2022-04-10 施行), 共 550 条。⚠ **第三十三条不是管辖权异议** —— 它是「合同转让的, 合同的管辖协议对合同受让人有效…」; 管辖权异议的正确出处是**民诉法第130条 + 本解释第二百二十三条**(另参第三十五条)。合同争议解决核心条号: **第十八条**(合同履行地)、第二十条、第二十八条(建设工程施工合同按不动产纠纷确定管辖)、第二十九至三十二条(协议管辖)、第二百一十五条(仲裁条款告知与裁定不予受理的例外)、第二百一十六条(首次开庭前仲裁协议异议审查)。',
    verified: true,
  },

  // ---------- 合同模块新增规范 (2026-12-01, 第十八版) ----------
  // ⚠ 收录理由: 合同合规清单 118 项引用到的规范, 以前**不在本表**,
  //   于是法条校验 / 效力徽标 / 跨模块交叉映射全都不认它们。
  行政许可法: {
    shortName: '行政许可法',
    fullName: '中华人民共和国行政许可法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2004-07-01',
    lastAmended: '2019-04-23',
    articleCount: 83,
    note: '主席令第7号(2003-08-27 通过, 83 条), 2019-04-23 修正。关键条号: 第二条(许可定义)、第十一条与第十二条(设定事项)、第十四条(设定权限)、第十九条(行政许可事项公示制度, 公开办事指南与条件)、第二十九条与第三十二条(受理与决定期限)、第三十九条、第八十一条(未经许可擅自从事应当取得许可的活动 → 制止并处罚)。⚠ 本法是**程序与设定权限法**, **不含**建筑/医疗/危化品/电信/烟草/特种设备/金融的**具体资质要件** —— 那些要件在各自单行法与行业准入清单里。',
    verified: true,
  },
  涉外民事关系法律适用法: {
    shortName: '涉外民事关系法律适用法',
    fullName: '中华人民共和国涉外民事关系法律适用法',
    level: 'law',
    status: 'in-force',
    effectiveDate: '2011-04-01',
    articleCount: 52,
    note: '主席令第三十六号; 2010-10-28 通过, **2011-04-01 施行**, 共 52 条。⚠ **从未修正过**(常被误传修正过)。**第四十一条**: 当事人可以协议选择合同适用的法律; 当事人没有选择的, 适用履行义务最能体现该合同特征的一方当事人经常居所地法律或者其他与该合同有最密切联系的法律。第三条(明示选择)、第二条第二款(最密切联系兜底)。⚠ 涉外**合同准据法**的依据在这部法, **不在民诉法**(民诉法涉外编只管程序)。⚠ 第五十一条援引了已被《民法典》废止的《民法通则》《继承法》—— 形式有效但**不宜引用推导现行结论**。「境内履行的中外合资经营/中外合作经营/中外合作勘探开发自然资源合同适用中国法」是《民法典》第四百六十七条第二款。',
    verified: true,
  },
  商业银行法: {
    shortName: '商业银行法',
    fullName: '中华人民共和国商业银行法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2015-10-01',
    lastAmended: '2015-08-29',
    articleCount: 95,
    note: '主席令第47号(1995 公布)→主席令第13号(2003 第一次修正)→**主席令第34号(2015-08-29 第二次修正, 2015-10-01 施行)**, 共 95 条(条号按现行 2015 修正版)。**第十一条**: 设立商业银行, 应当经国务院银行业监督管理机构审查批准; 未经批准, 任何单位和个人不得从事吸收公众存款等商业银行业务, 任何单位不得在名称中使用「银行」字样。第十二条(设立条件)、第十三条(注册资本最低限额: 全国性 10 亿/城市性 1 亿/农村 5000 万, 应当实缴)、第十条(监管)。⚠ 第11条在 1995 初版是「中国人民银行」—— 引初版表述即错。⚠ 「金融机构须持牌经营」是**行政许可/金融监管**维度, 不是民法典的内容; 未取得金融许可的放贷另涉行政与刑事责任, 不宜写成民事依据。',
    verified: true,
  },
  电子签名法: {
    shortName: '电子签名法',
    fullName: '中华人民共和国电子签名法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2005-04-01',
    lastAmended: '2019-04-23',
    articleCount: 36,
    note: '2004-08-28 通过, 2005-04-01 施行, 2015-04-24 第一次修正, 2019-04-23 第二次修正, 共 36 条。关键条号: 第三条第二款(约定使用电子签名/数据电文不得仅因采用该形式否定效力)、第四条至第六条(数据电文视为书面形式/视为原件/视为满足保存要求)、第七条(数据电文不得拒绝作为证据使用)、**第八条**(真实性审查的四项因素)、**第十三条**(可靠电子签名的四项要件)、**第十四条**(可靠电子签名与手写签名或盖章具有同等法律效力)、第十五条(妥善保管签名制作数据)。⚠ **「可信时间戳」「第三方存证」不在本法** —— 那是电子认证服务/存证服务领域的规范, 不要挂在这部法名下。',
    verified: true,
  },
  档案法: {
    shortName: '档案法',
    fullName: '中华人民共和国档案法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2021-01-01',
    lastAmended: '2020-06-20',
    articleCount: 53,
    note: '主席令第四十七号; 1987-09-05 通过, 1996 与 2016 两次修正, **2020-06-20 修订**(8 章 53 条), 2021-01-01 施行, 至今未再修订。关键条号: 第十三条(归档范围; 第二款涵盖非国有企业事业单位保存本单位相关材料)、第十四条第一款(定期移交集中管理)、**第二十一条**(鉴定档案保存价值的原则、保管期限的标准与销毁程序, **由国家档案主管部门制定**)、第二十七条(满二十五年向社会开放)、第三十六条与第三十七条(电子档案管理; 电子档案与传统载体档案具有同等效力)。⚠ 清单里「保存期不少于诉讼时效届满后 3-5 年」**不是本法的要求** —— 本法只把保管期限标准的制定权授权给国家档案主管部门, 那个数字是企业内部惯例。',
    verified: true,
  },

  // ---------- 合同模块新增司法解释 / 行政法规 / 规范性文件 ----------
  民事诉讼证据规定: {
    shortName: '民事诉讼证据规定',
    displayName: '最高人民法院关于民事诉讼证据的若干规定',
    fullName: '最高人民法院关于民事诉讼证据的若干规定',
    level: 'judicial-interpretation',
    status: 'in-force',
    effectiveDate: '2020-05-01',
    articleCount: 100,
    note: '法释〔2019〕19号; 2001-12-06 通过, 2019-10-14 修正, 2019-12-25 公布, 2020-05-01 施行, 共 100 条。**第十四条**: 电子数据的范围(网页与网络平台发布信息、手机短信与电子邮件与即时通信等通信信息、用户注册信息与身份认证信息与电子交易记录与登录日志、电子文件等); 第十五条(原件与视为原件); 第九十三条(电子数据真实性的七项判断因素); **第九十四条**(由中立第三方平台提供或者确认的电子数据, 人民法院可以确认其真实性; 经公证机关公证的电子数据, 应当确认)。⚠ 清单里「最高法电子数据规定」就是指这一部 —— 不是互联网法院规定, 也不是在线诉讼规则。',
    verified: true,
  },
  仲裁法解释: {
    shortName: '仲裁法解释',
    displayName: '最高人民法院关于适用《中华人民共和国仲裁法》若干问题的解释',
    fullName: '最高人民法院关于适用《中华人民共和国仲裁法》若干问题的解释',
    level: 'judicial-interpretation',
    status: 'in-force',
    effectiveDate: '2006-09-08',
    articleCount: 31,
    note: '法释〔2006〕7号; 2005-12-26 通过, 2006-09-08 施行, 共 31 条。**第七条**: 当事人约定争议可以向仲裁机构申请仲裁也可以向人民法院起诉的, 仲裁协议无效 —— 这是清单「仲裁 vs 诉讼」的唯一正确出处(不在仲裁法里)。第一条(书面形式含数据电文)、第二条(概括约定合同争议的效力)、第三条至第六条(机构名称不准确/只约定规则/两个以上机构/某地机构)、第八条(合并分立后继受人有效)、第二十七条(事后以无效为由不予支持)。⚠ 本解释正文仍引**旧仲裁法条号**(第16、17、18、20、58条), 2026-03-01 新法施行后对应新法第27、28、29、31条; 最高法称正在制定配套解释, 截至 2026-12-01 官方源未见公布。',
    verified: true,
  },
  建设工程解释一: {
    shortName: '建设工程解释一',
    displayName: '最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（一）',
    fullName: '最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（一）',
    level: 'judicial-interpretation',
    status: 'in-force',
    effectiveDate: '2021-01-01',
    articleCount: 45,
    note: '法释〔2020〕25号; 2020-12-25 通过, 2020-12-29 公布, 2021-01-01 施行, 共 45 条。关键条号: 第一条(未取得资质/超越资质等级/借用资质/应招标未招标或中标无效/转包违法分包 → 合同无效)、第二条(中标合同)、第四条与第五条(资质取得时间、劳务分包)、第九条(竣工日期认定)、第十七条(质量保证金返还期限)、第十八条(保修人责任)、第二十一条至第二十七条(结算与利息)、第三十五条至第四十二条(建设工程价款优先受偿权), **第四十一条: 承包人应当在合理期限内行使优先受偿权, 但最长不得超过十八个月, 自发包人应当给付建设工程价款之日起算**。⚠ **18 个月不在《民法典》第八百零七条里**(807 条只创设权利本身); ⚠ **「缺陷责任期」也不在本解释**(在建质〔2017〕138号《建设工程质量保证金管理办法》第二条: 一般 1 年、最长不超过 2 年); 保修期见《民法典》第八百零一条。⚠ 已被法释〔2026〕12号《解释（二)》(2026-06-30 施行)补充, 未被取代, 不一致处以后者为准。',
    verified: true,
  },
  建设工程解释二: {
    shortName: '建设工程解释二',
    displayName: '最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（二）',
    fullName: '最高人民法院关于审理建设工程施工合同纠纷案件适用法律问题的解释（二）',
    level: 'judicial-interpretation',
    status: 'in-force',
    effectiveDate: '2026-06-30',
    articleCount: 23,
    note: '法释〔2026〕12号; 2026-03-17 通过, 2026-06-29 公布, 2026-06-30 施行, 共 23 条。关键条号: 第一条至第三条(应招标未招标的效力认定、禁止串通投标与先行谈判、出借资质合同无效)、第十八条(主张已行使优先受偿权的条件)、第十九条与第二十条(工程价款债权受让人、保险金等主张优先受偿)、**第二十一条(优先受偿权行使期限的起算)**、第二十二条(违法发包与转包违法分包应通报移送)。⚠ 这是《解释（一）》的补充, 不是替代。',
    verified: true,
  },
  民间借贷解释: {
    shortName: '民间借贷解释',
    displayName: '最高人民法院关于审理民间借贷案件适用法律若干问题的规定',
    fullName: '最高人民法院关于审理民间借贷案件适用法律若干问题的规定',
    level: 'judicial-interpretation',
    status: 'amended',
    effectiveDate: '2021-01-01',
    lastAmended: '2020-12-23',
    articleCount: 31,
    note: '法释〔2020〕17号; 2015-06-23 通过, 2020-08-18 第一次修正, 2020-12-23 第二次修正, 2021-01-01 施行, 共 31 条。关键条号: 第一条第二款(经金融监管部门批准设立的从事贷款业务的金融机构及其分支机构因发放贷款等相关金融业务引发的纠纷, 不适用本规定)、**第二十五条**(约定利率超过合同成立时一年期贷款市场报价利率四倍的除外)、第二十七条(利滚本)、第二十八条(逾期利率上限)、第二十九条(利息与违约金等合计上限)、第三十一条(时间效力)。⚠ 「自然人之间借款自交付时成立」是**《民法典》第六百七十九条**, 不在本解释; ⚠ 截至 2026-12-01 未发现更新版本。',
    verified: true,
  },
  失信被执行人名单规定: {
    shortName: '失信被执行人名单规定',
    displayName: '最高人民法院关于公布失信被执行人名单信息的若干规定',
    fullName: '最高人民法院关于公布失信被执行人名单信息的若干规定',
    level: 'judicial-interpretation',
    status: 'amended',
    effectiveDate: '2017-05-01',
    lastAmended: '2017-01-16',
    articleCount: 13,
    note: '法释〔2017〕7号(原法释〔2013〕11号); 2017-01-16 审委会第1707次会议通过, 2017-02-28 公布, **2017-05-01 施行**, 共 13 条。**第一条**: 列入失信被执行人名单的六种情形(有履行能力而拒不履行生效法律文书确定义务 / 伪造证据暴力威胁妨碍抗拒执行 / 虚假诉讼虚假仲裁或隐匿转移财产规避执行 / 违反财产报告制度 / 违反限制消费令 / 无正当理由拒不履行执行和解协议)。**第七条**: 各级人民法院应当将失信被执行人名单信息录入**最高人民法院失信被执行人名单库**并统一向社会公布 —— 查询入口为**中国执行信息公开网**(zxgk.court.gov.cn)。第六条(公布信息内容)、第八条第二款(向征信机构通报)、第十一条与第十二条(申请纠正与复议)。⚠ 清单里「最高法相关规定」(穿透核查股东与实际控制人、避免与失信被执行人交易)就是指这一部。',
    verified: true,
  },
  商业特许经营管理条例: {
    shortName: '商业特许经营管理条例',
    fullName: '商业特许经营管理条例',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2007-05-01',
    articleCount: 34,
    note: '国务院令第485号(2007-01-31 国务院常务会议通过, 2007-02-06 公布, 2007-05-01 施行), 共 34 条。⚠ **自 2007-05-01 施行以来未作任何修改**(常被误传「2016 年修改」—— 国务院令第666号修改的 66 部行政法规不含本条例)。关键条号: 第三条第二款(企业以外的其他单位和个人不得作为特许人)、**第七条(至少 2 个直营店且经营时间超过 1 年)**、第八条(首次订立特许经营合同之日起 15 日内备案; 省内→省级商务主管部门, 跨省→国务院商务主管部门)、第十一条(书面合同必备条款)、**第十二条(冷静期: 被特许人可在一定期限内单方解除合同)**、第十三条(特许经营期限不少于 3 年)、第十七条第二款(广告不得欺骗误导)、第二十条至第二十三条(信息披露: 订立合同之日前至少 30 日书面提供信息; 隐瞒或提供虚假信息的, 被特许人可以解除合同)、第二十四条(不具备两店一年条件的罚则)。',
    verified: true,
  },
  建设工程质量保证金管理办法: {
    shortName: '建设工程质量保证金管理办法',
    fullName: '建设工程质量保证金管理办法',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2017-07-01',
    articleCount: 15,
    note: '建质〔2017〕138号; 住房和城乡建设部、财政部联合印发(2017-06-20), **2017-07-01 施行**, 共 15 条。⚠ 层级是**部门规范性文件**, 不是部门规章也不是法律。**第二条第三款: 缺陷责任期一般为 1 年, 最长不超过 2 年, 由发、承包双方在合同中约定**。第七条(预留比例不得高于工程价款结算总额的 3%; 银行保函替代)、第八条(缺陷责任期起算: 自工程通过竣工验收之日起计; 发包人原因无法按期验收的, 自承包人提交竣工验收报告 90 天后起计)、第十五条(施行日期 + **原建质〔2016〕295号同时废止**)。⚠ 「缺陷责任期」的真正出处在这里 —— 不在《民法典》, 也不在最高法建设工程司法解释(一); ⚠ **「保修期」是另一个概念**(见《建设工程质量管理条例》第四十条)。',
    verified: true,
  },
  建设工程质量管理条例: {
    shortName: '建设工程质量管理条例',
    fullName: '建设工程质量管理条例',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '2019-04-23',
    lastAmended: '2019-04-23',
    articleCount: 82,
    note: '国务院令第279号(2000-01-30 发布施行)→第687号(2017-10-07 第一次修订)→**第714号(2019-04-23 第二次修订, 现行)**, 共 82 条。**第四十条: 最低保修期限** —— 基础设施工程、房屋建筑的地基基础工程和主体结构工程为设计文件规定的该工程的合理使用年限; 屋面防水工程、有防水要求的卫生间、房间和外墙面的防渗漏为 5 年; 供热与供冷系统为 2 个采暖期、供冷期; 电气管线、给排水管道、设备安装和装修工程为 2 年; 其他项目由发承包双方约定; **保修期自竣工验收合格之日起计算**。第三十九条(质量保修制度与保修书)、第四十一条(保修范围内的质量问题, 施工单位应履行保修义务并赔偿损失)。⚠ **保修期 ≠ 缺陷责任期**, 二者不得混用(缺陷责任期见建质〔2017〕138号第二条第三款)。',
    verified: true,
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
    articleCount: 38,
    note: '2024-12-25 十四届全国人大常委会第十三次会议通过, 主席令第41号公布。共6章38条(条号连续无缺号)。第十条(税率: 货物/加工修理修配服务/有形动产租赁服务/进口货物 13%; 交通运输/邮政/基础电信/建筑/不动产租赁服务/销售不动产/转让土地使用权/四类农产品等 9%; 服务与无形资产 6%; 出口货物与跨境服务、无形资产零税率)、第十一条(简易计税征收率 3%)、第十二条(两项以上应税交易涉不同税率、征收率须分别核算, 未分别核算的从高适用)、第十三条(一项应税交易涉两个以上税率、征收率的按主要业务适用)、第十六条(进项税额抵扣)、第二十二条(六项不得抵扣)、第二十三条(起征点; 标准由国务院规定)、第三十条(计税期间 + 月/季期满 15 日内申报; 十日/十五日计税期间的申报期限为自次月一日起 15 日内)、第三十一条(十日/十五日为期满 5 日内预缴)、第三十八条(本法自2026年1月1日起施行,《中华人民共和国增值税暂行条例》同时废止)。⚠ **「按次(日)1000 元」不是法条内容**, 在 财政部 税务总局公告2026年第10号 第一条; ⚠ **「3% 减按 1%」也不在法条里**, 在同公告第三条。',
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
    articleCount: 94,
    note: '全文 94 条(第九十四条为本法施行条款)。第三十二条(滞纳金, 按日万分之五)、第六十二条(未按期申报: 责令限期改正, 可处二千元以下罚款; 情节严重的, 可处二千元以上**一万元以下**罚款 —— ⚠ 上限是 1 万元, 不是 5 万元)。⚠ 增值税法本身**不写罚则**, 逾期申报后果只能引这部法。',
    verified: true,
  },
  企业所得税法: {
    shortName: '企业所得税法',
    fullName: '中华人民共和国企业所得税法',
    level: 'law',
    status: 'amended',
    effectiveDate: '2008-01-01',
    lastAmended: '2018-12-29',
    articleCount: 60,
    note: '主席令第63号公布; 2017年主席令第64号第一次修正, 2018年主席令第23号第二次修正。共8章60条(第六十条为本法施行条款)。第四条(企业所得税的税率为 25%; 非居民企业取得第三条第三款所得的适用 20%)、第九条(公益性捐赠: 年度利润总额 12% 以内的部分准予扣除, 超过部分准予结转以后三年内扣除)、第十条(不得扣除的支出)、第二十八条(符合条件的小型微利企业减按 20% 的税率; 高新技术企业减按 15%)、第五十四条(分月或者分季预缴 + 自年度终了之日起五个月内汇算清缴)。⚠ **「300 万元 / 300 人 / 5000 万元」三个条件不在第二十八条**, 在 财政部 税务总局公告2023年第12号 第五条; ⚠ 法条写的是「自年度终了之日起五个月内」, 「5 月 31 日前」是实务换算, 不是法条字面。',
    verified: true,
  },
  印花税法: {
    shortName: '印花税法',
    fullName: '中华人民共和国印花税法',
    level: 'law',
    status: 'in-force',
    effectiveDate: '2022-07-01',
    articleCount: 20,
    note: '全文 20 条。主席令第八十九号公布, 2022-07-01 施行, 同日《印花税暂行条例》废止(第二十条)。第四条(税目、税率依照所附《印花税税目税率表》执行)、第五条(计税依据: 合同所列金额, 不含列明的增值税税款)、第六条(未列明金额时计税依据的确定方式, **不是**应纳税额计算方式)、第八条(应纳税额 = 计税依据 × 适用税率)、第十二条(8 项免税凭证)。⚠ 二手资料里有"2025 修订版"的说法, 但未见官方修正案 —— 如出现人大常委会修改决定, 状态改为 amended。',
    verified: true,
  },

  // ---------- 行政法规 ----------
  增值税法实施条例: {
    shortName: '增值税法实施条例',
    fullName: '中华人民共和国增值税法实施条例',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2026-01-01',
    articleCount: 54,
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
    articleCount: 43,
    note: '国务院令第764号(2023-07-20 公布施行), 现行43条。删旧第18条(跨省临时经营保证金)、旧第34条(发票填写情况核对卡) → 旧19~33条变现行18~32条(前移1), 旧35~45条变现行33~43条(前移2)。现行第二十条=拒收权, 第二十一条=开具时限/栏目/如实开具, 第二十八条=存根联保存5年。',
    verified: true,
  },
  个人所得税法实施条例: {
    shortName: '个人所得税法实施条例',
    fullName: '中华人民共和国个人所得税法实施条例',
    level: 'administrative-regulation',
    status: 'in-force',
    effectiveDate: '2019-01-01',
    articleCount: 36,
    note: '国务院令第707号第四次修订, 全文 36 条。第六条 = 九项个人所得的**范围**界定(工资薪金/劳务报酬/稿酬/特许权使用费等)。⚠ 第十六条是"财产转让所得财产原值确定", 与汇算清缴期限无关 —— 综合所得汇算期限的法律级出处是《个人所得税法》第十一条。',
    verified: true,
  },
  企业所得税法实施条例: {
    shortName: '企业所得税法实施条例',
    fullName: '中华人民共和国企业所得税法实施条例',
    level: 'administrative-regulation',
    status: 'amended',
    effectiveDate: '2008-01-01',
    lastAmended: '2024-12-06',
    articleCount: 132,
    note: '国务院令第512号; 第一次修订国务院令第714号(2019-04-23); 第二次修订国务院令第797号(2024-12-06 公布, 2025-01-20 施行)。共8章132条(第一百三十二条为本条例施行条款)。第九条(应纳税所得额以**权责发生制**计算: 属于当期的收入和费用, 不论款项是否收付均计入当期)、第十九至二十三条(各类收入的确认时点: 租金按合同约定的承租人应付租金日期、特许权使用费按应付日期、接受捐赠按实际收到捐赠资产的日期、分期收款销售货物按合同约定的收款日期、持续 12 个月以上的建筑安装等按纳税年度内完工进度或者完成的工作量)、第二十五条(视同销售)、第三十四条(合理的工资薪金支出)、第四十条(职工福利费 14%)、第四十一条(工会经费 2%)、第四十二条(职工教育经费 2.5%)、第四十三条(业务招待费 60% 且 ≤ 营收 5‰)、第四十四条(广告费和业务宣传费 15%)。⚠ 公益性捐赠 12% 在《企业所得税法》第九条, 不在本条例; ⚠ 广告费 30% 的特殊行业口径另有专门公告, 也不在本条例。',
    verified: true,
  },

  // ---------- 部门规章 ----------
  会计档案管理办法: {
    shortName: '会计档案管理办法',
    fullName: '会计档案管理办法',
    level: 'department-rule',
    status: 'in-force',
    effectiveDate: '2016-01-01',
    articleCount: 30,
    note: '财政部、国家档案局令第79号, 2016-01-01 施行。第十四条 = 保管期限分永久/定期两类(定期分10年、30年两档) + 起算日(会计年度终了后第一天); 第十五条 = 各类年限按本办法**附表1**执行, 办法规定的期限为最低期限。附表1: 原始凭证/记账凭证/总账明细账/日记账 30年, 月度季度半年度财务会计报告 10年, 年度财务会计报告 永久, 纳税申报表 10年。⚠ **合同档案不适用本办法**(第六条归档范围不含合同, 第二十八条明文排除文书类), 合同类要引国家档案局令第10号。同时废止原财会字〔1998〕32号。',
    verified: true,
  },
  发票管理办法实施细则: {
    shortName: '发票管理办法实施细则',
    fullName: '中华人民共和国发票管理办法实施细则',
    level: 'department-rule',
    status: 'amended',
    effectiveDate: '1994-01-01',
    lastAmended: '2024-01-15',
    note: '国家税务总局令第56号(2024-01-15 第四次修正, 2024-03-01 施行; ⚠ 是税务总局令, 不是国务院令)。第二十四条 = 开具时限规则(必须在发生经营业务确认营业收入时开具发票, 未发生经营业务一律不准开具); 第二十五条 = 第十九条"不得变更金额"含单价与数量; 第二十九条 = "与实际经营业务情况不符"的两种情形; 第四十条 = 以其他凭证代替发票使用的三种情形(应当开具而未开具、以发票外凭证或自制凭证用于抵扣/退税/税前扣除/财务报销、取得不符合规定的发票用于上述用途)。',

    verified: true,
  },

  // ---------- 规范性文件 ----------
  '财政部 税务总局公告2026年第10号': {
    shortName: '财政部 税务总局公告2026年第10号',
    fullName: '财政部 税务总局关于增值税法施行后增值税优惠政策衔接事项的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2026-01-01',
    note: '2026-01-30 发布。第一条: 增值税起征点标准(按月10万 / 按季30万 / 按次(日)1000元), 执行至 2027-12-31。第三条: 3% 征收率**减按 1%** 征收/预缴(除销售、出租不动产或者转让土地使用权之外), 执行至 2027-12-31。⚠ 法条里**没有**「按次(日)1000 元」, 也**没有**「减按 1%」, 这两项都只在本公告里。第六条: 在2025年12月31日前制发文件规定的国内环节增值税优惠政策同时停止执行 —— 所以 财政部 税务总局公告2023年第19号 已停止执行。',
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
    note: '2023-08-02 发布, 政策执行期至 2027-12-31。第三条: 小型微利企业减按25%计算应纳税所得额, 按20%的税率缴纳企业所得税 → **实际税负 5%**, 没有 10% 那一档。第五条: 小型微利企业定义 = 从事国家**非限制和禁止行业**, 且同时符合年度应纳税所得额 ≤ 300 万元、从业人数 ≤ 300 人、资产总额 ≤ 5000 万元 —— ⚠ 这三个条件**在第五条, 不在《企业所得税法》第二十八条**; 且公告**未列举任何具体行业**, 须自行对照国家限制和禁止行业目录。⚠ 原清单写的"财税〔2023〕12号"这个文号不存在, 是张冠李戴。',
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
  '财政部 税务总局公告2023年第32号': {
    shortName: '财政部 税务总局公告2023年第32号',
    fullName: '财政部 税务总局关于进一步完善个人所得税综合所得汇算清缴有关事项的公告',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2024-01-01',
    note: '2023-08-18 发布, 政策期 2024-01-01 至 2027-12-31。年度综合所得收入**不超过 12 万元**且需要汇算清缴补税的, 或者年度汇算清缴补税金额**不超过 400 元**的, 居民个人**可免于办理**综合所得汇算清缴(存在扣缴义务人未依法预扣预缴税款情形的除外)。⚠ 原清单写的"60 万元以下可免于办理"是**错的** —— 6 万元是"应当办理"的判断门槛(实施条例第二十五条)与"简易申报退税"门槛(总局令第57号第二十三条), 免办门槛是 12 万元 / 400 元。',
    verified: true,
  },
  国务院关于提高个人所得税有关专项附加扣除标准的通知: {
    shortName: '国务院关于提高个人所得税有关专项附加扣除标准的通知',
    fullName: '国务院关于提高个人所得税有关专项附加扣除标准的通知',
    level: 'normative-document',
    status: 'in-force',
    effectiveDate: '2023-01-01',
    note: '国发〔2023〕13号, 2023-01-01 起执行。一、3岁以下婴幼儿照护专项附加扣除标准由每个婴幼儿每月 1000 元提高到 **2000 元**; 二、子女教育专项附加扣除标准由每个子女每月 1000 元提高到 **2000 元**; 三、赡养老人专项附加扣除标准由每月 2000 元提高到 **3000 元**(独生子女定额, 非独生子女分摊 3000 元、每人不超过 1500 元)。⚠ 这是对国发〔2018〕41号《个人所得税专项附加扣除暂行办法》第五、八、二十二条的修改 —— 引扣除标准要引本通知, 暂行办法原文仍写 1000 元。',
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
    effectiveDate: '2018-07-01',
    note: '国家税务总局公告2018年第28号, 2018-07-01 施行。第二十条为本公告施行条款。第四条 = 税前扣除凭证的三性原则(真实性/合法性/关联性); 第六条 = 应在当年度汇算清缴期结束前取得税前扣除凭证; 第九条、第十二条(不合规发票不得作为税前扣除凭证); 第十五条(被告知之日起60日内补开或换开)、第十六条(未补开换开的, 相应支出不得在发生年度税前扣除)、第十七条(追补年限不超过五年)。⚠ "汇算清缴期结束前取得凭证"是**第六条**, 不是第四条。',
    verified: true,
  },
  个体工商户个人所得税计税办法: {
    shortName: '个体工商户个人所得税计税办法',
    fullName: '个体工商户个人所得税计税办法',
    level: 'department-rule',
    status: 'amended',
    articleCount: 43,
    note: '国家税务总局令第35号公布, 2018年修正。第二条: 实行查账征收的个体工商户应当按照本办法计算并申报缴纳个人所得税; 第五条(权责发生制); 第七条(收入总额减除成本、费用、税金、损失、其他支出及可弥补亏损后的余额为应纳税所得额)。个人独资企业、合伙企业若实行查账征税办法, 其生产经营所得比照本办法确定(财税〔2000〕91号附件1第六条)。⚠ 旧的《个体工商户个人所得税计税办法(试行)》(国税发〔1997〕43号)已被本办法第四十三条废止。',
    verified: true,
  },
  企业文件材料归档范围和档案保管期限规定: {
    shortName: '企业文件材料归档范围和档案保管期限规定',
    fullName: '企业文件材料归档范围和档案保管期限规定',
    level: 'department-rule',
    status: 'in-force',
    articleCount: 21,
    note: '国家档案局令第10号, 2013-02-01 施行, 全文 21 条(有条款编号)。第七条(保管期限分永久、定期, 定期一般分30年、10年)、第八条第(三)项(重要合同、协议及补充协议 → 永久)、第九条第(八)项(一般性合同、协议)、第十条(期限见附表)、第十一条(该期限为**最低期限**)。⚠ 合同的具体年限全在**附表《企业管理类档案保管期限表》第11.4项**, 正文条文中查无这些数字: 11.4.1 战略合作协议、重要谈判的合同协议 = 永久; 11.4.2 长期合同或协议及其补充件 = 重要的永久 / 一般的 30 年; 11.4.3 短期合同或协议及其补充件 = 重要的 30 年 / 一般的 10 年。⚠ 合同**不适用**《会计档案管理办法》附表 —— 79号令附表里没有"合同"这一项。',
    verified: true,
  },
  个人所得税专项附加扣除暂行办法: {
    shortName: '个人所得税专项附加扣除暂行办法',
    fullName: '个人所得税专项附加扣除暂行办法',
    level: 'normative-document',
    status: 'amended',
    effectiveDate: '2019-01-01',
    lastAmended: '2023-01-01',
    articleCount: 32,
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
  // ⚠ 2026-12-01(第十八版)修: 原来这里是 `/最高人民法院关于适用.*?的解释/` →
  //   把**任何**「最高人民法院关于适用…的解释」都改写成「民诉法解释」,
  //   于是《最高人民法院关于适用〈中华人民共和国仲裁法〉若干问题的解释》
  //   被吞成「民诉法解释」—— 引到的条号会变成另一部法的条号。
  //   → 只认「关于适用民事诉讼法的解释」这一部, 其余按 alias 表正常匹配。
  const bare = bareName(name).replace(
    /最高人民法院关于适用(中华人民共和国)?民事诉讼法的?解释/g,
    '民诉法解释',
  );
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
