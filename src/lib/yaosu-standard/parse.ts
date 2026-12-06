// =====================================================
// 要素式诉状 · 标准范例骨架解析器 (2026-12-05, 第二十九版)
// =====================================================
//
// 输入: 最高法标准范例的**原文**(mammoth 提取的纯文本)
// 输出: 结构化骨架 (见 types.ts 的 StandardSkeleton)
//
// ⚠ 输入是 **mammoth.extractRawText** 的产物 —— 表格结构已经没了,
//   只剩下一行行的文字。所以本解析器处理的是「行」, 不是「单元格」。
//   这也正是为什么渲染时要**重新**按标准范例的版式造表格。
//
// ⚠⚠ 63 套范例有三种形态, 解析器必须都认:
//   ① 诉讼请求类(54 套): 当事人信息 → 诉讼请求和依据(编号项) → 事实与理由(编号项) → …
//   ② 执行类(8 套): 无编号项, 是「担保信息 / 担保方式 / 被担保的债权数额 / 承诺」式小节,
//      而且**没有**「当事人信息」这个标题, 第一个标题是「案件信息」之类。
//   ③ 知识产权类: 证据目录很长(几十行), 且有「上诉人（原审原告/被告）：×××」这种**行内**角色。
//   → 统一建模成「章节 → 组(标题 + 行)」, 三种形态都装得下。
//
// ⚠⚠ **逐字保留原文**是本文件的最高原则:
//   范例的每一行非空文字、每一个「□」、每一串填空空格, 都必须落到骨架里。
//   丢一个框 = 用户交材料时被退; 丢一行 = 成稿少一个栏目。
//
// ⚠⚠ **最难的一环: 表格压平后, 标签与值的边界是模糊的**。
//   原文里这些行都是「一个单元格里塞了好几个标签」:
//     「工作单位：      职务：      联系电话：」  → 3 个标签, 中间空格是单元格分隔
//     「出生日期：      年   月   日      民族：」 → 「出生日期」的值是「年 月 日」
//     「是□                内容：」              → 「是□」是上一个栏位的选项, 「内容」是新标签
//   本文件的解法(见 splitLineFragments):
//     ① 先按冒号切;
//     ② 每个「标签」用**已知字段字典**优先识别, 认不出就取「冒号前最后一段非空白文字」;
//     ③ 标签之前剩下的内容叫 **lead**, 它属于**上一个栏位**(续行)。
//
// ⚠ 本文件不 import prisma / next —— 纯函数, 守卫可以编译后 require 真跑。
// =====================================================

import {
  FIELD_KEYS,
  MIN_BLANK_RUN,
  SECTION_KEYS,
  type FieldControl,
  type LineToken,
  type StandardField,
  type StandardGroup,
  type StandardLine,
  type StandardPartyBlock,
  type StandardSection,
  type StandardSkeleton,
} from './types';

/** 已知当事人角色词(范例里出现过的) */
const PARTY_ROLES = new Set([
  '原告',
  '被告',
  '第三人',
  '自诉人',
  '被告人',
  '上诉人',
  '被上诉人',
  '申请人',
  '被申请人',
  '申请执行人',
  '被执行人',
  '诉讼代理人',
  '委托诉讼代理人',
  '法定代理人或代为告诉人',
  '法定代理人',
  '代为告诉人',
  '担保人',
  '被担保人',
  '保证人',
  '共同申请人',
  '共同被执行人',
]);

/**
 * 判断一行是不是已知章节标题。
 *
 * ⚠ 必须**精确匹配**, 不能前缀匹配 ——
 *   否则「诉讼请求和依据」会被「诉讼请求」抢走(反之亦然),
 *   而且正文里的「诉讼请求和依据」这种短语会把章节结构打乱。
 *   变体靠 SECTION_KEYS 里逐个列出。
 */
function matchSectionTitle(line: string): { key: string; title: string } | null {
  const norm = line.replace(/\s+/g, '');
  for (const s of SECTION_KEYS) {
    if (norm === s.title) return { key: s.key, title: s.title };
  }
  return null;
}

/** 从一段文字里把「xxx□」形式的选项挑出来(只取框前面的那段) */
export function extractBoxOptions(text: string): string[] {
  const out: string[] = [];
  const re = /([^\s：:（）()、,，；;]{1,16})□/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const opt = m[1].trim();
    if (opt) out.push(opt);
  }
  return out;
}

/** 把一段文字里的「xxx□」去掉, 剩下的当标签 */
export function stripBoxes(text: string): string {
  return text.replace(/[^\s：:（）()、,，；;]{1,16}□/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 已知标签 → 稳定键 */
function lookupField(label: string): { key: string; control: FieldControl } | null {
  const hit = FIELD_KEYS.find((f) => f.label === label);
  return hit ? { key: hit.key, control: hit.control } : null;
}

/** 已知标签按长度降序(长的先试, 否则「负责人」会抢走「法定代表人 / 负责人」) */
const KNOWN_LABELS_BY_LEN = [...FIELD_KEYS].map((f) => f.label).sort((a, b) => b.length - a.length);

// ------------------------------------------------------------
// 1. 标签切分
// ------------------------------------------------------------

/**
 * 一行里的一个「标签 + 值」片段。
 */
export type LineFragment = {
  /** 标签文字(没有标签则空串); **不含结尾的勾选框** */
  label: string;
  /**
   * 标签的**原文**(可能带勾选框, 如「外资情况□」)。
   *
   * ⚠ 必须单独留一份: 「外资情况□：」「上市公司□：」「其他□:」这类标签
   *   末尾带框 —— 那个框是真勾选位, 得变成 box token 才画得出来、数得对。
   *   只留去掉框的 `label` → 框变成一个普通字符, 框数对不上。
   */
  labelRaw: string;
  /** 标签之前的内容(属于上一个栏位的续行); 没有则空串 */
  lead: string;
  /** 值原文(可能是空串) */
  value: string;
  /** 标签是否命中已知字段字典 */
  known: boolean;
  /**
   * 标签后面的**冒号原字符**(「：」或「:」)。
   *
   * ⚠ 必须保留原字符 —— 范例里两种冒号都有(如「其他□:」用的是半角),
   *   一律写成全角就和原文对不上 → 整行被误判成「丢内容」。
   */
  colon: string;
};

/**
 * 把一行按「：」切成若干「标签 + 值」片段。
 *
 * ⚠⚠ 核心难点: **标签和值的边界在纯文本里是模糊的**。
 *   判据(按优先级):
 *     ① 尾部能识别成**已知字段标签**(且前面是空白或整段)→ 那就是标签;
 *     ② 否则取「冒号前最后一段非空白文字」当标签;
 *     ③ 标签之前剩下的 = lead(属于上一个栏位)。
 *
 * 例:
 *   「工作单位：      职务：      联系电话：」
 *     → [{label:'工作单位', value:'      '}, {label:'职务', value:'      '}, {label:'联系电话', value:''}]
 *   「出生日期：      年   月   日      民族：」
 *     → [{label:'出生日期', value:'      年   月   日      '}, {label:'民族', value:''}]
 *   「是□                内容：」
 *     → [{label:'内容', lead:'是□                ', value:''}]
 *   「个人独资企业□ 合伙企业□ … 所有制性质：国有□ …」
 *     → [{label:'所有制性质', lead:'个人独资企业□ 合伙企业□ … ', value:'国有□ …'}]
 */
export function splitLineFragments(line: string): LineFragment[] {
  const chars = Array.from(line);
  const colonPos: number[] = [];
  let depth = 0; // 圆括号嵌套层数
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '（') depth++;
    else if (chars[i] === '）') depth = Math.max(0, depth - 1);
    else if ((chars[i] === '：' || chars[i] === ':') && depth === 0) {
      // ⚠⚠ **括号里的冒号不是标签分隔符**。
      //   例: 「违约金□                元（合同条款：第        条）」
      //     括号里的冒号后面不是新栏位, 是括注的一部分。
      //     若当成分隔符, 标签会退化成「元（合同条款：第」,
      //     渲染出来变成「……元（合同条款：第：条）」——
      //     原文里没有的那个冒号被凭空加进去了。
      colonPos.push(i);
    }
  }
  if (colonPos.length === 0) {
    return [{ label: '', labelRaw: '', lead: '', value: line, known: false, colon: '' }];
  }

  // ---- 第一步: 算出每个冒号对应的标签文本与起点 ----
  const labelStart: number[] = [];
  const labelText: string[] = [];

  for (let k = 0; k < colonPos.length; k++) {
    const gapStart = k === 0 ? 0 : colonPos[k - 1] + 1;
    const gapEnd = colonPos[k];
    const gap = chars.slice(gapStart, gapEnd).join('');
    const trimmedEnd = gap.replace(/\s+$/, '');

    // ① 已知标签优先
    let matched = '';
    for (const L of KNOWN_LABELS_BY_LEN) {
      if (!trimmedEnd.endsWith(L)) continue;
      const pre = trimmedEnd.slice(0, trimmedEnd.length - L.length);
      // 前面必须为空(整段就是这个标签)或以空白结尾(标签是独立的一段)
      if (pre !== '' && !/\s$/.test(pre)) continue;
      matched = L;
      break;
    }

    if (matched) {
      labelStart.push(gapStart + (trimmedEnd.length - matched.length));
      labelText.push(matched);
      continue;
    }

    // ② 退回「冒号前最后一段非空白文字」
    const m = /([^\s]+)$/.exec(trimmedEnd);
    if (m) {
      labelStart.push(gapStart + (trimmedEnd.length - m[1].length));
      labelText.push(m[1]);
    } else {
      // 只有空白 → 空标签
      labelStart.push(gapStart);
      labelText.push('');
    }
  }

  // ---- 第二步: 算出每个标签的 lead 与值 ----
  const out: LineFragment[] = [];
  for (let k = 0; k < colonPos.length; k++) {
    const valueStart = colonPos[k] + 1;
    const valueEnd = k === colonPos.length - 1 ? chars.length : labelStart[k + 1];
    const value = chars.slice(valueStart, Math.max(valueStart, valueEnd)).join('');
    const labelRaw = labelText[k];
    // 语义标签去掉勾选框(「外资情况□」→ 「外资情况」)
    const label = labelRaw.replace(/□/g, '');
    // lead = 标签起点之前的全部内容(只对第一个标签有意义)
    // ⚠ 去掉 lead **末尾**的空白: 那段空白是表格单元格的间距(如「是□    内容：」),
    //   不是填空位 —— 留着会被当成一个待填的空档, 成稿里多出一条空线。
    //   (行首缩进早在 parseStandardSkeleton 里就去了, 这里只动 lead 尾巴。)
    const lead = k === 0 ? chars.slice(0, labelStart[0]).join('').replace(/[ \u3000]+$/, '') : '';
    out.push({
      label,
      labelRaw,
      lead,
      value,
      known: lookupField(labelRaw.replace(/□/g, '')) !== null,
      colon: chars[colonPos[k]],
    });
  }
  return out;
}

// ------------------------------------------------------------
// 2. 内容 → token
// ------------------------------------------------------------

/**
 * 把一段内容文字拆成 token 序列: literal / blank / box。
 *
 * ⚠⚠ 拆法(范例的行有三种怪写法, 都要认):
 *   a) 「男□    女□」        → literal「男」+ box + literal「    女」+ box
 *      —— **框前面的文字属于选项, 不是标签**
 *   b) 「支付赔偿金                元」→ literal「支付赔偿金」+ blank + literal「元」
 *      —— 空格串是填空位, 两边的字是标签/单位
 *   c) 「其他□ 名称：」        → literal「其他」+ box + literal「 名称」
 *
 * ⚠ 空格串判定: 连续空格 ≥ MIN_BLANK_RUN 个才算填空位。
 *   范例里的填空位都是 6~44 个空格, 普通排版间隔只有 1 个空格。
 * ⚠ 选项文字**保留在 literal 里**, 不摘走 —— 摘走框就成了空框,
 *   用户看不到「男」「女」, 等于把范例里的选项文字丢了。
 */
/**
 * 是不是**汉字**。
 *
 * ⚠ 用来识别「排版空格」(换行痕迹) —— 见 collapseLayoutSpace 的说明。
 */
function isHanChar(ch: string): boolean {
  if (!ch) return false;
  return /[\u4e00-\u9fff\u3400-\u4dbf]/.test(ch);
}

/**
 * 是不是**全角标点/全角符号**(（），。、；：？！ 等)。
 */
function isFullWidthPunct(ch: string): boolean {
  if (!ch) return false;
  return /[\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/.test(ch);
}

/**
 * 一段**短空格串**是不是「排版空格」(官方 docx 里的换行痕迹), 该不该吃掉。
 *
 * ⚠⚠ **为什么必须吃掉**(2026-12-06 官方 PDF 像素/坐标实测):
 *   官方填写实例《王越要素式诉状》第 4 页的左栏标题是
 *     「价款支付及标的物交付情况」「合同约定的违约金（定金）」「买卖合同标的物有无质量争议」
 *   —— **一个空格都没有**。
 *   而我们的范例外壳(从官方 docx 提取)在同一处是
 *     「8. 价款支付及标的物交 付情况」「7. 合同约定的违约金 （定金）」「11. 买卖合同标的物有 无质量争议」
 *   —— 空格标在**原来的换行位置**上(「交 付」= 原来「交」和「付」分了两行)。
 *   不去掉 → 成稿里满屏都是「合 同 的 签 订 情 况」这种字距,
 *   跟官方一眼就看得出来不一样。
 *
 * ⚠ **判据收紧到「两个汉字之间」**:
 *   · 空格串 ≥ MIN_BLANK_RUN → 是**填空位**, 绝对不能碰(碰了就少一个可填的档);
 *   · 空格串两侧只要有一边是数字/字母/半角符号 → **保留**
 *     (例「填写第 1 项」「本表 word 电子版」「% / 日」—— 这些空格是有意义的分隔);
 *   · 例外保留: 「男□    女□」「了解□    不了解□」这种**框与框之间**的排版间距
 *     —— 两侧都不是汉字(是「□」), 所以天然不会被吃掉 ✓。
 *
 * @param prev 前一个字符
 * @param next 后一个字符
 */
function isLayoutSpaceBetweenCjk(prev: string, next: string): boolean {
  if (!isHanChar(prev) && !isFullWidthPunct(prev)) return false;
  if (!isHanChar(next) && !isFullWidthPunct(next)) return false;
  // ⚠ 至少有一边是**真汉字**才算换行痕迹:
  //   「）（」这种纯标点挨在一起, 空格可能是作者故意留的。
  return isHanChar(prev) || isHanChar(next);
}

/**
 * 把一段**纯文本**里的排版空格吃掉(说明段 / 章节引言 / 落款这类不走 token 的文字)。
 *
 * ⚠⚠ 为什么 token 化之外还要单独做一遍:
 *   `tokenizeContent` 只处理**栏位里的文字**;
 *   而「说明：」那一段、章节引言、落款在骨架里是**整行字符串** ——
 *   官方范例里它们同样带着换行痕迹
 *   (例「对于本 表中勾选项」「依法 追究责任。」),
 *   不处理的话成稿里照样是「本 表」「例 如」这种字距,
 *   跟官方第 1 页的说明段对不上(实测: 守卫扫出 311 处)。
 *
 * ⚠ 规则与 token 化完全一致(见 isLayoutSpaceBetweenCjk):
 *   只吃「短空格串 + 两侧都是汉字/全角标点 + 至少一边是汉字」;
 *   填空位(长空格串)与数字/字母旁边的空格一律保留。
 */
export function collapseLayoutSpaces(text: string): string {
  const chars = Array.from(String(text ?? ''));
  let out = '';
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i];
    if (ch !== ' ' && ch !== '\u3000') {
      out += ch;
      i++;
      continue;
    }
    let n = 0;
    while (i + n < chars.length && (chars[i + n] === ' ' || chars[i + n] === '\u3000')) n++;
    const prev = out.length ? Array.from(out).pop() || '' : '';
    const next = i + n < chars.length ? chars[i + n] : '';
    if (n < MIN_BLANK_RUN && isLayoutSpaceBetweenCjk(prev, next)) {
      // 排版空格 → 吃掉
    } else {
      out += ' '.repeat(n);
    }
    i += n;
  }
  return out;
}

export function tokenizeContent(content: string, idPrefix: string): LineToken[] {
  const tokens: LineToken[] = [];
  const chars = Array.from(content);
  let buf = '';
  let seq = 0;

  const flush = () => {
    if (buf) {
      tokens.push({ kind: 'literal', text: buf });
      buf = '';
    }
  };

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];

    if (ch === '□') {
      flush();
      tokens.push({ kind: 'box', id: `${idPrefix}#b${seq++}`, option: '' });
      continue;
    }

    if (ch === ' ' || ch === '\u3000') {
      const runStart = i;
      let n = 0;
      while (i < chars.length && (chars[i] === ' ' || chars[i] === '\u3000')) {
        n++;
        i++;
      }
      i--;
      const prevCh = runStart > 0 ? chars[runStart - 1] : '';
      const nextCh = i + 1 < chars.length ? chars[i + 1] : '';
      if (n >= MIN_BLANK_RUN) {
        flush();
        tokens.push({ kind: 'blank', id: `${idPrefix}#k${seq++}`, hint: '' });
      } else if (isLayoutSpaceBetweenCjk(prevCh, nextCh)) {
        // ⚠ 排版空格(官方 docx 的换行痕迹) → **直接吃掉**, 不进 token 流。
        //   官方填写实例里这些位置是连续的(「价款支付及标的物交付情况」),
        //   留着空格就永远对不上官方。
        // ⚠ 只在「短空格串 + 两侧都是汉字/全角标点」时吃;
        //   填空位(≥ MIN_BLANK_RUN)与数字/字母旁边的空格一律保留。
      } else {
        buf += ' '.repeat(n);
      }
      continue;
    }

    buf += ch;
  }
  flush();
  return tokens;
}

/**
 * 给 blank 补 hint(该填什么的提示) —— 取**前面最近的标签文字**。
 *
 * 例: 「支付赔偿金                元」→ hint = 「支付赔偿金」
 *     「出生日期：      年」        → hint = 「出生日期」
 */
export function annotateHints(tokens: LineToken[]): LineToken[] {
  const out = tokens.map((t) => ({ ...t }));
  for (let i = 0; i < out.length; i++) {
    const t = out[i];
    if (t.kind !== 'blank') continue;
    let hint = '';
    for (let j = i - 1; j >= 0; j--) {
      const p = out[j];
      if (p.kind !== 'literal') continue;
      const m = /([^\s：:（）()、,，；;]{1,12})$/.exec(p.text.trim());
      if (m) {
        hint = m[1];
        break;
      }
    }
    t.hint = hint;
  }
  return out;
}

/**
 * 给 box 补 option —— 选项文字就是**紧挨在框前面**的那段文字。
 *
 * ⚠ 只**读**不删: 选项文字仍留在 literal 里, 这里只是**记一份**给渲染层用。
 *
 * 例: 「性别：男□    女□」→ box1.option='男', box2.option='女'
 *     「其他□ 名称：」    → box.option='其他'
 *     「□是 □否」        → 框前面没文字 → option 从**后面**取('是'/'否')
 */
export function annotateBoxOptions(tokens: LineToken[]): LineToken[] {
  const out = tokens.map((t) => ({ ...t }));
  for (let i = 0; i < out.length; i++) {
    const t = out[i];
    if (t.kind !== 'box' || t.option) continue;
    for (let j = i - 1; j >= 0; j--) {
      const p = out[j];
      if (p.kind !== 'literal') continue;
      const m = /([^\s：:（）()、,，；;]{1,16})$/.exec(p.text);
      if (m) {
        t.option = m[1];
        break;
      }
    }
    if (t.option) continue;
    for (let j = i + 1; j < out.length; j++) {
      const p = out[j];
      if (p.kind !== 'literal') continue;
      const m = /^([^\s：:（）()、,，；;]{1,16})/.exec(p.text);
      if (m) {
        t.option = m[1];
        break;
      }
    }
  }
  return out;
}

/**
 * 标记**复合填空位**: 原文里「      年        月        日」这样
 * 被单位字隔开的多格, 其实是一个日期, 回填时整体替换。
 *
 * ⚠ 只标记「blank + 单位字 + blank + 单位字 + …」这种严格模式,
 *   单位字必须在 {年,月,日} 里 —— 宁可漏合并, 也不能合错。
 * ⚠ **单位字本身保留在 literal 里** —— 只是打上 group 标记,
 *   由回填层决定是「整体替换」还是「保留」。
 */
export function markCompoundBlanks(tokens: LineToken[]): LineToken[] {
  const out: LineToken[] = [];
  let i = 0;
  let groupSeq = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind !== 'blank') {
      out.push(t);
      i++;
      continue;
    }
    // 往后扫: blank lit(单位) blank lit(单位) ...
    const units: string[] = [];
    let j = i + 1;
    while (j + 1 < tokens.length) {
      const lit = tokens[j];
      const nxt = tokens[j + 1];
      if (!lit || lit.kind !== 'literal') break;
      if (!nxt || nxt.kind !== 'blank') break;
      const m = /^([年月日])/.exec(lit.text);
      if (!m) break;
      units.push(m[1]);
      j += 2;
    }
    if (units.length >= 2) {
      const gid = `g${groupSeq++}`;
      out.push({ ...(tokens[i] as Extract<LineToken, { kind: 'blank' }>), group: gid, unit: units });
      for (let k = i + 1; k < j; k++) {
        const tk = tokens[k];
        if (tk.kind === 'blank') {
          out.push({ ...(tk as Extract<LineToken, { kind: 'blank' }>), group: gid });
        } else {
          out.push({ ...(tk as Extract<LineToken, { kind: 'literal' }>), group: gid });
        }
      }
      i = j;
      continue;
    }
    out.push(t);
    i++;
  }
  return out;
}

// ------------------------------------------------------------
// 3. 行 → 栏位行
// ------------------------------------------------------------

/**
 * 把一行解析成「栏位行」。
 *
 * ⚠ 一行可能有多个栏位, 也可能一个都没有(纯内容行)。
 * ⚠ 首栏位若有 lead(标签之前的内容), 那部分属于**上一个栏位**,
 *   单独拆成一行(owner 指回上一个栏位的标签)。
 *
 * ⚠⚠ **栏位的 token 严格按原文顺序排列**:
 *   lead(勾选项等) → 标签 → 值。
 *   例「是□                内容：」→ token 是「是□」+「内容」+「：」+ 空位,
 *   渲染出来还是「是□ 内容：」—— 顺序对了, 用户看到的才和范例一样。
 *   (若把标签单独摘出来渲染, 会变成「内容：是□」, 顺序反了。)
 *
 * @param includeLead
 *   · 当事人区传 false —— lead 由主循环单独拆成「续行」(归属前一个栏位);
 *   · 章节区传 true  —— lead 是**本行内容的一部分**, 必须留在 token 里
 *     (例:「是□                内容：」的「是□」是本行的勾选项,
 *      丢掉它这一行的「是」选项就没了)。
 */
export function parseLineToFields(
  line: string,
  idPrefix: string,
  includeLead = false,
): StandardLine {
  const frags = splitLineFragments(line);
  const fields: StandardField[] = [];

  for (let k = 0; k < frags.length; k++) {
    const frag = frags[k];
    if (!frag.label && !frag.value.trim() && !frag.value.includes('□') && !frag.lead) continue;

    const known = frag.label ? lookupField(frag.label) : null;

    // ---- lead(仅第一个栏位, 且仅在章节区) ----
    const leadTokens =
      includeLead && k === 0 && frag.lead
        ? tokenizeContent(frag.lead, `${idPrefix}l${k}`)
        : [];

    // ---- 标签(按原文顺序放在 lead 之后、值之前) ----
    // ⚠ 冒号用**原文那个字符**(全角「：」或半角「:」),
    //   统一写成全角会跟原文对不上 → 整行被判成丢内容。
    // ⚠ 标签里的「□」要变成**真的 box token**:
    //   「外资情况□：」「上市公司□：」「其他□:」这类标签末尾带框,
    //   框是表格里的勾选列, 画不出来/数不对就等于丢了内容。
    const labelTokens: LineToken[] = frag.labelRaw
      ? tokenizeContent(frag.labelRaw, `${idPrefix}lb${k}`).concat([
          { kind: 'literal', text: frag.colon || '：' },
        ])
      : [];

    // ---- 值 ----
    const valueTokens = tokenizeContent(frag.value, `${idPrefix}f${k}`);

    const tokens = markCompoundBlanks(
      annotateBoxOptions(annotateHints(leadTokens.concat(labelTokens, valueTokens))),
    );

    fields.push({
      label: frag.label,
      tokens: tokens.length === 0 ? [{ kind: 'blank', id: `${idPrefix}f${k}#e`, hint: frag.label }] : tokens,
      control: known ? known.control : frag.label ? 'text' : 'none',
    });
  }

  if (fields.length === 0) {
    fields.push({ label: '', tokens: [], control: 'none' });
  }
  return { fields };
}

// ------------------------------------------------------------
// 4. 当事人区
// ------------------------------------------------------------

/**
 * 判断一行是不是当事人角色标题。
 *
 * ⚠ 只有「角色」或「角色（类型）」这种**整行就是角色**的才算 ——
 *   「上诉人（原审原告/被告）：×××」这种是**行内**的角色, 不是块标题,
 *   它应该当成普通字段行处理(否则会造出一个空壳当事人块)。
 */
export function matchPartyRoleLine(line: string): { role: string; subType: string } | null {
  const norm = line.replace(/\s+/g, '');
  for (const role of PARTY_ROLES) {
    if (norm === role) return { role, subType: '' };
    if (norm.startsWith(role + '（')) {
      const rest = norm.slice(role.length);
      if (rest.endsWith('）')) return { role, subType: rest };
    }
  }
  return null;
}

// ------------------------------------------------------------
// 5. 主解析
// ------------------------------------------------------------

/** 一行是不是编号项标题: 「1. 给付价款（元）」 */
const NUMBERED_RE = /^(\d{1,2})\s*[.、]\s*(.+)$/;

/**
 * 一行是不是「结构标题」(章节或小节标题)。
 *
 * 判据: 短(≤ 40 字)、不含冒号/句号/勾选框、不是编号项、不以符号开头。
 */
function isStructuralTitle(line: string): boolean {
  const s = line.trim();
  if (!s || s.length > 40) return false;
  if (/[：:。；;？?□]/.test(s)) return false;
  if (NUMBERED_RE.test(s)) return false;
  if (/^[★●※]/.test(s)) return false;
  return true;
}

/**
 * 一行是不是「章节引言」(而不是栏目标题 / 栏目内容)。
 *
 * ⚠ 范例里章节开头有一段**说明文字**, 它在原文里往往**跨好几行**:
 *   「（原告为卖方时，填写第 1 项、第 2 项；原告为买方时，填写第 3 项、第 4 项；」
 *   「第 5 项至第 10 项为共同项）」
 *   「（可完整表述诉讼请求；为方便、准确梳理要点，相关内容请在下方要素式表格中填写）」
 *   三行合起来才是一句话。
 *   若把第二行当成标题 → 章节里多出一个空栏目, 说明文字被劈成两半。
 *
 * ⚠ 判据: 以「（」开头, 或者以「）」结尾且**不含**「（」。
 *   「其他当事人 （自然人）」这种**角色标题**含「（」→ 不算引言 ✓
 *   (角色行由 matchPartyRoleLine 单独处理, 不走这里)
 */
function looksLikeSectionIntro(line: string): boolean {
  const s = line.trim();
  if (!s) return false;
  if (NUMBERED_RE.test(s)) return false;
  if (s.includes('□')) return false;
  if (s.startsWith('（')) return true;
  if (s.endsWith('）')) return !s.includes('（');
  return false;
}

/** 一行是不是落款 */
function isSignature(line: string): boolean {
  return /^(具状人|申请执行人|申请人|被申请人)\s*[（(]?\s*签字/.test(line.trim());
}

/**
 * 一行是不是「当事人栏里的续行」(而不是章节标题)。
 *
 * ⚠ 判据: 有冒号 → 是栏位行(带标签), 不是续行;
 *   有勾选框 → 是选项续行(法人「类型」的 15 个选项分 7 行写);
 *   有连续空格 → 是换行写的填空位(如「年    月     日」)。
 *   都不满足 → 是标题。
 */
function looksLikePartyContinuation(line: string): boolean {
  if (line.includes('：') || line.includes(':')) return false;
  if (line.includes('□')) return true;
  return / {2,}/.test(line);
}

/**
 * 解析一份标准范例原文 → 骨架。
 */
export function parseStandardSkeleton(slug: string, sourceText: string): StandardSkeleton {
  const rawLines = String(sourceText ?? '').split(/\r?\n/);
  const lines: string[] = [];
  const lineIds: string[] = [];
  for (const raw of rawLines) {
    // ⚠⚠ **不能整行 trim**:
    //   范例里的填空位是**行尾的一串空格**(如「其他                    」),
    //   trim 掉就等于把填空位删了 —— 成稿里那一格就没地方填了。
    if (raw.trim() === '') continue;
    lines.push(raw.replace(/^[ \u3000]+/, ''));
    lineIds.push(`L${lines.length}`);
  }

  const notice: string[] = [];
  const parties: StandardPartyBlock[] = [];
  const sections: StandardSection[] = [];
  let docType = '';
  let caseTitle = '';
  let hasSignature = false;
  const signLines: string[] = [];

  let currentSection: StandardSection | null = null;
  let currentParty: StandardPartyBlock | null = null;
  let currentGroup: StandardGroup | null = null;
  let inNotice = false;

  // 当事人块内的续行追踪
  let lastChoiceLabel = '';
  let lastLabel = '';

  const closeGroup = () => {
    if (currentGroup && currentSection) currentSection.groups.push(currentGroup);
    currentGroup = null;
  };
  const closeParty = () => {
    if (currentParty) parties.push(currentParty);
    currentParty = null;
    lastChoiceLabel = '';
    lastLabel = '';
  };
  const closeSection = () => {
    closeGroup();
    if (
      currentSection &&
      (currentSection.groups.length > 0 ||
        currentSection.intro.length > 0 ||
        currentSection.title !== '')
    ) {
      sections.push(currentSection);
    }
    currentSection = null;
  };
  const openSection = (key: string, title: string): StandardSection => {
    closeParty();
    closeSection();
    currentSection = { key, title, intro: [], groups: [] };
    return currentSection;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineId = lineIds[i];

    // ---- 文书标题 + 案由副标题 ----
    if (!docType && i < 20) {
      const m = /^(\S+?)\s+(（[^）]+）)\s*$/.exec(line);
      if (m && /起诉状$|自诉状$|申请书$/.test(m[1])) {
        docType = m[1];
        caseTitle = m[2];
        continue;
      }
      if (/起诉状$|自诉状$|申请书$/.test(line)) {
        docType = line;
        continue;
      }
    }
    if (docType && !caseTitle && i < 24 && /^（[^）]+）$/.test(line)) {
      caseTitle = line;
      continue;
    }

    // ---- 说明段 ----
    if (line === '说明：') {
      inNotice = true;
      notice.push(line);
      continue;
    }
    if (inNotice) {
      const sec = matchSectionTitle(line);
      const role = matchPartyRoleLine(line);
      if (!sec && !role && !isStructuralTitle(line)) {
        notice.push(collapseLayoutSpaces(line));
        continue;
      }
      inNotice = false;
      // ↓ 落到下面的正常处理
    }

    // ---- 已知章节标题 ----
    const sec = matchSectionTitle(line);
    if (sec) {
      openSection(sec.key, sec.title);
      continue;
    }

    // ---- 落款 ----
    if (isSignature(line)) {
      hasSignature = true;
      // ⚠ 落款是范例里的一整行文字, 必须**原文留存**,
      //   否则这一行既不渲染也不核对 → 成稿缺落款, 且被判成丢内容。
      //   ⚠ 但排版空格(官方 docx 的换行痕迹)要吃掉 —— 官方第 5 页是
      //   「具状人（签字、盖章）：」「日期：」, 中间没有换行留下的空格。
      signLines.push(collapseLayoutSpaces(line.trim()));
      closeGroup();
      continue;
    }
    if (/^日期[:：]/.test(line)) {
      signLines.push(collapseLayoutSpaces(line.trim()));
      continue;
    }

    // ---- 「对纠纷解决方式的意愿」章节: 专用版式 ----
    // ⚠⚠⚠ **这一章的左右栏归属和其它章节是相反的**(2026-12-06 官方 PDF 坐标实测):
    //
    //   官方填写实例《王越要素式诉状》**第 5 页**实测(反读 PDF 文本项坐标):
    //     x=90.0  (左栏): 「是否了解调解作为非诉讼纠纷」/「是否了解先行调解解决纠纷的」「好处」/「是否考虑先行调解」
    //     x=218.3 (右栏): 「☑了解 □不了解」/「1.」「立案后选择先行调解的…」…「☑了解 □不了解」/「□是 ☑否」「□暂不确定…」
    //   → 「1.~5.」那五段**长段落是右栏内容**, 左栏放的是**短标签**。
    //
    //   而通用规则是「N. 开头 = 编号项 = 左栏标题」(诉讼请求/管辖/事实理由三章都这样),
    //   在这一章**是反的** —— 通用规则会把长段落塞进左栏, 标签反而掉到右栏/通栏。
    //
    // ⚠ 判据(结构固定, 63 套里只有 5 种行序形状, 全部同构):
    //   · 含「□」或以「N. 」开头的行 → **右栏内容**;
    //   · 其余行 → **左栏标签**(新开一组)。
    //   例外: 「注释：」开头(海事类范例在落款之后的注释)与落款之后的行 → 走通用逻辑。
    if (
      currentSection &&
      currentSection.key === 'mediation' &&
      !hasSignature &&
      !/^注释/.test(line.trim())
    ) {
      const isMedContent = line.includes('□') || NUMBERED_RE.test(line);
      if (isMedContent) {
        // ---- 右栏内容行 ----
        if (!currentGroup) {
          currentGroup = { title: '', titleTokens: [], lines: [] };
        }
        currentGroup.lines.push(parseLineToFields(line, `${lineId}g`, true));
      } else {
        // ---- 左栏标签行: 新开一组 ----
        closeGroup();
        currentGroup = {
          title: collapseLayoutSpaces(line),
          titleTokens: tokenizeContent(line, `${lineId}gt`),
          lines: [],
        };
      }
      continue;
    }

    // ---- 当事人角色行 ----
    const roleHit = matchPartyRoleLine(line);
    if (roleHit) {
      // 类型可能在下一行, 或跨几行
      let subType = roleHit.subType;
      let consumed = 0;
      // ⚠ 类型行的**原始分行**也要留住:
      //   行政类范例里「（行政机关或者法律、」「法规、规章授权的」「组织）」是三行,
      //   只留拼起来的一行 → 核对时这三行全判成「没被覆盖」。
      const subTypeLines: string[] = subType ? [subType] : [];
      if (!subType) {
        const nxt = lines[i + 1];
        if (nxt && /^（[^）]{1,20}）$/.test(nxt)) {
          subType = nxt;
          consumed = 1;
          subTypeLines.push(nxt);
        } else if (nxt && nxt.startsWith('（') && !nxt.includes('）')) {
          // 类型跨多行
          let acc = nxt;
          let k = i + 2;
          subTypeLines.push(nxt);
          while (k < lines.length && !acc.includes('）')) {
            acc += lines[k];
            subTypeLines.push(lines[k]);
            k++;
          }
          if (acc.includes('）')) {
            subType = acc.slice(0, acc.indexOf('）') + 1);
            consumed = k - i - 1;
          }
        }
      }
      // ⚠⚠ **角色词不一定就是当事人块**:
      //   执行类范例的「案件信息」里有「执行法院 / 执行案号 / 被执行人」——
      //   那是**三个填空栏**, 不是「被执行人」这个当事人块。
      //   判据: 角色行的**下一非空行**必须是栏位行(含「：」)或类型行,
      //   否则它只是一个栏目标题, 按普通标题处理。
      const after = lines[i + consumed + 1] ?? '';
      const looksLikeParty =
        /^（[^）]{1,20}）$/.test(after) || after.includes('：') || after.includes('□');
      if (!looksLikeParty) {
        // 当成普通栏目标题
        closeGroup();
        closeParty();
        openSection('other', roleHit.role);
        // ⚠ 同上: 章节标题与组标题相同, 去重交给渲染层。
        currentGroup = { title: collapseLayoutSpaces(roleHit.role), titleTokens: tokenizeContent(roleHit.role, `${lineId}gt`), lines: [] };
        i += consumed;
        continue;
      }
      closeGroup();
      closeParty();
      currentParty = { role: roleHit.role, subType, subTypeLines, lines: [] };
      i += consumed;
      continue;
    }

    // ---- 编号项 ----
    const num = NUMBERED_RE.exec(line);
    if (num) {
      closeGroup();
      closeParty();
      if (!currentSection) openSection('other', '');
      currentGroup = {
        no: num[1],
        title: collapseLayoutSpaces(num[2].trim()),
        // ⚠ 标题逐字 token 化 —— 「1. □确认不履行法定职责行为违法」里的框是内容
        titleTokens: tokenizeContent(num[2].trim(), `${lineId}gt`),
        lines: [],
      };
      continue;
    }

    // ---- 结构标题(未知章节 / 小节标题) ----
    // ⚠⚠ **只有在「当前没有编号项」时才允许新开章节**。
    //   编号项的内容行(如「支付赔偿金                元」)本身很短、
    //   看起来也像标题 —— 若在这里新开章节, 整个诉讼请求章节会被
    //   拆成一堆碎片小节, 勾选框和编号项全部错位。
    //
    // ⚠⚠ **当事人块里的续行也不能被当成标题**:
    //   范例里「出生日期：」的值写在**下一行**(表格单元格里换行了),
    //   那一行是「年    月     日」—— 短、无冒号、无框, 长得像个标题。
    //   若在这里新开章节, 当事人栏会被腰斩, 后面的栏位全挂错地方。
    if (!currentGroup && isStructuralTitle(line) && !looksLikePartyContinuation(line) && !looksLikeSectionIntro(line)) {
      closeGroup();
      closeParty();
      // ⚠ 章节标题是**原文这一行**, 排版空格(官方 docx 的换行痕迹)要吃掉
      //   (例 ip-1 的「一审裁 判结果」在官方第 3 页是连续的「一审裁判结果」)。
      openSection('other', collapseLayoutSpaces(line));
      // ⚠ 组标题与章节标题相同 —— 这是**结构标题开新章节**的必然结果。
      //   渲染层负责去重(见 fill.ts 的「同标题不重复输出」规则),
      //   骨架里两份都要留: 章节标题是结构, 组标题是这一行的原文归属。
      currentGroup = {
        title: collapseLayoutSpaces(line),
        titleTokens: tokenizeContent(line, `${lineId}gt`),
        lines: [],
      };
      continue;
    }

    // ---- 当事人区的行 ----
    if (currentParty) {
      const frags = splitLineFragments(line);
      // ⚠ 首栏位之前的 lead / 整行无标签 → 属于**上一个栏位的续行**
      const firstLead = frags[0] ? frags[0].lead : '';
      const noLabel = frags.length === 1 && !frags[0].label;

      // ⚠⚠ 归属判据: 优先归给**最近的选项型栏位**。
      //   法人「类型」栏的 15 个选项分 7 行写, 中间还夹着
      //   「职务：              联系电话：」这种无框栏位行 ——
      //   若按「最近的栏位」归属, 选项就挂到「联系电话」头上了,
      //   结果「类型」只剩 3 个选项, 其余 12 个成了孤儿。
      const owner = lastChoiceLabel || lastLabel;

      // ① 整行是续行(无标签) → 全部并入上一个栏位
      if (noLabel && owner) {
        const contTokens = markCompoundBlanks(
          annotateBoxOptions(annotateHints(tokenizeContent(line, `${lineId}c`))),
        );
        currentParty.lines.push({
          owner,
          fields: [
            {
              label: '',
              tokens: contTokens.length ? contTokens : [{ kind: 'blank', id: `${lineId}c#e`, hint: owner }],
              control: 'none',
            },
          ],
        });
        continue;
      }

      // ⚠⚠ **lead 要不要单独成行, 取决于它有没有主人**:
      //   · owner 存在 → lead 属于上一个栏位(法人「类型」的续行) → 单独成行;
      //   · owner 为空 → lead 是**本行内容的一部分**(块里的第一行),
      //     例「有□    名称：」「其他□ 名称：」—— 那个「有□」「其他□」
      //     就是本行的勾选项, 单独拆出去反而把框丢了。
      //     → 这时要把 lead 留在同一个栏位里(includeLead=true)。
      const parsed = parseLineToFields(line, `${lineId}p`, !!firstLead && !owner);

      // ② 一行里有 lead(续行) + 新栏位 → **两者都要产出**
      //   例: 「个人独资企业□ 合伙企业□ …□ 所有制性质：国有□ …」
      //     lead(3 个类型选项) 归「类型」, 「所有制性质」是新栏位(5 个选项)。
      //   ⚠ 只 push lead 会把新栏位整段丢掉 —— 框数对不上, 成稿少一栏。
      if (firstLead && owner) {
        const contTokens = markCompoundBlanks(
          annotateBoxOptions(annotateHints(tokenizeContent(firstLead, `${lineId}l`))),
        );
        currentParty.lines.push({
          owner,
          fields: [
            {
              label: '',
              tokens: contTokens.length ? contTokens : [{ kind: 'blank', id: `${lineId}l#e`, hint: owner }],
              control: 'none',
            },
          ],
        });
      }
      currentParty.lines.push(parsed);
      // 记住最后一个栏位(供续行归属)
      const lastField = parsed.fields[parsed.fields.length - 1];
      if (lastField) {
        // ⚠ 续行没有自己的标签 → **归属不变**(不能让 owner 断掉,
        //   否则下一行的 lead 就没人认领, 框会被丢掉)。
        lastLabel = lastField.label || owner || lastLabel;
        // ⚠ 只有**选项型**栏位才会接管后续续行;
        //   「职务」「联系电话」这种无框栏位**不能**抢走归属权 ——
        //   否则法人「类型」的 12 个选项会被挂到「联系电话」名下。
        if (lastField.label && lastField.tokens.some((t) => t.kind === 'box')) {
          lastChoiceLabel = lastField.label;
        }
      }
      continue;
    }

    // ---- 章节里的内容 ----
    // ⚠ 直接赋值给 currentSection(而不是靠 openSection 内部改),
    //   否则 TypeScript 的控制流分析认不出「这里一定有章节」→ 报 never。
    if (!currentSection) currentSection = openSection('other', '');
    if (!currentGroup) {
      // 引言行: 不是编号项、不是勾选行的短句
      // ⚠ 「章节引言」可以跨好几行(见 looksLikeSectionIntro),
      //   所以这里要放行「以（开头 / 以）结尾」的行, 不能只看长度。
      if (!line.includes('□') && (line.length <= 60 || looksLikeSectionIntro(line)) && currentSection) {
        currentSection.intro.push(collapseLayoutSpaces(line.trim()));
        continue;
      }
      currentGroup = { title: '', titleTokens: [], lines: [] };
    }
    currentGroup.lines.push(parseLineToFields(line, `${lineId}g`, true));
  }

  closeParty();
  closeSection();

  const groupCount = sections.reduce((n, s) => n + s.groups.length, 0);

  return {
    slug,
    docType: docType || '民事起诉状',
    caseTitle,
    notice,
    parties,
    sections,
    hasSignature,
    signLines,
    groupCount,
  };
}

// ------------------------------------------------------------
// 6. 校验
// ------------------------------------------------------------

/**
 * 校验骨架是否可用。
 *
 * ⚠ 判据说明:
 *   · 「没有编号项」**不算错** —— 执行类 8 套范例本来就没有编号项。
 *   · 真正的硬错误: 没有标题 / 没有案由 / 没有当事人块 / 组没有标题。
 * @returns 问题清单(空 = 可用)
 */
export function validateSkeleton(sk: StandardSkeleton): string[] {
  const problems: string[] = [];
  if (!sk.docType) problems.push('缺少文书标题');
  if (!sk.caseTitle) problems.push('缺少案由副标题');
  if (sk.parties.length === 0) problems.push('没有解析出任何当事人块');
  if (sk.groupCount === 0) problems.push('没有解析出任何栏目组');
  for (const p of sk.parties) {
    if (p.lines.length === 0) {
      problems.push(`当事人块「${p.role}${p.subType}」没有解析出栏位`);
    }
  }
  for (const s of sk.sections) {
    for (const g of s.groups) {
      if (!g.title && g.lines.length === 0) {
        problems.push(`章节「${s.title}」里有空组`);
      }
    }
  }
  return problems;
}

/**
 * 统计骨架里保留了多少行文字(守卫用: 跟原文非空行数比对, 确认没丢内容)。
 */
export function countSkeletonLines(sk: StandardSkeleton): number {
  let n = sk.notice.length;
  for (const p of sk.parties) {
    n += 1; // 角色行
    if (p.subType) n += 1; // 类型行
    n += p.lines.length;
  }
  for (const s of sk.sections) {
    if (s.title) n += 1; // 章节标题
    n += s.intro.length;
    for (const g of s.groups) {
      if (g.title) n += 1;
      n += g.lines.length;
    }
  }
  return n;
}
