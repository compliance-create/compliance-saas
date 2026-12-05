// =====================================================
// 要素式诉状 · 接地校验 (2026-12-05, 第二十九版)
// =====================================================
//
// 这个文件干什么:
//   检查 AI 填进栏目的内容里的**数字/金额/日期**, 是否真的出现在用户原文里。
//   不出现 → 整条丢弃。
//
// ⚠⚠ 为什么必须有这一层:
//   LLM 会在「润色」时顺手改数字 —— 把 2000 元写成 20000 元,
//   把「2026年6月14日」写成「2026年6月1日」。
//   金额写错 = 诉状写错 = 客户败诉。**这不是能靠提示词解决的风险。**
//   → 提示词只是「让模型少犯错」, 校验函数才是「拦住错误」。
//     两层都要有, 且**校验层必须在服务端**。
//
// ⚠ 本文件刻意**不 import prisma / next** —— 纯函数, 守卫可以编译后 require 真跑。
// =====================================================

/**
 * 从一段文字里抽出「所有数字类片段」。
 *
 * ⚠ 抽的种类:
 *   · 金额: 「2000元」「1,2000.50 元」「￥2000」
 *   · 日期: 「2026年6月14日」「2026-06-14」「2026.6.14」
 *   · 百分比: 「5%」「5％」
 *   · 纯数字: 「2000」
 *
 * @returns 归一化后的数字片段数组(归一化 = 去掉千分位逗号与空白)
 */
export function extractNumbers(text: string): string[] {
  const s = String(text ?? '');
  const out: string[] = [];

  // 日期(优先抽, 否则会被下面的纯数字规则拆散)
  const dateRe = /(\d{4})\s*[年.\-/]\s*(\d{1,2})\s*[月.\-/]\s*(\d{1,2})\s*日?/g;
  let m: RegExpExecArray | null;
  while ((m = dateRe.exec(s)) !== null) {
    out.push(`date:${m[1]}-${pad(m[2])}-${pad(m[3])}`);
  }

  // 金额(带单位的先抽, 免得单位与数字被分开)
  // ⚠⚠ **必须能匹配「不带货币符号的金额」**:
  //   「2000 元」「3 万元」「5 块」都是常见写法。
  //   只认「￥/¥」的话, 「3 万元」会被当成裸数字「3」——
  //   而用户原文里只要出现过任何「3」(比如「3 日后开庭」)就放行了,
  //   金额差 10000 倍且完全查不出来。
  //   → 「万元」先于「元」匹配(正则 alternation 是从左到右试的)。
  const moneyRe = /(\d[\d,]*(?:\.\d+)?)\s*(万元|元|块)/g;
  while ((m = moneyRe.exec(s)) !== null) {
    out.push(`money:${normalizeAmount(m[1], m[2])}`);
  }
  // 带货币符号的(单位可能不写)
  const yuanRe = /(?:￥|¥)\s*(\d[\d,]*(?:\.\d+)?)\s*(万元|元|块)?/g;
  while ((m = yuanRe.exec(s)) !== null) {
    out.push(`money:${normalizeAmount(m[1], m[2])}`);
  }

  // 百分比
  const pctRe = /(\d+(?:\.\d+)?)\s*[%％]/g;
  while ((m = pctRe.exec(s)) !== null) {
    out.push(`pct:${m[1]}`);
  }

  // 裸数字(去掉已被上面抽走的部分, 避免重复)
  const rest = s.replace(dateRe, ' ').replace(moneyRe, ' ').replace(yuanRe, ' ').replace(pctRe, ' ');
  const numRe = /\d[\d,]*(?:\.\d+)?/g;
  while ((m = numRe.exec(rest)) !== null) {
    const raw = m[0];
    if (raw.includes(',')) {
      out.push(`money:${normalizeAmount(raw, undefined)}`);
    } else {
      out.push(`num:${raw}`);
    }
  }

  return out;
}

/** 补零: 6 → 06 */
function pad(s: string): string {
  return s.length >= 2 ? s : '0' + s;
}

/**
 * 金额归一化。
 *
 * ⚠⚠ 「万」「亿」必须**拒绝** —— 字段单位是「元」,
 *   模型输出「3万」而用户说的是「30000」时, 差 10000 倍。
 *   → 归一化成以「元」为单位的字符串, 带单位标记, 便于比对。
 */
function normalizeAmount(raw: string, unit: string | undefined): string {
  const n = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(n)) return raw.replace(/,/g, '');
  let v = n;
  let u = unit === undefined ? '' : unit;
  if (u === '万元') {
    v = n * 10000;
    u = '元';
  }
  // 「块」也是元
  if (u === '块') u = '元';
  return `${v}${u}`;
}

/**
 * 判断一段内容里的所有数字是否都能在「依据文本」里找到。
 *
 * ⚠ 比对时**双向归一**: 两边都抽数字, 再比数字集合。
 *   这样「2000元」与「￥2000」能对上; 「2000」与「2000元」也能对上
 *   (金额类不比单位, 只比数值)。
 *
 * @param content    待校验的内容
 * @param sourceText 依据文本(用户的原始诉状 / 表单值)
 * @returns 违规的数字片段列表(空 = 通过)
 */
export function findUnsupportedNumbers(content: string, sourceText: string): string[] {
  const src = new Set(extractNumbers(sourceText));
  // 依据文本里出现的「纯数字」也要能匹配「带单位的金额」
  const srcRaw = new Set(
    extractNumbers(sourceText).map((x) => x.replace(/^money:/, 'num:').replace(/^num:/, 'num:')),
  );

  const bad: string[] = [];
  for (const item of extractNumbers(content)) {
    const kind = item.slice(0, item.indexOf(':'));
    const value = item.slice(item.indexOf(':') + 1);
    if (kind === 'money') {
      const numeric = value.replace(/元$/, '');
      if (src.has(item)) continue;
      if (src.has('money:' + numeric)) continue;
      if (srcRaw.has('num:' + numeric)) continue;
      // 依据里若写的是「3万」而内容写「30000」→ 也算对上(已归一)
      bad.push(item);
      continue;
    }
    if (src.has(item)) continue;
    if (kind === 'num' && srcRaw.has(item)) continue;
    // 日期容错: 「2026年6月14日」vs「2026-06-14」已由 extractNumbers 归一
    bad.push(item);
  }
  return bad;
}

/**
 * 校验一个 AI 填充值是否接地。
 *
 * @returns 通过时返回 null; 不通过返回原因
 */
export function checkGrounded(content: string, sourceText: string): string | null {
  const trimmed = String(content ?? '').trim();
  if (!trimmed) return null;
  const bad = findUnsupportedNumbers(trimmed, sourceText);
  if (bad.length > 0) {
    return `内容里的数字在用户原文中找不到: ${bad.join('、')}`;
  }
  return null;
}

/**
 * 批量校验 AI 填充结果, 剔除不通过项。
 *
 * @param values    栏位 id → 内容
 * @param sourceText 依据文本
 * @returns 通过的项 + 被剔除的项(带原因)
 */
export function groundValues(
  values: Record<string, string>,
  sourceText: string,
): { kept: Record<string, string>; dropped: { key: string; reason: string }[] } {
  const kept: Record<string, string> = {};
  const dropped: { key: string; reason: string }[] = [];
  for (const [key, value] of Object.entries(values)) {
    const reason = checkGrounded(value, sourceText);
    if (reason) {
      dropped.push({ key, reason });
      continue;
    }
    kept[key] = value;
  }
  return { kept, dropped };
}
