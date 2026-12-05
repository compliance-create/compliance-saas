// =====================================================
// 要素式诉状 · 不丢内容核对 (2026-12-05, 第二十九版)
// =====================================================
//
// 这个文件干什么:
//   核对「范例原文的每一行非空文字, 是不是都在骨架里留下了痕迹」。
//
// ⚠⚠ 这是本方案的核心纪律 —— 丢一行 = 成稿里少一个栏目 = 用户交材料时被退。
//   丢一个「□」 = 勾选项没了 = 用户填不了 = 交不了材料。
//
// ⚠⚠ 判据必须**可机械验证**, 而且**恒绿等于没有守卫** ——
//   所以这里做的是「归一化后精确比对」, 不是模糊包含。
//   任何一条判据都要能被「把源码改坏 → 守卫必须报红」反证。
//
// ⚠ 本文件不 import prisma / next —— 纯函数, 守卫可以编译后 require 真跑。
// =====================================================

import type { LineToken, StandardLine, StandardSkeleton } from './types';

/**
 * 归一化一段文字: 去掉所有空白(含全角空格)。
 *
 * ⚠ 为什么去空白: 范例里同一句话在不同地方可能有不同的排版空格
 *   (如「1. 合  同 的 签 订 情 况」中间插了空格),
 *   不归一化就会把「一样的内容」误判成「丢了」。
 */
export function normalizeText(s: string): string {
  return String(s ?? '').replace(/[\s\u3000]+/g, '');
}

/**
 * 把 token 序列还原成「文字 + 框标记」。
 *
 * ⚠ 框用 '□' 表示, 因为原文里就是这么写的 —— 归一化后要能对上。
 * ⚠ blank 不产出文字(它就是空位), 归一化时本来也该被抹掉。
 */
export function tokensToText(tokens: LineToken[]): string {
  let out = '';
  for (const t of tokens) {
    if (t.kind === 'literal') out += t.text;
    else if (t.kind === 'box') out += '□';
  }
  return out;
}

/**
 * 一个栏位的文字。
 *
 * ⚠⚠ **标签已经嵌在 tokens 里了**(parse.ts 把原文的「标签：」原样留在 token 流中,
 *   以保证渲染顺序和范例逐字一致 —— 例「是□   内容：」不能渲染成「内容：是□」)。
 *   所以这里**绝对不能**再拼一次 `f.label + '：'`, 否则会变成「姓名：姓名：王越」,
 *   跟原文对不上 → 整份范例被判成「丢内容」。
 */
export function fieldToText(f: StandardLine['fields'][number]): string {
  return tokensToText(f.tokens);
}

/** 一行的全部文字(多个栏位顺次拼接) */
export function lineToText(line: StandardLine): string {
  return line.fields.map(fieldToText).join('');
}

/**
 * 骨架摊平成**有序的单元序列**(守卫用)。
 *
 * ⚠ 每个单元 = 骨架里的一行(或一个标题), 顺序即原文顺序。
 *
 * ⚠⚠ 为什么还要产出**细粒度单元**:
 *   原文的一行在骨架里可能被拆成**多个**单元 ——
 *   例「个人独资企业□ 合伙企业□ …□ 所有制性质：国有□ …」:
 *     前半段是「类型」的续行(独立单元), 后半段是「所有制性质」栏位(另一个单元)。
 *   所以「原文一行 == 骨架一行」不成立, 必须允许**跨单元拼接**。
 */
export function skeletonUnits(sk: StandardSkeleton): string[] {
  const units: string[] = [];
  const add = (s: string) => {
    const t = normalizeText(s);
    if (t) units.push(t);
  };
  /** 细粒度单元: 只进集合(用于「拆段覆盖」判定) */
  const fine = new Set<string>();
  const addFine = (s: string) => {
    const t = normalizeText(s);
    if (t) fine.add(t);
  };

  add(sk.docType);
  add(sk.caseTitle);
  sk.notice.forEach(add);
  // ⚠ 落款行也要进单元序列 —— 那是范例里的一整行文字, 不核对就等于漏检。
  sk.signLines.forEach(add);

  for (const p of sk.parties) {
    add(p.role);
    add(p.subType);
    // ⚠ 类型行的原始分行也要进单元序列 ——
    //   「（行政机关或者法律、」「法规、规章授权的」「组织）」是三行, 逐行核对。
    p.subTypeLines.forEach(add);
    for (const l of p.lines) {
      add(lineToText(l));
      for (const f of l.fields) {
        // ⚠⚠ **不要把「裸标签」放进细粒度集合**。
        //   裸标签不含冒号, 而原文里的标签是「标签：」——
        //   放进去会让「原文片段」用一个**渲染结果里并不存在**的串被判成已覆盖,
        //   真实缺陷(比如冒号被挪了位置)就被放过了。
        addFine(fieldToText(f));
        for (const t of f.tokens) {
          if (t.kind === 'box') addFine(t.option);
        }
      }
    }
  }

  for (const s of sk.sections) {
    add(s.title);
    s.intro.forEach(add);
    for (const g of s.groups) {
      if (g.no) add(g.no + '.' + g.title);
      else add(g.title);
      for (const l of g.lines) {
        add(lineToText(l));
        for (const f of l.fields) {
          addFine(fieldToText(f));
          for (const t of f.tokens) {
            if (t.kind === 'box') addFine(t.option);
          }
        }
      }
    }
  }

  // 细粒度单元追加在末尾(只影响「拆段覆盖」判定, 不影响有序序列)
  for (const t of fine) units.push(t);
  return units;
}

/**
 * 核对: 范例原文里**每一行**是不是都在骨架里留下了痕迹。
 *
 * ⚠⚠ 判定规则(按顺序尝试):
 *   ① 原文行归一化后, 就是骨架里的**某一个单元**;
 *   ② 原文行归一化后, 是骨架里**连续若干单元**的拼接
 *      (原文一行被拆成多个单元的情况);
 *   ③ 原文行被拆成若干段, 每段都能在单元集合里找到;
 *   ④ 纯勾选行: 每个选项都在, 且剩下的标签文字也在。
 *
 * ⚠⚠ 判定 ② 必须**相邻**且**有序** —— 不能把不相邻的单元拼起来蒙混过关。
 *
 * @returns 没被覆盖的行(空数组 = 没丢内容)
 */
export function findMissingSourceLines(sk: StandardSkeleton, sourceText: string): string[] {
  const units = skeletonUnits(sk);
  const unitSet = new Set(units);
  const srcLines = String(sourceText ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const missing: string[] = [];

  for (const line of srcLines) {
    const norm = normalizeText(line);
    if (!norm) continue;

    // ① 整行就是一个单元
    if (unitSet.has(norm)) continue;

    // ② 连续若干单元的拼接
    if (hasContiguousCover(units, norm)) continue;

    // ③ 拆成若干段, 每段都在单元里
    const parts = splitForCoverage(line);
    if (parts.length > 1 && parts.every((p) => unitSet.has(normalizeText(p)))) continue;

    // ③' ⚠ 拆段后, 段里可能混着「勾选项 + 标签」(如「是□                内容：」)。
    //   骨架里这两部分是**分开的**(勾选项在续行里, 标签是栏位),
    //   所以要求「每段都在单元里」会误判。
    //   → 放宽为: 每段要么命中单元, 要么它的**勾选项文字**命中单元。
    if (parts.length > 1) {
      const allCovered = parts.every((p) => {
        const np = normalizeText(p);
        if (unitSet.has(np)) return true;
        const opts = [...p.matchAll(/([^\s：:（）()、,，；;]{1,16})□/g)].map((m) => m[1]);
        return opts.length > 0 && opts.every((o) => unitSet.has(normalizeText(o)));
      });
      if (allCovered) continue;
    }

    // ④ 纯勾选行: 每个选项都在, 且剩下的标签文字也在
    const opts = [...line.matchAll(/([^\s：:（）()、,，；;]{1,16})□/g)].map((m) => m[1]);
    if (opts.length > 0) {
      const bare = normalizeText(line.replace(/([^\s：:（）()、,，；;]{1,16})□/g, ''));
      if ((bare === '' || unitSet.has(bare)) && opts.every((o) => unitSet.has(normalizeText(o)))) {
        continue;
      }
    }

    missing.push(line);
  }
  return missing;
}

/**
 * ⚠⚠ **反向核对**: 骨架里出现的文字, 原文里必须**原样**有。
 *
 * ⚠⚠ 为什么必须再有一条反向判据:
 *   「原文的行都在骨架里」只能发现**丢内容**, 发现不了**改内容** ——
 *   例: 标签被重复输出一遍(「姓名：姓名：」)、冒号被挪了位置、
 *   渲染时多打了一个字。这些都会让成稿和范例对不上,
 *   但上面那条「不丢内容」的判据**全绿**。
 *   → 必须再有一条「不许出现原文里没有的字」。
 *
 * ⚠ 比对口径: 归一化(去空白)后做**子串**匹配 ——
 *   骨架的一行可能是原文一行的**一部分**(如「工作单位：」来自
 *   「工作单位：      职务：      联系电话：」), 所以是子串而不是相等。
 *
 * @returns 原文里没有的骨架文字(空数组 = 骨架没有多出任何东西)
 */
export function findExtraSkeletonText(sk: StandardSkeleton, sourceText: string): string[] {
  const srcNorm = normalizeText(sourceText);
  const extra: string[] = [];
  const check = (text: string) => {
    const n = normalizeText(text);
    if (!n) return;
    if (srcNorm.includes(n)) return;
    extra.push(text);
  };

  check(sk.docType);
  check(sk.caseTitle);
  sk.notice.forEach(check);
  sk.signLines.forEach(check);

  for (const p of sk.parties) {
    check(p.role);
    check(p.subType);
    p.subTypeLines.forEach(check);
    for (const l of p.lines) check(lineToText(l));
  }

  for (const s of sk.sections) {
    check(s.title);
    s.intro.forEach(check);
    for (const g of s.groups) {
      if (g.no) check(g.no + '.' + g.title);
      else check(g.title);
      for (const l of g.lines) check(lineToText(l));
    }
  }

  return extra;
}

/**
 * 判断目标字符串是不是某些**连续单元**的拼接。
 *
 * ⚠ 最多拼 4 个单元 —— 原文一行被拆成 5 个单元的情况没见过,
 *   放宽到 4 足够覆盖, 又不至于把判据松到「随便拼」。
 */
export function hasContiguousCover(units: string[], target: string, maxSpan = 4): boolean {
  for (let i = 0; i < units.length; i++) {
    let acc = '';
    for (let j = i; j < units.length && j - i < maxSpan; j++) {
      acc += units[j];
      if (acc.length > target.length) break;
      if (acc === target) return true;
    }
  }
  return false;
}

/**
 * 把一行切成「覆盖单元」—— 用于判定「这一行的每个部分都在骨架里」。
 *
 * ⚠ 切分规则: 按勾选框、以及长空格串切开。
 *   例: 「性别：男□    女□」→ ['性别：', '男', '女']
 *      「支付赔偿金                元」→ ['支付赔偿金', '元']
 *      「法定代表人 / 负责人： 统一社会信用代码：」→ ['法定代表人 / 负责人：', '统一社会信用代码：']
 */
export function splitForCoverage(line: string): string[] {
  const parts: string[] = [];
  const boxSplit = line.split(/(?=[^\s：:（）()、,，；;]{1,16}□)/);
  for (const seg of boxSplit) {
    if (!seg.trim()) continue;
    const spaceSplit = seg.split(/ {2,}/);
    for (const sp of spaceSplit) {
      const t = sp.trim();
      if (t) parts.push(t);
    }
  }
  return parts;
}

/**
 * 统计骨架里的勾选框总数(守卫用)。
 */
export function countBoxes(sk: StandardSkeleton): number {
  let n = 0;
  const scan = (tokens: LineToken[]) => {
    for (const t of tokens) if (t.kind === 'box') n++;
  };
  for (const p of sk.parties) for (const l of p.lines) for (const f of l.fields) scan(f.tokens);
  for (const s of sk.sections) {
    // ⚠⚠ **组标题里的框也要数**:
    //   行政类范例的诉讼请求项标题是「1. □确认不履行法定职责行为违法」,
    //   那个「□」是表格里的勾选列 —— 不数它, 成稿就少一个勾选位,
    //   而「原文框数 == 骨架框数」这条判据会假绿。
    for (const g of s.groups) {
      scan(g.titleTokens);
      for (const l of g.lines) for (const f of l.fields) scan(f.tokens);
    }
  }
  return n;
}

/**
 * 统计原文里的勾选框总数(守卫用)。
 */
export function countSourceBoxes(sourceText: string): number {
  return (String(sourceText ?? '').match(/□/g) || []).length;
}
