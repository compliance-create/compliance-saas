// =====================================================
// 个人信息脱敏 (pii-mask.ts)
// =====================================================
// 背景 (2026-11-19 安全整改):
//   要素式诉状等文书起草原来把**表单里的全部字段原样拼进提示词**再发给第三方大模型,
//   其中包含身份证号、手机号、住所地、统一社会信用代码 —— 属于《个人信息保护法》
//   意义上的个人信息, 而且是**发给平台之外的第三方**。
//
// 这里采取的方案是「发出去时脱敏, 回来时还原」:
//   1. 拼提示词前把 PII 换成占位符(【原告证件号】这种),
//      大模型收到的是占位符, **看不到真实号码**;
//   2. 大模型把占位符抄回文书正文后, 再在本地把占位符还原成真实值。
//   → 第三方模型永远拿不到身份标识, 而用户拿到的文书又是完整可用的。
//
// 占位符为什么用【】:
//   中文法律文书里【】是最常见的待补标记, 大模型基本原样抄写;
//   万一没抄回来, 用户看到的是「【原告证件号】」这种**明确的待补项**,
//   而不是被改坏的真号码 —— 错了能看见, 比悄悄错掉好。
// =====================================================

/** 一次脱敏产生的占位符 → 原值 的对应关系 */
export type MaskEntry = { token: string; original: string };

export type MaskResult = {
  masked: string;
  entries: MaskEntry[];
};

/** 按表单字段名判断该字段是不是个人身份信息 */
const KEY_RULES: { re: RegExp; label: string }[] = [
  { re: /credit|uscc|social.?code|taxpayer/i, label: '统一社会信用代码' },
  { re: /(^|_)(id|idcard|id_no|id_number|cert|certificate|identity)(_|$)/i, label: '证件号' },
  { re: /bank|account|账号|bankcard/i, label: '银行账号' },
  { re: /phone|mobile|tel|电话|手机/i, label: '联系电话' },
  { re: /email|mail|邮箱/i, label: '电子邮箱' },
  { re: /address|addr|domicile|住址|住所|地址/i, label: '住所地' },
];

/** 由字段名推出中文标签(用于占位符文本) */
export function piiLabelForKey(key: string): string | null {
  for (const r of KEY_RULES) {
    if (r.re.test(key)) return r.label;
  }
  return null;
}

/** 由字段名推出「谁」的标签(原告 / 被告 / 第三人 / 通用) */
function partyLabelForKey(key: string): string {
  if (/plaintiff|原告/i.test(key)) return '原告';
  if (/defendant|被告/i.test(key)) return '被告';
  if (/third_party|第三人/i.test(key)) return '第三人';
  if (/claimant|申请人|上诉|被上诉/i.test(key)) return '当事人';
  return '';
}

// ---- 自由文本里的通用 PII 识别 ----
// 注意: 下面这几个是 /g 正则, 只用于 replace。
// 做「是否命中」的判断时必须用同文件末尾的 NON_GLOBAL 副本 ——
// 全局正则带 lastIndex 状态, 用 .test() 连续调用会隔一次返回 false。
const RE_ID_18 = /\b\d{17}[\dXx]\b/g;
const RE_ID_15 = /\b\d{15}\b/g;
const RE_BANK = /\b\d{16}\b|\b\d{17}\b|\b\d{19}\b/g;
const RE_PHONE = /\b1[3-9]\d{9}\b/g;
const RE_EMAIL = /\b[\w.+-]+@[\w-]+\.[\w.-]{2,}\b/g;

const FREE_TEXT_RULES: { re: RegExp; label: string }[] = [
  { re: RE_ID_18, label: '证件号' },
  { re: RE_ID_15, label: '证件号' },
  { re: RE_BANK, label: '银行账号' },
  { re: RE_PHONE, label: '手机号' },
  { re: RE_EMAIL, label: '电子邮箱' },
];

/** 单类个人信息的类别名(与 FREE_TEXT_RULES 的 label 一一对应) */
export type PIIKind = '证件号' | '手机号' | '电子邮箱' | '银行账号';

/**
 * 检测一段文本里命中了哪几类个人信息、各多少处 —— **只检测, 不改动**。
 *
 * ⚠ 为什么必须和 scrubFreeText 共用同一张 FREE_TEXT_RULES:
 *   「检测说干净了」与「脱敏真的把它换掉了」必须是**同一套规则**。
 *   两处各写一份正则, 早晚漂移 —— 漂移之后的后果不是"误报", 是
 *   **脱敏漏掉了而检测说没有** —— 那等于守卫在骗自己。
 *   所以这里不新增任何规则, 只把同一张表用另一种方式读一遍。
 *
 * ⚠ 这是**形态级**检测(号码长得像不像), 不是语义级(它是不是真号码)。
 *   分段书写("110101 19900101 1234")、带字母的港澳证件号等形态**扫不出来**。
 *   这一点必须如实说明, 不能把形态级检测说成"绝对不含个人信息"。
 */
export function detectPII(input: string): { kind: PIIKind; count: number }[] {
  const s = String(input ?? '');
  const out: { kind: PIIKind; count: number }[] = [];
  for (const rule of FREE_TEXT_RULES) {
    rule.re.lastIndex = 0;
    const hits = s.match(rule.re);
    rule.re.lastIndex = 0;
    if (hits && hits.length > 0) out.push({ kind: rule.label as PIIKind, count: hits.length });
  }
  return out;
}

/**
 * 脱敏一段自由文本(案情描述、事实与理由、证据清单等)。
 * 命中一处就换一个**唯一**占位符, 便于精确还原。
 */
export function scrubFreeText(input: string): MaskResult {
  let text = String(input ?? '');
  const entries: MaskEntry[] = [];
  const counters = new Map<string, number>();

  for (const rule of FREE_TEXT_RULES) {
    rule.re.lastIndex = 0;
    text = text.replace(rule.re, (match) => {
      const n = (counters.get(rule.label) ?? 0) + 1;
      counters.set(rule.label, n);
      const token = `【${rule.label}${n}】`;
      entries.push({ token, original: match });
      return token;
    });
  }
  return { masked: text, entries };
}

/**
 * 用脱敏后的值替换提示词里的占位符。
 * @returns prompt 与占位符对照表
 */
export function buildMaskedPrompt(
  promptTemplate: string,
  formData: Record<string, unknown>,
): { prompt: string; entries: MaskEntry[] } {
  let prompt = String(promptTemplate ?? '');
  const entries: MaskEntry[] = [];
  const counter = new Map<string, number>();

  for (const [key, value] of Object.entries(formData ?? {})) {
    const raw = value === null || value === undefined ? '' : String(value);
    if (!raw) continue;

    const label = piiLabelForKey(key);
    let replacement: string;
    if (label) {
      const party = partyLabelForKey(key);
      const n = (counter.get(label) ?? 0) + 1;
      counter.set(label, n);
      const token = party ? `【${party}${label}】` : `【${label}${n}】`;
      entries.push({ token, original: raw });
      replacement = token;
    } else {
      const scrubbed = scrubFreeText(raw);
      entries.push(...scrubbed.entries);
      replacement = scrubbed.masked;
    }

    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    prompt = prompt.replace(new RegExp(`\\{\\{${escaped}\\}\\}`, 'g'), replacement);
  }

  // 清理用户没填的字段
  prompt = prompt.replace(/\{\{[a-zA-Z0-9_]+\}\}/g, '(未填写)');
  return { prompt, entries };
}

/**
 * 把占位符还原成真实值。
 * @returns 还原后的文本 + 没能还原的占位符列表
 */
export function restoreMaskedValues(
  text: string,
  entries: MaskEntry[],
): { text: string; unrestored: string[] } {
  let out = String(text ?? '');
  const unrestored: string[] = [];
  for (const e of entries) {
    if (!out.includes(e.token)) {
      unrestored.push(e.token);
      continue;
    }
    out = out.split(e.token).join(e.original);
  }
  return { text: out, unrestored };
}

/**
 * 递归地把占位符还原到对象/数组的每一个字符串字段里。
 * 比「先 JSON.stringify 再替换」安全 —— 直接在字符串上替换,
 * 不会把原值里的引号/反斜杠写坏 JSON 结构。
 */
export function restoreMaskedValuesDeep<T>(value: T, entries: MaskEntry[]): T {
  if (!entries.length) return value;
  if (typeof value === 'string') {
    return restoreMaskedValues(value, entries).text as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => restoreMaskedValuesDeep(v, entries)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = restoreMaskedValuesDeep(v, entries);
    }
    return out as unknown as T;
  }
  return value;
}

// ---- 自检用的非全局副本(见上面的 lastIndex 说明) ----
const PII_PROBE_RE = [
  /\b\d{17}[\dXx]\b/,
  /\b\d{15}\b/,
  /\b1[3-9]\d{9}\b/,
  /\b[\w.+-]+@[\w-]+\.[\w.-]{2,}\b/,
  /\b\d{16}\b|\b\d{17}\b|\b\d{19}\b/,
];

/** 判断一段文本里是否还残留 PII(用于自检与测试) */
export function containsLikelyPII(text: string): boolean {
  const s = String(text ?? '');
  return PII_PROBE_RE.some((re) => re.test(s));
}
