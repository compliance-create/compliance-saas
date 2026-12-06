// =====================================================
// 要素式诉状 · 标准范例骨架 (2026-12-05, 第二十九版)
// =====================================================
//
// 这个文件干什么:
//   把《最高人民法院要素式诉状标准范例》的**原文**解析成结构化骨架,
//   再把用户填的 28 要素 + AI 抽取的内容**回填**进去,
//   最后渲染成「填写好的要素式诉状」(Word + PDF)。
//
// 为什么要有这一层(而不是直接让 LLM 写一篇文章):
//   用户要的是**标准范例那种形式**: 栏目固定、逐项填写、勾选框打勾。
//   让 LLM 自由发挥一定写不出这个形式, 而且栏目会漏、会编。
//   → 版式必须**由代码从范例原文抽出来**, LLM 只负责往栏目里填内容。
//
// 三条硬纪律(与 yaosu-import.ts 一脉相承):
//   ① **不许编造**: 范例里没有的栏目不许出现; 用户没给的内容不许出现。
//   ② **接地校验**: AI 填进栏目的内容里的数字/金额/日期, 必须在用户原文里出现过,
//      否则整条丢弃(宁可留空, 也不能写错金额)。
//   ③ **宁可少填**: 抽不到的项留成空白填写线(标准范例本来就是这样), 不猜。
//
// ⚠⚠ **逐字保留原文**是版式保真的关键:
//   标准范例里的勾选框是真实的「□」, 填空位是**真实的空格串**
//   (如「支付赔偿金                元」), 所以本 IR 用 token 序列建模 ——
//     文字(literal) 原样输出;
//     填空位(blank) 保留位置, 回填时替换成真实值(没填就留空);
//     勾选框(box) 保留位置, 回填时决定打勾还是空框。
//   → 渲染出来的骨架与范例**逐字一致**, 只有被填的地方变了。
//
// ⚠ 本文件刻意**不 import prisma / next** —— 纯类型 + 纯函数, 守卫可以编译后 require 真跑。
// =====================================================

// ------------------------------------------------------------
// 1. 行内 token
// ------------------------------------------------------------

/**
 * 行内一个 token。
 *
 * ⚠ 三种 token 对应三种处理方式, 渲染时不能混:
 *   · literal —— 原样文字(提示语、单位词、说明、标签)
 *   · blank   —— 填空位(原文里是一串空格), 回填时换成真实值
 *   · box     —— 勾选框(原文里的「□」), 回填时决定打勾还是空框
 */
export type LineToken =
  /** 原样文字 */
  | { kind: 'literal'; text: string; group?: string }
  /**
   * 填空位。hint 是给 LLM / 用户看的字段提示(如「支付赔偿金」)。
   *
   * ⚠ unit 非空时表示这是**复合填空位** —— 原文里是
   *   「      年        月        日」这样被单位字隔开的多格,
   *   它们其实是一个日期。回填时整体替换成「1990 年 06 月 27 日」。
   * ⚠ group 是复合填空位的分组 id(同组的 blank 与中间的 literal 共享它),
   *   回填层按 group 整体替换, 避免把「年」「月」「日」重复输出。
   */
  | { kind: 'blank'; id: string; hint: string; unit?: string[]; group?: string }
  /**
   * 勾选框。option 是**紧挨着框的那段文字**(如「男」「无」「个人独资企业」)。
   * ⚠ option 为空的情况: 原文形如「□是」(框在前)。
   */
  | { kind: 'box'; id: string; option: string; group?: string };

// ------------------------------------------------------------
// 2. 栏位与行
// ------------------------------------------------------------

/** 栏位类型 —— 决定回填时怎么处理 */
export type FieldControl =
  /** 普通文字 */
  | 'text'
  /** 勾选(选项来自 token 里的 box) */
  | 'choice'
  /** 日期(1990-06-27) */
  | 'date'
  /** 金额(元) */
  | 'amount'
  /** 没有标签的纯内容 */
  | 'none';

/**
 * 一个栏位 —— 一行里「标签 + 其后的内容」。
 *
 * ⚠ 一行可能有多个栏位(如「工作单位： 职务： 联系电话：」是 3 个),
 *   所以一行是 fields 数组。
 */
export type StandardField = {
  /** 标签文字(不含冒号); 没有标签则空串 */
  label: string;
  /** 该栏位的内容 token */
  tokens: LineToken[];
  /** 控件类型(由已知标签字典决定; 未知标签一律 'text') */
  control: FieldControl;
};

/** 一行 */
export type StandardLine = {
  fields: StandardField[];
  /**
   * 这一行是**上一个栏位的续行**(owner = 那个栏位的标签)。
   *
   * ⚠ 范例里栏位的值经常跨行(法人「类型」有 15 个选项、分 7 行写),
   *   续行必须记清它属于谁, 渲染时才能归到同一个表格单元格里。
   */
  owner?: string;
};

// ------------------------------------------------------------
// 3. 骨架
// ------------------------------------------------------------

/**
 * 一个「组」—— 既可以是编号项(第 1 项、第 2 项), 也可以是无编号小节(担保方式、承诺)。
 *
 * ⚠ 为什么把两者放一起: 63 套范例里有两类文书形态 ——
 *   ① 诉讼请求类(民事/行政/刑事/知识产权/海事/环境资源): 大量编号项;
 *   ② 执行类(8 套): 没有编号项, 是「担保信息 / 担保方式 / 被担保的债权数额 / 承诺」式小节。
 *   渲染时两者都是「左列标题 + 右列内容」, 合成一个模型最省事, 也不会漏掉执行类。
 */
export type StandardGroup = {
  /** 编号: '1'(无编号小节为 undefined) */
  no?: string;
  /** 标题: '给付价款（元）' / '担保方式' */
  title: string;
  /**
   * 标题的 **token 序列**(逐字保留原文, 含勾选框)。
   *
   * ⚠⚠ 为什么标题也要 token 化:
   *   行政类范例的诉讼请求项标题是「1. □确认不履行法定职责行为违法」——
   *   那个「□」是**表格里的勾选列**, 是真内容, 不是标题里的一个字符。
   *   只留字符串 → 框既画不出来, 也数不进框数 → 成稿少一个勾选位。
   *   → 标题必须同时有 `title`(纯文本, 供匹配/核对) 和 `titleTokens`(供渲染)。
   */
  titleTokens: LineToken[];
  /** 该组下的行 */
  lines: StandardLine[];
};

/** 一个章节(如 诉讼请求和依据 / 担保信息) */
export type StandardSection = {
  /** 归类键: parties / claims / facts / jurisdiction / mediation / evidence / other */
  key: string;
  /** 章节标题(范例原文) */
  title: string;
  /** 章节开头的引言(如「（可完整表述诉讼请求；…）」) */
  intro: string[];
  /** 章节下的组 */
  groups: StandardGroup[];
};

/**
 * 一个当事人块(原告 / 被告 / 第三人 / 委托诉讼代理人 …)。
 *
 * ⚠ 块里的栏位**保留原始行结构**(lines), 而不是拍平成字段数组 ——
 *   因为范例里一个块里的选项可能跨多行(法人「类型」有 15 个选项, 分 5 行),
 *   拍平会丢信息。渲染时整块放进表格右列, 逐行还原。
 */
export type StandardPartyBlock = {
  /** 角色: 原告 / 被告 / 第三人 / 委托诉讼代理人 / 担保人 … */
  role: string;
  /** 括号里的类型: （自然人）/（法人、非法人组织）/ … */
  subType: string;
  /**
   * 类型行的**原始分行**(范例里「（行政机关或者法律、」「法规、规章授权的」「组织）」是三行)。
   *
   * ⚠ 只留拼起来的一行会丢排版, 而且核对时这三行都判成「没被覆盖」。
   */
  subTypeLines: string[];
  /** 该块下的行, 按范例原文顺序 */
  lines: StandardLine[];
};

/** 整份标准范例的骨架 */
export type StandardSkeleton = {
  /** 模板 slug */
  slug: string;
  /** 文书种类: 民事起诉状 / 行政起诉状 / 执行担保申请书 / … */
  docType: string;
  /** 案由副标题: （买卖合同纠纷） */
  caseTitle: string;
  /** 开头的说明段(说明 1~4 条 + ★特别提示★) */
  notice: string[];
  /** 当事人信息区的块, 按原文顺序 */
  parties: StandardPartyBlock[];
  /** 其余章节 */
  sections: StandardSection[];
  /** 结尾有没有「具状人（签字、盖章）： 日期：」 */
  hasSignature: boolean;
  /**
   * 落款区的**原文行**(如「具状人（签字、盖章）： 日期：」)。
   *
   * ⚠ 必须存原文 —— 落款行是范例里的一整行文字, 渲染时要原样出现;
   *   只留一个 `hasSignature: true` 布尔值, 那一行的字就没了,
   *   核对时会被判成「丢内容」。
   */
  signLines: string[];
  /** 骨架里出现过的所有组总数(守卫用) */
  groupCount: number;
};

// ------------------------------------------------------------
// 4. 渲染中间模型 (docx 与 pdf 两个渲染器都消费它)
// ------------------------------------------------------------

/**
 * 渲染用的一个 token。
 *
 * ⚠ literal 与 value 的区别: literal 是范例原文, value 是回填进去的真实内容。
 */
export type RenderToken =
  /** 原样文字 */
  | { kind: 'text'; text: string }
  /** 填进去的值(已接地校验) */
  | { kind: 'value'; text: string }
  /** 勾选框(checked 决定打勾还是空框) */
  | { kind: 'box'; option: string; checked: boolean };

/** 渲染用的一行(栏位级) */
export type RenderLine = {
  /**
   * 该行渲染出来的 token 序列。
   *
   * ⚠⚠ **标签已经在 token 里了**(骨架逐字保留了范例原文的「标签：」)。
   *   所以渲染层**不许**再单独输出一次标签 —— 会出现「姓名：姓名：王越」。
   *   (早期版本 RenderLine 还带一个 label 字段, 就是这个坑的来源, 已删除。)
   */
  tokens: RenderToken[];
};

/**
 * 表格行在「整篇一张连续表」里的**角色**。
 *
 * ⚠⚠ **为什么要有角色(第 32 版新增)**:
 *   官方《王越要素式诉状》里, **整篇正文就是一张连续的带框表格**,
 *   章节标题(「当事人信息」「诉讼请求和依据」…)、章节引言、正文叙事段
 *   全都是这张表里的**通栏合并行**(横跨左右两栏, 居中/左对齐),
 *   所以它们**也在框里**。
 *   第 31 版把这些内容输出成表格**外面**的独立块 → 成稿里章节标题和正文
 *   周围没有框线, 用户投诉「诉讼请求部分没有框」。
 *   → 现在用 role 明确标出每一行是什么, 渲染层据此决定对齐方式与字号。
 */
export type RenderRowRole =
  /** 普通数据行: 左栏标题 + 右栏内容 */
  | 'data'
  /** 章节标题行: 通栏、居中、加粗 */
  | 'section'
  /** 章节引言行: 通栏、居中 */
  | 'hint'
  /** 正文叙事行: 通栏、左对齐、无首行缩进 */
  | 'prose'
  /** 说明段行: 通栏、左对齐(首行不缩进, 其余缩进) */
  | 'notice';

/**
 * 渲染用的一行(表格里的一行)。
 *
 * ⚠ 版式来自王越要素式诉状:
 *   · 当事人信息 → 左列「原告（自然人）」, 右列若干行「姓名：王越」
 *   · 诉讼请求和依据 → 左列「1. 给付价款（元）」, 右列该项的填写内容
 */
export type RenderRow = {
  /** 左列(项目名) */
  left: string;
  /**
   * 左列的 token 序列(含勾选框)。
   *
   * ⚠ 行政类范例的诉讼请求项标题带「□」(如「1. □确认不履行法定职责行为违法」),
   *   那个框要画出来。`leftTokens` 存在时**以它为准**, `left` 只是纯文本回退。
   */
  leftTokens?: RenderToken[];
  /** 右列(填写内容, 可能多行) */
  lines: RenderLine[];
  /** true = 整行合并(不左右分栏) */
  fullWidth?: boolean;
  /**
   * 行角色(默认 'data')。
   * ⚠ 'section' / 'hint' / 'prose' / 'notice' 这四种**必须**是通栏行 ——
   *   它们对应官方范例里表格内部的合并行。
   */
  role?: RenderRowRole;
  /**
   * 左列字号(pt)。
   * ⚠ 官方实测: 当事人信息区左列 10.5pt, 诉讼请求等章节左列 9pt
   *   (标题更长, 用 9pt 才排得进 123pt 宽的左栏)。
   */
  leftFontSize?: number;
};

/** 渲染块(整份文书的有序结构) */
export type RenderBlock =
  /** 文书标题(居中加粗) */
  | { kind: 'title'; text: string }
  /** 案由副标题(居中) */
  | { kind: 'subtitle'; text: string }
  /** 说明段(灰色小字) */
  | { kind: 'notice'; lines: string[] }
  /** 章节标题(加粗) */
  | { kind: 'heading'; text: string }
  /** 普通段落(首行缩进) */
  | { kind: 'para'; text: string }
  /** 一个表格 */
  | { kind: 'table'; rows: RenderRow[] }
  /** 落款 */
  | { kind: 'sign'; lines: string[] };

// ------------------------------------------------------------
// 5. 回填后的文档(渲染器只认这个)
// ------------------------------------------------------------

/** 回填后的完整文档 */
export type FilledStandardDoc = {
  slug: string;
  /** 有序渲染块 */
  blocks: RenderBlock[];
  /** 被丢弃的 AI 内容(有依据问题), 给界面提示用 */
  dropped: { groupKey: string; reason: string }[];
};

// ------------------------------------------------------------
// 6. 已知词表
// ------------------------------------------------------------

/**
 * 章节标题 → 归类键。
 *
 * ⚠ 顺序有讲究: 「诉讼请求和依据」必须排在「诉讼请求」前面 ——
 *   否则「诉讼请求和依据」会先被「诉讼请求」的前缀匹配吃掉。
 *
 * ⚠⚠ 「管辖/保全/鉴定」这一节, 63 套范例里有 **5 种写法**:
 *   「约定管辖和诉前保全」(civil-0 等 40+ 套)
 *   「约定管辖、诉前保全及鉴定申请」(civil-5)
 *   「诉前保全及鉴定申请」(civil-8)
 *   「诉前保全」(civil-4 / civil-11 / ip-4 / ip-8)
 *   以及只写「约定管辖」的变体。
 *   漏登记任何一种, 那一节就会**被当成上一章节的最后一个组** ——
 *   版式直接错位(管辖内容会挤在「标的总额」那一格里, 见 probe-diagnose 缺陷①)。
 *   → 这里逐个登记, 一个都不能少。
 */
export const SECTION_KEYS: { title: string; key: string }[] = [
  { title: '当事人信息', key: 'parties' },
  { title: '诉讼请求和依据', key: 'claims' },
  { title: '约定管辖和诉前保全', key: 'jurisdiction' },
  { title: '约定管辖、诉前保全及鉴定申请', key: 'jurisdiction' },
  { title: '约定管辖、诉前保全及鉴定', key: 'jurisdiction' },
  { title: '约定管辖与诉前保全', key: 'jurisdiction' },
  { title: '鉴定和诉前保全', key: 'jurisdiction' },
  { title: '鉴定及诉前保全', key: 'jurisdiction' },
  { title: '诉前保全及鉴定申请', key: 'jurisdiction' },
  { title: '诉前保全与保全申请', key: 'jurisdiction' },
  { title: '诉前保全', key: 'jurisdiction' },
  { title: '约定管辖', key: 'jurisdiction' },
  { title: '对纠纷解决方式的意愿', key: 'mediation' },
  { title: '原告证据清单', key: 'evidence' },
  { title: '原告证据目录', key: 'evidence' },
  { title: '证据清单', key: 'evidence' },
  { title: '事实与理由', key: 'facts' },
  { title: '事实和理由', key: 'facts' },
  { title: '诉讼请求', key: 'claims' },
];

/**
 * 已知字段标签 → 稳定键(别名表: 范例里同一个意思有多种写法)。
 *
 * ⚠ control 决定回填方式: 'date' 要格式化成「1990 年 06 月 27 日」,
 *   'choice' 的值要能匹配到某个选项文字。
 */
export const FIELD_KEYS: { label: string; key: string; control: FieldControl }[] = [
  { label: '姓名', key: 'name', control: 'text' },
  { label: '名称', key: 'name', control: 'text' },
  { label: '性别', key: 'gender', control: 'choice' },
  { label: '出生日期', key: 'birth', control: 'date' },
  { label: '民族', key: 'nation', control: 'text' },
  { label: '工作单位', key: 'work_unit', control: 'text' },
  { label: '职务', key: 'position', control: 'text' },
  { label: '联系电话', key: 'phone', control: 'text' },
  { label: '住所地（户籍所在地）', key: 'address', control: 'text' },
  { label: '住所地（主要办事机构所在地）', key: 'address', control: 'text' },
  { label: '住所地', key: 'address', control: 'text' },
  { label: '经常居住地', key: 'residence', control: 'text' },
  { label: '证件类型', key: 'id_type', control: 'text' },
  { label: '证件号码', key: 'id_number', control: 'text' },
  { label: '法定代表人 / 负责人', key: 'legal_rep', control: 'text' },
  { label: '法定代表人', key: 'legal_rep', control: 'text' },
  { label: '负责人', key: 'legal_rep', control: 'text' },
  { label: '统一社会信用代码', key: 'credit_code', control: 'text' },
  { label: '单位', key: 'work_unit', control: 'text' },
  { label: '注册地 / 登记地', key: 'register_addr', control: 'text' },
  { label: '姓名 / 名称', key: 'name', control: 'text' },
  { label: '出生地', key: 'birthplace', control: 'text' },
  { label: '文化程度', key: 'education', control: 'text' },
  { label: '职业', key: 'occupation', control: 'text' },
  { label: '户籍地', key: 'household', control: 'text' },
  { label: '住址', key: 'address', control: 'text' },
  { label: '所有制性质', key: 'ownership', control: 'choice' },
  { label: '注册地址', key: 'register_addr', control: 'text' },
  { label: '类型', key: 'org_type', control: 'choice' },
  { label: '代理权限', key: 'agent_power', control: 'choice' },
  { label: '执行案号', key: 'exec_case_no', control: 'text' },
  { label: '身份', key: 'identity', control: 'choice' },
];

/**
 * 空格填空位的最小长度。
 *
 * ⚠ 为什么是 6: 范例里真正的填空位是 6~44 个空格,
 *   而 1~5 个空格的**全是排版间距**, 尤其多的是「□ 选项」之间的间隔:
 *   「性别：男□    女□」(4 个) 一共出现 2233 次。
 *   用 2 的话, 每个勾选项之间都会凭空多出一个可填写的空档 ——
 *   成稿里就变成「男□〔空〕女□」, 而且 AI 会被要求去填它。
 *   实测(63 套范例全量): 空格串长度分布 = 1:6780 / 2~3:572(排版拉伸)
 *   / 4:2233(勾选项间隔) / 5:114 / ≥6:2414(真填空位)。
 */
export const MIN_BLANK_RUN = 6;

/**
 * 复合填空位的单位字 —— 原文里「      年        月        日」这样
 * 被单位字隔开的多格, 其实是一个日期。
 */
export const COMPOUND_UNITS = ['年', '月', '日'];

// ------------------------------------------------------------
// 7. 小工具
// ------------------------------------------------------------

/** 把日期 YYYY-MM-DD 渲染成范例的写法: 1990 年 06 月 27 日 */
export function formatDateCn(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d ?? '').trim());
  if (!m) return '';
  return `${m[1]} 年 ${m[2]} 月 ${m[3]} 日`;
}

/**
 * 判断一个值是不是「空」。
 * ⚠ 范例里的空白填写位是**一串空格**, 不是空串 —— 所以要按 trim 判。
 */
export function isBlank(v: unknown): boolean {
  return String(v ?? '').trim() === '';
}
