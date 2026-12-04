// =====================================================
// 要素式诉状 · 上传导入(把客户自己写的诉状抽成要素)
// =====================================================
//
// 这个文件干什么:
//   客户手里已经有一份自己写的诉状(Word/PDF/图片), 不想再从头填一遍表单。
//   → 上传 → 解析成文本 → AI 抽出要素 → 回填到现有要素表单 → 客户核对 → 出稿下载。
//
// ⚠ 为什么**只做"抽要素"不做"出稿"**:
//   出稿链路(脱敏 → 提示词 → LLM → docx → 存储 → 下载)已经存在且验过,
//   复用它 = 不引入第二套文书生成逻辑, 口径不会分叉。
//   所以本文件只负责「文本 → 要素」这一段, 以及把 LLM 的输出**洗干净**。
//
// ⚠ 三条硬纪律(都是"看着像小事, 出事就是法律文书出错"):
//   ① **不许编造**: 抽不到的要素就留空, 由客户自己补 —— 不能让模型"猜"出身份证号或金额。
//   ② **字段名不许自己造**: LLM 返回的 key 必须落在 schema 里, 否则丢弃。
//   ③ **枚举值不许瞎填**: radio/select 只能取 options 里的值, 否则丢弃并报出来。
//
// ⚠ 本文件刻意**不 import prisma / next** —— 纯函数, 守卫可以直接编译后 require 真跑。
// =====================================================

import type { TemplateField } from './data/legal-templates';

/** 模板清单(只给 LLM 看 essentials, 不给完整 promptTemplate —— 那是出稿时才用的) */
export type TemplateBrief = {
  slug: string;
  name: string;
  category: string;
  subCategory: string;
  description: string;
};

/** LLM 返回的抽取结果(原始, 未清洗) */
export type YaosuExtraction = {
  docType?: string;
  templateSlug?: string;
  templateReason?: string;
  confidence?: number;
  notes?: string;
  formData?: Record<string, unknown>;
};

/** 被丢弃的字段(要在界面上告诉客户"这一项我们没敢填") */
export type DroppedField = {
  key: string;
  value: string;
  reason: string;
};

export type SanitizeResult = {
  formData: Record<string, string>;
  dropped: DroppedField[];
};

/** 文本长度上限: 超过就截断(诉状正文一般 3000~8000 字, 留足余量) */
export const MAX_DOC_CHARS = 12000;

/** 各类型字段的文本上限(防模型吐超长内容把表单撑爆) */
const TEXT_MAX = 200;
const TEXTAREA_MAX = 4000;

// =====================================================
// 1. 文本归一
// =====================================================

/**
 * 把解析出来的原始文本整理成适合喂给模型的样子。
 *
 * ⚠ 要去掉的三样东西:
 *   ① 页码行(「- 1 -」「第 1 页」)—— 纯噪声;
 *   ② 大量空行(mammoth 常见)—— 会让模型误以为有结构;
 *   ③ 超长文本 —— 截断, 并在末尾留一行明确标记(免得模型以为原文到此为止就是全部)。
 */
export function normalizeDocText(raw: string): { text: string; truncated: boolean } {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n');

  // 页码行
  text = text.replace(/^\s*[-—–]?\s*\d{1,4}\s*[-—–]?\s*$/gm, '');
  text = text.replace(/^\s*第\s*\d{1,4}\s*页(\s*共\s*\d{1,4}\s*页)?\s*$/gm, '');

  // 压缩空行(最多留一个空行)
  text = text.replace(/\n{3,}/g, '\n\n');
  // 行尾空白
  text = text.split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n');
  text = text.trim();

  let truncated = false;
  if (text.length > MAX_DOC_CHARS) {
    text = text.slice(0, MAX_DOC_CHARS);
    truncated = true;
    text += '\n\n【原文过长, 此处已截断】';
  }
  return { text, truncated };
}

// =====================================================
// 2. 抽取提示词
// =====================================================

/** 要素字段清单(给模型看: key / label / 类型 / 可选值) */
export function describeFields(fields: TemplateField[]): string {
  return fields
    .map((f) => {
      const opts = (f.options || []).map((o) => o.value).join(' | ');
      const line = `- ${f.key}（${f.label}，${f.type}${f.required ? '，必填' : ''}）`;
      return opts ? `${line} 可选值：${opts}` : line;
    })
    .join('\n');
}

/** 模板清单(给模型挑模板用) */
export function describeTemplates(templates: TemplateBrief[]): string {
  return templates
    .map((t) => `- ${t.slug}｜${t.name}｜${t.category}/${t.subCategory}${t.description ? '｜' + t.description.slice(0, 40) : ''}`)
    .join('\n');
}

/**
 * 抽取提示词。
 *
 * ⚠ 提示词里写死的三条纪律, 都要在**代码层**再兜一遍(见 sanitizeExtractedFormData):
 *   · 只从原文抽, 抽不到留空;
 *   · radio/select 只能用给定可选值;
 *   · 不要输出 schema 之外的 key。
 *   —— 提示词不是防线, 只是让模型少犯错; 防线在清洗函数里。
 */
export function buildExtractionPrompt(
  docText: string,
  fields: TemplateField[],
  templates: TemplateBrief[],
): { system: string; user: string } {
  const system = [
    '你是一位资深中国执业律师助理, 负责把客户已经写好的法律文书, 拆解成「要素式诉状」表单的各个要素。',
    '',
    '硬性要求(必须全部遵守):',
    '1. 只输出一个 JSON 对象, 不要输出任何解释、前言、结语, 不要用 Markdown 代码块。',
    '2. **只从原文抽取**, 原文里没有的要素一律留空(不要写"未知""待补充"等占位文字, 直接不填这个 key)。',
    '3. **绝对不许编造**身份证号、手机号、金额、日期、法院名称 —— 抽不到就空着。',
    '4. radio/select 类型的字段, 值只能取下面"可选值"里列出的字面量, 其它一律不要填。',
    '5. 只使用下面"要素字段"里列出的 key, 不要自造 key。',
    '6. 日期一律写成 YYYY-MM-DD; 金额一律写成纯数字(不带逗号、不带"元")。',
    '7. 诉讼请求/事实与理由/证据清单这三项, 按原文要点**摘录整理**成条目式文字, 不要改写事实、不要补充原文没有的内容。',
    '8. templateSlug 必须从下面"模板清单"里选一个; 判断依据是文书的争议类型与诉讼请求性质。',
    '',
    '输出 JSON 结构:',
    '{"docType":"文书类型","templateSlug":"模板 slug","templateReason":"选它的理由(一句话)","confidence":0~1,"notes":"给客户的一句话提醒(可选)","formData":{"字段key":"字段值"}}',
  ].join('\n');

  const user = [
    '【要素字段】',
    describeFields(fields),
    '',
    '【模板清单】',
    describeTemplates(templates),
    '',
    '【客户上传的诉状原文】',
    docText,
  ].join('\n');

  return { system, user };
}

// =====================================================
// 3. LLM 输出解析(容错)
// =====================================================

/**
 * 解析 LLM 返回的 JSON。
 *
 * ⚠ 为什么不能直接 JSON.parse:
 *   模型经常(虽然被要求不要)加 ```json 围栏, 或者前后带一句"好的, 抽取结果如下:"。
 *   直接 parse 就会整条失败 —— 用户看到的是"解析失败", 而其实内容就在里面。
 *   所以这里做三层容错: 去围栏 → 截取第一个 {...} → parse。
 */
export function parseExtractionJson(raw: string): {
  ok: boolean;
  value?: YaosuExtraction;
  error?: string;
} {
  let text = String(raw ?? '').trim();
  if (!text) return { ok: false, error: '模型没有返回内容' };

  // ① 去 Markdown 围栏
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();

  // ② 截取第一个 {...} -balanced 扫描(不能简单取第一个 { 到最后一个 },
  //    因为末尾可能跟着一句说明文字)
  const start = text.indexOf('{');
  if (start < 0) return { ok: false, error: '模型返回的内容里没有 JSON 对象' };
  let depth = 0;
  let inStr = false;
  let esc = false;
  let end = -1;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (c === '\\') {
      esc = true;
      continue;
    }
    if (c === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) return { ok: false, error: '模型返回的 JSON 不完整' };

  const jsonText = text.slice(start, end + 1);
  try {
    const parsed = JSON.parse(jsonText) as YaosuExtraction;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: '模型返回的不是对象' };
    }
    return { ok: true, value: parsed };
  } catch (e) {
    return { ok: false, error: '模型返回的 JSON 解析失败: ' + String((e as Error)?.message ?? e).slice(0, 120) };
  }
}

// =====================================================
// 4. 要素清洗(防线在这一层)
// =====================================================

/** 日期归一: 2024年1月5日 / 2024.1.5 / 2024/1/5 / 2024-01-05 → 2024-01-05 */
export function normalizeDateValue(raw: string): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const m = s.match(/(\d{4})\s*[年.\-\/]\s*(\d{1,2})\s*[月.\-\/]\s*(\d{1,2})/);
  if (!m) return '';
  const y = m[1];
  const mo = String(m[2]).padStart(2, '0');
  const d = String(m[3]).padStart(2, '0');
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  return `${y}-${mo}-${d}`;
}

/**
 * 金额归一: "12,345.60元" → "12345.6"
 *
 * ⚠⚠ 只认**纯数字**(可带小数), 带「万/亿/千」的一律**拒绝**:
 *   诉状里写「12.5万元」很常见, 而表单这个字段的单位是**元**。
 *   如果照抄成 12.5, 金额就差 10000 倍 —— 客户拿到的诉状会写错金额,
 *   那是要出事的。宁可这一项留空(界面上标「需您补充」), 也不能给一个错数量级的数。
 */
export function normalizeMoneyValue(raw: string): string {
  const s = String(raw ?? '').replace(/[,，\s]/g, '').replace(/[元圆人民币]/g, '');
  if (!s) return '';
  // 带量词(万/亿/千/百)或科学计数法 → 拒绝
  if (/[万亿千百kKwWmM]/.test(s)) return '';
  if (!/^-?\d+(\.\d+)?$/.test(s)) return '';
  const n = Number(s);
  if (!Number.isFinite(n)) return '';
  return String(n);
}

/**
 * 清洗 LLM 抽出来的要素:
 *   · schema 之外的 key → 丢弃(模型自造字段一律不信)
 *   · radio/select 不在可选值里 → 丢弃(不能让界面出现一个非法选项)
 *   · 日期/金额 → 归一格式
 *   · 文本 → 去空白、限长
 *   · 值为空 → 不写进 formData(界面据此提示"这一项没抽到")
 */
export function sanitizeExtractedFormData(
  extracted: Record<string, unknown> | undefined,
  fields: TemplateField[],
): SanitizeResult {
  const formData: Record<string, string> = {};
  const dropped: DroppedField[] = [];
  if (!extracted || typeof extracted !== 'object') return { formData, dropped };

  const byKey = new Map(fields.map((f) => [f.key, f]));

  for (const [key, rawValue] of Object.entries(extracted)) {
    const field = byKey.get(key);
    if (!field) {
      dropped.push({ key, value: stringify(rawValue), reason: '不在要素字段清单里(模型自造字段)' });
      continue;
    }
    let value = stringify(rawValue).trim();
    if (!value) continue;

    if (field.type === 'radio' || field.type === 'select') {
      const allowed = (field.options || []).map((o) => o.value);
      if (!allowed.includes(value)) {
        dropped.push({
          key,
          value,
          reason: `不在可选值里(允许: ${allowed.join(' / ') || '无'})`,
        });
        continue;
      }
    } else if (field.type === 'date') {
      const d = normalizeDateValue(value);
      if (!d) {
        dropped.push({ key, value, reason: '日期格式无法识别' });
        continue;
      }
      value = d;
    } else if (field.type === 'money' || field.type === 'number') {
      const m = normalizeMoneyValue(value);
      if (!m) {
        dropped.push({
          key,
          value,
          reason: '不是有效数字(带「万/亿」单位或认不出), 请人工确认金额',
        });
        continue;
      }
      value = m;
    } else if (field.type === 'textarea') {
      if (value.length > TEXTAREA_MAX) value = value.slice(0, TEXTAREA_MAX);
    } else {
      if (value.length > TEXT_MAX) value = value.slice(0, TEXT_MAX);
    }

    formData[key] = value;
  }

  return { formData, dropped };
}

function stringify(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => stringify(x)).filter(Boolean).join('；');
  try {
    return JSON.stringify(v);
  } catch {
    return '';
  }
}

// =====================================================
// 5. 必填缺失 / 模板解析
// =====================================================

/** 必填但没抽到的字段 key 列表(界面要提示客户"这几项还得您自己填") */
export function collectMissingRequired(
  formData: Record<string, string>,
  fields: TemplateField[],
): string[] {
  return fields
    .filter((f) => f.required && !String(formData[f.key] ?? '').trim())
    .map((f) => f.key);
}

/** 模板 slug 必须真实存在(模型可能编一个 slug) */
export function resolveTemplate(
  templates: TemplateBrief[],
  slug: string | undefined,
): TemplateBrief | null {
  if (!slug) return null;
  const hit = templates.find((t) => t.slug === slug);
  return hit ?? null;
}

/** confidence 归一到 0~1 */
export function normalizeConfidence(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}
