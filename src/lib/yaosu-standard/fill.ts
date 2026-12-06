// =====================================================
// 要素式诉状 · 回填层 (2026-12-05, 第二十九版)
// =====================================================
//
// 这个文件干什么:
//   把用户填的 28 要素(+ AI 抽取的内容)回填到骨架里, 产出渲染块。
//
// ⚠ 三条硬纪律:
//   ① **不许编造**: 用户没给的内容一律留空(骨架里本来就是空填写位)。
//   ② **接地校验**: 内容里的数字/金额/日期必须在用户原文里出现过,
//      否则整条丢弃(见 grounding.ts)。
//   ③ **宁可少填**: 抽不到的项留成空白填写线 —— 标准范例本来就是这样。
//
// ⚠ 回填是「**按栏位标签匹配**」而不是「按位置」:
//   因为 63 套范例的当事人栏顺序不完全一样(有的自然人在前, 有的法人在前),
//   而且同一个人可能出现在多个块里(原告（自然人）/原告（法人）)。
//   → 用「角色 + 字段标签」两级匹配, 匹配不上的就留空。
//
// ⚠ 本文件刻意**不 import prisma / next** —— 纯函数, 守卫可以编译后 require 真跑。
// =====================================================

import {
  FIELD_KEYS,
  formatDateCn,
  isBlank,
  type LineToken,
  type RenderBlock,
  type RenderLine,
  type RenderRow,
  type RenderToken,
  type StandardField,
  type StandardLine,
  type StandardSkeleton,
} from './types';
import { FONT_LEFT_CLAIM, FONT_LEFT_PARTY } from './pdf-layout';

/**
 * 28 要素里与「当事人栏」有关的字段 → 骨架栏位标签。
 *
 * ⚠ 键是**角色前缀 + 骨架标签**, 值是 28 要素的 key。
 *   例: '原告.姓名' → 'plaintiff_name'
 */
export const PARTY_FIELD_MAP: Record<string, string> = {
  // ---- 原告 ----
  '原告.姓名': 'plaintiff_name',
  '原告.名称': 'plaintiff_name',
  '原告.姓名 / 名称': 'plaintiff_name',
  '原告.性别': 'plaintiff_gender',
  '原告.出生日期': 'plaintiff_birth',
  '原告.民族': 'plaintiff_nation',
  '原告.证件类型': 'plaintiff_id_type',
  '原告.证件号码': 'plaintiff_id',
  '原告.工作单位': 'plaintiff_occupation',
  '原告.职务': 'plaintiff_occupation',
  '原告.联系电话': 'plaintiff_phone',
  '原告.住所地': 'plaintiff_address',
  '原告.住所地（户籍所在地）': 'plaintiff_address',
  '原告.住所地（主要办事机构所在地）': 'plaintiff_address',
  '原告.经常居住地': 'plaintiff_residence',
  '原告.法定代表人': 'plaintiff_legal_rep',
  '原告.法定代表人 / 负责人': 'plaintiff_legal_rep',
  '原告.负责人': 'plaintiff_legal_rep',
  '原告.统一社会信用代码': 'plaintiff_id',
  // ---- 被告 ----
  '被告.姓名': 'defendant_name',
  '被告.名称': 'defendant_name',
  '被告.姓名 / 名称': 'defendant_name',
  '被告.性别': 'defendant_gender',
  '被告.出生日期': 'defendant_birth',
  '被告.民族': 'defendant_nation',
  '被告.证件类型': 'defendant_id_type',
  '被告.证件号码': 'defendant_id',
  '被告.工作单位': 'defendant_occupation',
  '被告.职务': 'defendant_occupation',
  '被告.联系电话': 'defendant_phone',
  '被告.住所地': 'defendant_address',
  '被告.住所地（户籍所在地）': 'defendant_address',
  '被告.住所地（主要办事机构所在地）': 'defendant_address',
  '被告.经常居住地': 'defendant_residence',
  '被告.法定代表人': 'defendant_legal_rep',
  '被告.法定代表人 / 负责人': 'defendant_legal_rep',
  '被告.负责人': 'defendant_legal_rep',
  '被告.统一社会信用代码': 'defendant_id',
};

/**
 * 28 要素里与「诉讼请求/事实理由」有关的字段。
 *
 * ⚠ 这些内容不进当事人栏, 而是进对应章节的**自由填写格**。
 */
export const SECTION_CONTENT_MAP: Record<string, string> = {
  claims: 'claim_summary',
  facts: 'facts_reasons',
  evidence: 'evidence_list',
};

/**
 * 「标的总额」这类**合计栏** ← 请求金额。
 *
 * ⚠⚠ 为什么必须有这张表:
 *   28 要素里有「请求金额合计(元)」, 但范例外壳里**没有一个叫「请求金额」的栏位** ——
 *   官方填写实例(《王越要素式诉状》)把金额写在「10. 标的总额」那一行。
 *   没有这张表, 用户填的金额就只出现在「诉讼请求要点」那一段话里,
 *   而**成稿的表格里金额栏是空的** —— 用户交了份没填金额的诉状。
 *
 * ⚠ 判据: 章节 = claims 且组标题含「标的总额」/「标的金额」/「诉讼标的额」。
 *   ⚠ 只认这些**含「标的」二字**的标题 —— 不能拿「给付价款」这种分项去填总额,
 *     那是另一个数(分项之和才等于总额)。
 */
const TOTAL_AMOUNT_GROUP_TITLES = ['标的总额', '标的金额', '诉讼标的额', '诉讼标的总额'];

/**
 * 是不是「标的总额」这类合计栏。
 */
export function isTotalAmountGroup(groupTitle: string): boolean {
  const t = String(groupTitle ?? '').replace(/\s+/g, '');
  return TOTAL_AMOUNT_GROUP_TITLES.some((k) => t.includes(k));
}

/**
 * 回填的输入。
 */
export type FillInput = {
  /** 骨架 */
  skeleton: StandardSkeleton;
  /** 28 要素表单值 */
  formData: Record<string, string>;
  /**
   * AI 逐项填充的结果: 栏位 id → 内容。
   * ⚠ 这里的值必须**已经过接地校验**(见 grounding.ts)。
   */
  aiValues?: Record<string, string>;
  /** AI 勾选结果: 栏位 id → 选中的选项文字 */
  aiChoices?: Record<string, string[]>;
};

/**
 * 骨架栏位 → 稳定 id(回填时用它定位)。
 *
 * ⚠⚠ **必须带作用域前缀**, 否则会串位:
 *   早期版本是 `f${行号}.${栏位号}`, 而行号在「每个当事人块」和「每个章节」里
 *   **各自从 0 开始** —— 于是当事人栏的第 1 行第 0 格和诉讼请求章节的第 1 行第 0 格
 *   id 完全一样。AI 填的值就会掉进当事人栏(比如把「2000 元」填进「姓名」)。
 *   → 作用域: 当事人块用 `p块号`, 章节用 `s章节号`。
 *
 * @param scope     作用域前缀('p0' / 's2')
 * @param lineIndex 块内行号
 * @param fieldIndex 行内栏位号
 */
export function fieldIdOf(scope: string, lineIndex: number, fieldIndex: number): string {
  return `${scope}.${lineIndex}.${fieldIndex}`;
}

/**
 * 判断一个栏位是不是「有值的空填写格」(即需要被填的格)。
 */
function isEmptySlot(field: StandardField): boolean {
  if (field.tokens.length === 0) return true;
  if (field.tokens.length !== 1) return false;
  return field.tokens[0].kind === 'blank';
}

/**
 * 把一个栏位的 token 序列渲染成渲染 token。
 *
 * @param tokens   骨架 token
 * @param value    回填值(空串 = 不填)
 * @param checked  勾选的选项文字集合
 * @param isChoice 该栏位是不是「勾选型」(性别/类型/所有制性质…)
 *
 * ⚠⚠ 三条排版纪律(都是踩过坑换来的):
 *
 *   ① **勾选框要排在选项文字前面**, 而且**不能把选项文字再打一遍**。
 *      范例原文是「性别：男□    女□」(文字在前), 而官方填写实例是
 *      「☑ 男  □ 女」(框在前)。所以这里把框**提到**选项文字前面,
 *      同时把选项文字从 literal 里摘出来放到框后面 ——
 *      否则会渲染成「性别：男□ 男  女□ 女」(选项文字出现两次)。
 *
 *   ② **勾选型栏位的值不进正文**: 「性别：男」里的「男」是要**勾**哪个框,
 *      不是要写成文字。真写成文字就变成「性别：☑ 男 男」。
 *      → 值只用来决定勾哪个框。
 *
 *   ③ **没有填空位的栏位, 值要补在标签后面**:
 *      范例里「姓名：」后面是**空的**(表格单元格的空白被 mammoth 丢了),
 *      没有 blank token 可替换 → 不补的话成稿里「姓名：」永远是空的,
 *      用户交了份没填姓名的诉状。
 *
 *   ④ **复合填空位(日期)没值时, 单位字要留着**:
 *      「出生日期：    年   月   日」没填 → 必须还是显示「年 月 日」,
 *      不能整段吞掉(吞掉就成了「出生日期：」, 少了三个单位字)。
 */
export function renderFieldTokens(
  tokens: LineToken[],
  value: string,
  checked: Set<string>,
  isChoice = false,
): RenderToken[] {
  const out: RenderToken[] = [];
  // ⚠ 复合填空位(日期)的处理:
  //   同 group 的 blank 与中间的单位字要**整体替换**成一段文字,
  //   否则会输出「1990 年 月 日」这种漏字的日期。
  const groups = new Map<string, LineToken[]>();
  for (const t of tokens) {
    if (!t.group) continue;
    const arr = groups.get(t.group) ?? [];
    arr.push(t);
    groups.set(t.group, arr);
  }
  const handledGroups = new Set<string>();
  let usedSlot = false;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'literal') {
      // 属于复合组的单位字 → 已经在组处理里输出, 这里跳过
      if (t.group && handledGroups.has(t.group)) continue;
      out.push({ kind: 'text', text: t.text });
      continue;
    }
    if (t.kind === 'box') {
      // ---- ① 框提到选项文字前面 ----
      const opt = t.option || '';
      if (opt) {
        const last = out[out.length - 1];
        if (last && last.kind === 'text' && last.text.endsWith(opt)) {
          const rest = last.text.slice(0, last.text.length - opt.length);
          out[out.length - 1] = { kind: 'text', text: rest };
          out.push({ kind: 'box', option: opt, checked: checked.has(opt) });
          out.push({ kind: 'text', text: opt });
          continue;
        }
      }
      out.push({ kind: 'box', option: opt, checked: checked.has(opt) });
      continue;
    }
    // blank
    if (t.group) {
      if (handledGroups.has(t.group)) continue;
      handledGroups.add(t.group);
      const members = groups.get(t.group) ?? [];
      const blanks = members.filter((m) => m.kind === 'blank');
      const isFirst = blanks[0] === t;
      if (isFirst) {
        if (!isBlank(value)) {
          usedSlot = true;
          out.push({ kind: 'value', text: value });
        } else {
          // ⚠ ④ 没值 → 单位字留着(「年 月 日」), 不能整段吞掉
          for (const m of members) {
            if (m.kind === 'literal') out.push({ kind: 'text', text: m.text });
          }
        }
        // ⚠ 值里的单位字由 value 自己带(「1990 年 06 月 27 日」),
        //   所以组内的单位字全部跳过。
      }
      continue;
    }
    usedSlot = true;
    if (!isBlank(value)) {
      out.push({ kind: 'value', text: value });
    }
  }

  // ---- ③ 没有填空位的栏位 → 值补在标签后面 ----
  if (!usedSlot && !isChoice && !isBlank(value)) {
    out.push({ kind: 'value', text: value });
  }

  return out;
}

/**
 * 回填并产出渲染块。
 *
 * @returns 渲染块 + 被丢弃的 AI 内容
 */
export function fillStandardDoc(input: FillInput): {
  blocks: RenderBlock[];
  dropped: { groupKey: string; reason: string }[];
} {
  const { skeleton, formData, aiValues = {}, aiChoices = {} } = input;
  const dropped: { groupKey: string; reason: string }[] = [];

  const blocks: RenderBlock[] = [];

  // ---- 标题 / 副标题 ----
  blocks.push({ kind: 'title', text: skeleton.docType });
  if (skeleton.caseTitle) blocks.push({ kind: 'subtitle', text: skeleton.caseTitle });

  // ⚠⚠⚠ **整篇正文 = 一张连续的带框表格**(第三十二版)
  //
  //   官方《王越要素式诉状》的整篇正文**就是一张表**:
  //   章节标题(当事人信息 / 诉讼请求和依据 / …)、章节引言、正文叙事段
  //   全都是这张表里的**通栏合并行** —— 所以它们**也在框里**。
  //   第 31 版把它们输出成表格**外面**的独立块 → 成稿里「诉讼请求」那块没有框,
  //   用户投诉「网站生成的内容没有框, 立即整改」。
  //   → 这里统一收进**一张**表, 用 role 标明每一行是什么,
  //     渲染层据此决定「通栏 / 居中 / 加粗 / 字号」。
  const tableRows: RenderRow[] = [];

  // ---- 说明段(表内通栏行) ----
  // ⚠ 官方范例里「说明：」那一段**也在框里**(第 1 页最上面那个框)。
  if (skeleton.notice.length > 0) {
    tableRows.push({
      left: '',
      fullWidth: true,
      role: 'notice',
      lines: skeleton.notice.map((t) => ({ tokens: [{ kind: 'text' as const, text: t }] })),
    });
  }

  // ---- 当事人信息 ----
  // ⚠⚠ **每个栏位单独成一行**(而不是每行一个 RenderLine)。
  //   范例里「工作单位：      职务：      联系电话：」是**三个栏位挤在一行**,
  //   而王越要素式诉状里它们是**三行**(「工作单位：」「职务：」「联系电话：」)。
  //   → 必须按栏位拆, 否则「职务」「联系电话」的标签会丢。
  const partyRows: RenderRow[] = [];
  // ⚠⚠ **同一个角色在范例里常有多个块**(原告（自然人）/原告（法人、非法人组织）),
  //   而表单里只有**一份**原告资料。
  //   不做类型匹配的话, 自然人的姓名/身份证号会被填进「原告（法人、非法人组织）」
  //   那一份里 —— 成稿上原告既是个人又是公司, 明显是错的。
  //   → 按 plaintiff_type / defendant_type 只填**匹配的那一个块**。
  const filledRoles = new Set<string>();
  for (let partyIndex = 0; partyIndex < skeleton.parties.length; partyIndex++) {
    const party = skeleton.parties[partyIndex];
    const fillThis = shouldFillParty(party, formData, filledRoles);
    const lines: RenderLine[] = [];
    let lineIndex = 0;
    for (const line of party.lines) {
      for (let fi = 0; fi < line.fields.length; fi++) {
        const field = line.fields[fi];
        const fid = fieldIdOf(`p${partyIndex}`, lineIndex, fi);
        const value = fillThis
          ? resolvePartyValue(party.role, field.label, formData, aiValues[fid])
          : '';
        const isChoice = field.control === 'choice';
        const checked = new Set(aiChoices[fid] ?? []);
        // ⚠⚠ **勾选型栏位: 值是「选哪个选项」, 不是要写进正文的文字**。
        //   「性别：男□ 女□」的表单值是「男」→ 勾「男」那个框,
        //   **不是**在后面再写一个「男」(那会变成「性别：☑ 男 男」)。
        if (isChoice && !isBlank(value)) {
          for (const t of field.tokens) {
            if (t.kind === 'box' && t.option === value) checked.add(t.option);
          }
        }
        const rendered = renderFieldTokens(field.tokens, value, checked, isChoice);
        if (!rendered.length && !field.label) continue;
        // ⚠⚠ **不要再单独输出「标签：」** —— 标签已经在 tokens 里了
        //   (骨架逐字保留范例原文的「姓名：」)。两边都输出就是「姓名：姓名：王越」。
        lines.push({ tokens: rendered });
      }
      lineIndex++;
    }
    if (lines.length === 0) continue;
    if (fillThis) filledRoles.add(party.role);
    partyRows.push({
      left: party.role + party.subType,
      lines,
      role: 'data',
      // ⚠ 官方实测: 当事人信息区左列字号 10.5pt(与右栏正文同号)
      leftFontSize: FONT_LEFT_PARTY,
    });
  }
  if (partyRows.length) {
    // ⚠ 标题用骨架里原文的标题(「当事人信息」), 没有就退回同名默认。
    //   官方范例里它是**表内的通栏合并行**(横跨左右两栏、居中)。
    const partiesSection = skeleton.sections.find((s) => s.key === 'parties');
    tableRows.push({
      left: '',
      fullWidth: true,
      role: 'section',
      lines: [
        { tokens: [{ kind: 'text' as const, text: partiesSection?.title || '当事人信息' }] },
      ],
    });
    tableRows.push(...partyRows);
  }

  // ---- 其余章节 ----
  // ⚠ 用 forEach + 章节序号: 章节号是栏位 id 的作用域前缀,
  //   必须与 ai-fill.ts 那边**完全一致**(那边不跳过任何章节)。
  skeleton.sections.forEach((section, sectionIndex) => {
    // ⚠ 「当事人信息」章节已由上面的当事人表输出 —— 再输出一次就重复了。
    if (section.key === 'parties') return;
    // ⚠ 空的章节(既没标题也没内容)不渲染 —— 否则会多出一个空标题。
    if (!section.title && section.groups.length === 0 && section.intro.length === 0) return;
    // ⚠⚠ **章节标题 = 表内通栏合并行**(官方范例就是这么排的: 章节标题
    //   横跨左右两栏、居中、加粗, 而且**在框里**)。
    // ⚠⚠ **章节引言跟章节标题在同一个通栏行里**(官方表格里它们之间没有横线 ——
    //   实测官方第 2 页: 标题行 582.5..488.2, 里面依次是
    //   「诉讼请求和依据」(561.0) + 引言两行(529.8 / 498.6))。
    //   分成两行 → 中间多出一条横线, 与官方不一致。
    tableRows.push({
      left: '',
      fullWidth: true,
      role: 'section',
      lines: [
        { tokens: [{ kind: 'text' as const, text: section.title }] },
        ...section.intro.map((t) => ({ tokens: [{ kind: 'text' as const, text: t }] })),
      ],
    });
    // ⚠⚠ **章节正文**: 诉讼请求要点 / 事实与理由 / 证据清单 —— 用客户自己写的文字。
    //   这正是官方填写实例的版式(王越那份):
    //   「诉讼请求和依据」章节 = 引言 + 一整段诉求 + 要素式表格;
    //   「事实和理由」章节     = 引言 + 一整段事实 + 25 项表格。
    //   ⚠ 官方那段正文是**通栏、左对齐、不首行缩进**(实测 x=90.0 起排)。
    const contentKey = SECTION_CONTENT_MAP[section.key];
    if (contentKey) {
      const content = String(formData[contentKey] ?? '').trim();
      if (content) {
        tableRows.push({
          left: '',
          fullWidth: true,
          role: 'prose',
          lines: [{ tokens: [{ kind: 'text' as const, text: content }] }],
        });
      }
    }
    const rows: RenderRow[] = [];
    let lineIndex = 0;
    for (const group of section.groups) {
      const lines: RenderLine[] = [];
      for (let fi = 0; fi < group.lines.length; fi++) {
        const line = group.lines[fi];
        const tokens: RenderToken[] = [];
        for (let fj = 0; fj < line.fields.length; fj++) {
          const field = line.fields[fj];
          const fid = fieldIdOf(`s${sectionIndex}`, lineIndex, fj);
          const value = aiValues[fid] ?? '';
          const isChoice = field.control === 'choice';
          const checked = new Set(aiChoices[fid] ?? []);
          // ⚠ 勾选型栏位: 值决定勾哪个框, 不写进正文(同当事人栏)。
          if (isChoice && !isBlank(value)) {
            for (const t of field.tokens) {
              if (t.kind === 'box' && t.option === value) checked.add(t.option);
            }
          }
          const rendered = renderFieldTokens(field.tokens, value, checked, isChoice);
          // ⚠⚠ 同上: 标签在 tokens 里, 这里**不再**补「标签：」。
          tokens.push(...rendered);
        }
        if (tokens.length) lines.push({ tokens });
        lineIndex++;
      }
      // ⚠ 左列 = 编号 + 标题; 标题里可能带勾选框(如「1. □确认…行为违法」),
      //   所以左列要给渲染器一份 token, 不能只给字符串。
      const left = group.no ? `${group.no}. ${group.title}` : group.title;
      const leftTokens: RenderToken[] = [];
      if (group.no) leftTokens.push({ kind: 'text', text: `${group.no}. ` });
      for (const t of group.titleTokens) {
        if (t.kind === 'box') {
          leftTokens.push({ kind: 'box', option: t.option, checked: false });
        } else if (t.kind === 'literal') {
          leftTokens.push({ kind: 'text', text: t.text });
        }
        // blank: 标题里不该有填空位, 真有也不渲染(渲染成空等于什么都不写)
      }
      // ⚠⚠⚠ **同标题不重复输出**:
      //   「结构标题开新章节」时, 章节标题与首组标题是**同一行文字**
      //   (例「是否已经诉前保全」)。两个都渲染 → 成稿里这行字出现**两遍**,
      //   中间还夹着重复的正文 —— 用户交材料时被法院看出来的低级错误。
      //   → 首组标题与章节标题相同时, 左列不再重复输出这行字。
      //   ⚠ 判据是**归一化后相等**, 不能用「包含」——
      //   「诉讼请求」是「诉讼请求和依据」的子串, 用包含会误伤正常章节。
      const dupTitle =
        !group.no &&
        !!section.title &&
        group.title.replace(/\s+/g, '') === section.title.replace(/\s+/g, '');
      const effLeftTokens = dupTitle ? [] : leftTokens;
      const effLeft = dupTitle ? '' : left;
      // ⚠⚠ **合计栏(标的总额)的金额落点**:
      //   官方填写实例把请求金额写在「10. 标的总额」那一行。
      //   范例外壳里那一行往往只有一个空格填空位(有的连空格都没有, 只剩空行),
      //   所以这里直接把 formData.claim_amount 落到该组的**右列**。
      //   ⚠ 只填这一格, 不动其它行 —— 金额必须等于客户自己填的那个数,
      //     绝不由代码推算(推算 = 编造 = 事故)。
      if (section.key === 'claims' && isTotalAmountGroup(group.title)) {
        const amount = String(formData['claim_amount'] ?? '').trim();
        if (amount) {
          lines.push({ tokens: [{ kind: 'value', text: amount }] });
        }
      }
      rows.push({
        left: effLeft,
        leftTokens: effLeftTokens.length ? effLeftTokens : undefined,
        lines: lines.length ? lines : [{ tokens: [] }],
        role: 'data',
        // ⚠ 官方实测: 诉讼请求等章节的左栏标题是 9pt(标题长, 9pt 才排得进左栏)
        leftFontSize: FONT_LEFT_CLAIM,
      });
    }
    if (rows.length) tableRows.push(...rows);
  });

  // ⚠⚠ **整篇正文只输出这一张表**
  if (tableRows.length) blocks.push({ kind: 'table', rows: tableRows });

  // ---- 落款 ----
  // ⚠ 用**骨架里的原文行**当落款, 不要自己拼「具状人（签字、盖章）：」
  //   —— 范例的落款措辞不统一(有的写「具状人（签字）：」, 有的写「具状人（签字、盖章）：」),
  //   自己拼就等于改动了范例原文(而且核对时会被判成丢内容)。
  const signDate = formData['sign_date'];
  const signLines: string[] = [];
  for (const raw of skeleton.signLines.length ? skeleton.signLines : ['具状人（签字、盖章）：']) {
    if (!isBlank(signDate) && /^日期[:：]/.test(raw.trim())) {
      signLines.push(`日期：${formatDateCn(signDate)}`);
    } else {
      signLines.push(raw);
    }
  }
  blocks.push({ kind: 'sign', lines: signLines });

  return { blocks, dropped };
}

/**
 * 判断这个当事人块是不是「该填的那一个」。
 *
 * ⚠ 范例里同一个角色有多个块(原告（自然人）/ 原告（法人、非法人组织）),
 *   而表单只有**一份**该角色的资料 —— 不匹配就会把个人资料填进法人块。
 *
 * 判据:
 *   ① 原告/被告: 按 plaintiff_type / defendant_type 匹配块的类型;
 *      类型没说 → 只填该角色的**第一个**块(不能两个都填)。
 *   ② 第三人: 表单说没有第三人 → 不填。
 *   ③ 其他角色(委托诉讼代理人等): 填。
 */
function shouldFillParty(
  party: { role: string; subType: string },
  formData: Record<string, string>,
  filledRoles: Set<string>,
): boolean {
  const role = party.role;
  const sub = party.subType || '';
  if (role === '原告' || role === '被告') {
    const want = String(formData[role === '原告' ? 'plaintiff_type' : 'defendant_type'] ?? '').trim();
    if (want === '自然人') return sub.includes('自然人');
    if (want === '法人' || want === '法人/非法人组织') return sub.includes('法人');
    // 类型没说 → 只填第一个块
    return !filledRoles.has(role);
  }
  if (role === '第三人') {
    const has = String(formData['has_third_party'] ?? '').trim();
    if (has === '否' || has === 'false' || has === '0' || has === 'no') return false;
    return !filledRoles.has(role);
  }
  return true;
}

/**
 * 把渲染 token 序列还原成纯文字(预览用)。
 *
 * ⚠ 勾选框用「☑/□」表示(和 docx 成稿一致), 选项文字是**另一个** token,
 *   所以这里不用再拼一次。
 */
export function renderTokensToText(tokens: RenderToken[]): string {
  return tokens
    .map((t) => {
      if (t.kind === 'box') return t.checked ? '☑' : '□';
      return t.text;
    })
    .join('');
}

/**
 * 把渲染块还原成一段纯文字(「我的文书」页面的预览用)。
 *
 * ⚠ 表格行渲染成「左列    右列」, 与 docx/PDF 的视觉顺序一致,
 *   方便客户在页面上核对内容。
 */
export function blocksToText(blocks: RenderBlock[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.kind) {
      case 'title':
      case 'subtitle':
      case 'heading':
        out.push(b.text);
        break;
      case 'notice':
        out.push(...b.lines);
        break;
      case 'para':
        out.push(b.text);
        break;
      case 'sign':
        out.push(...b.lines);
        break;
      case 'table':
        for (const row of b.rows) {
          const left = row.leftTokens && row.leftTokens.length
            ? renderTokensToText(row.leftTokens)
            : row.left;
          const right = row.lines
            .map((l) => renderTokensToText(l.tokens).trim())
            .filter(Boolean)
            .join(' ');
          out.push(left ? `${left}　${right}`.trimEnd() : right);
        }
        break;
      default:
        break;
    }
  }
  return out.join('\n');
}

/**
 * 取当事人栏位的值。
 *
 * ⚠ 优先级: 28 要素 > AI 抽取值。
 * ⚠ 取不到就返回空串 —— 那一格就是空的填写线。
 */
function resolvePartyValue(
  role: string,
  label: string,
  formData: Record<string, string>,
  aiValue: string | undefined,
): string {
  const key = PARTY_FIELD_MAP[`${role}.${label}`];
  if (key) {
    const v = formData[key];
    if (!isBlank(v)) return normalizeValue(label, v);
  }
  if (aiValue && !isBlank(aiValue)) return aiValue;
  return '';
}

/**
 * 按栏位标签规范化取值。
 *
 * ⚠ 日期栏位要格式化成范例的写法(「1990 年 06 月 27 日」)。
 */
function normalizeValue(label: string, raw: string): string {
  const v = String(raw).trim();
  const field = FIELD_KEYS.find((f) => f.label === label);
  if (field && field.control === 'date') {
    const formatted = formatDateCn(v);
    return formatted || v;
  }
  return v;
}
