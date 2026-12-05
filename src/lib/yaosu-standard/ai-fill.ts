// =====================================================
// 要素式诉状 · AI 逐格填充 (2026-12-05, 第二十九版)
// =====================================================
//
// 这个文件干什么:
//   ① 把骨架里的**待填格**列成清单(带 id、标签、上下文);
//   ② 构造提示词, 让 LLM 逐格填写;
//   ③ 解析 LLM 的 JSON 输出;
//   ④ 接地校验(数字/金额/日期必须在用户原文里出现), 不过关的丢弃。
//
// ⚠⚠ 三条纪律:
//   ① **不许编造**: 抽不到就留空(骨架里本来就是空填写线)。
//   ② **接地校验**: 见 grounding.ts —— 数字必须在原文出现, 否则整条丢弃。
//   ③ **只填格子**: LLM 只许输出「某个格填什么」, 不许产出栏目、改栏目、
//      加栏目。版式由代码从范例原文抽出来, LLM 一插手就完了。
//
// ⚠ 本文件刻意**不 import prisma / next** —— 纯函数, 守卫可以编译后 require 真跑。
// =====================================================

import { fieldIdOf } from './fill';
import { groundValues } from './grounding';
import type { StandardField, StandardLine, StandardSkeleton } from './types';

/**
 * 一个待填格。
 */
export type FillSlot = {
  /** 稳定 id(回填时用它定位) */
  id: string;
  /** 栏位标签(如「支付赔偿金」「合同主体」） */
  label: string;
  /** 所属编号项的标题(如「1. 给付价款（元）」) */
  groupTitle: string;
  /** 所属章节(如「事实与理由」） */
  sectionTitle: string;
  /** 这一格该填什么(给模型看) */
  hint: string;
};

/**
 * 列出骨架里所有**待填格**。
 *
 * ⚠ 判定「待填格」:
 *   · 当事人栏: 空的文本栏位(姓名、身份证号、住址……)
 *   · 编号项: 空的文本栏位(金额、日期、说明)
 *   · 勾选框**不算**待填格 —— 勾选是二选一, 让模型选容易乱,
 *     勾选项宁可留空让用户自己勾(标准范例本来就是这样)。
 *
 * ⚠ 为什么编号项的格要给「上下文」:
 *   例「第 4 项 合同约定的价格及支付方式」下的「单价 ____ 元」——
 *   光看「单价」模型不知道该填什么, 要把所属编号项标题一起给它。
 */
export function listFillSlots(skeleton: StandardSkeleton): FillSlot[] {
  const slots: FillSlot[] = [];

  skeleton.parties.forEach((party, partyIndex) => {
    let lineIndex = 0;
    for (const line of party.lines) {
      for (let fi = 0; fi < line.fields.length; fi++) {
        const field = line.fields[fi];
        if (!isFillableField(field)) continue;
        slots.push({
          id: fieldIdOf(`p${partyIndex}`, lineIndex, fi),
          label: field.label,
          groupTitle: `${party.role}${party.subType}`,
          sectionTitle: '当事人信息',
          hint: field.label,
        });
      }
      lineIndex++;
    }
  });

  // ⚠ 章节号必须与 fill.ts 的**完全一致**(那边也不跳过任何章节)
  skeleton.sections.forEach((section, sectionIndex) => {
    let lineIndex = 0;
    for (const group of section.groups) {
      for (let fi = 0; fi < group.lines.length; fi++) {
        const line = group.lines[fi];
        for (let fj = 0; fj < line.fields.length; fj++) {
          const field = line.fields[fj];
          if (!isFillableField(field)) continue;
          slots.push({
            id: fieldIdOf(`s${sectionIndex}`, lineIndex, fj),
            label: field.label,
            groupTitle: group.no ? `${group.no}. ${group.title}` : group.title,
            sectionTitle: section.title,
            hint: field.label || group.title,
          });
        }
        lineIndex++;
      }
    }
  });

  return slots;
}

/**
 * 判断一个栏位是不是「可以填文字的待填格」。
 *
 * ⚠ 只认: **真的有空白填写位**的文本栏位。
 *   · 有框的(choice)→ 不填
 *   · 没有 blank token 的 → 不填
 *     (标签已经在 token 里了, 例如「姓名：」只有一个 literal token,
 *      表格单元格的空白在 mammoth 提取时丢了 —— 那一格没有可填的位置,
 *      硬填就是把内容贴到标签后面, 变成「姓名：王越」这种没对齐的版式。
 *      当事人栏的「姓名」等字段由 28 要素**确定性**回填, 不走这里。)
 */
export function isFillableField(field: StandardField): boolean {
  if (field.control === 'choice') return false;
  return field.tokens.some((t) => t.kind === 'blank');
}

/**
 * 构造提示词。
 *
 * ⚠ 提示词里写死的纪律, 都要在**代码层**再兜一遍:
 *   · 只输出 JSON, 不要解释
 *   · 只填给出的 id, 不要自造 id
 *   · 抽不到就**不输出这个 id**(而不是输出空串或「未知」)
 *   · 数字必须来自原文
 *   —— 提示词不是防线, 只是让模型少犯错; 防线在 grounding.ts。
 */
export function buildFillPrompt(
  slots: FillSlot[],
  sourceText: string,
  maxSlots = 80,
): { system: string; user: string } {
  const list = slots.slice(0, maxSlots);
  const slotLines = list
    .map(
      (s) =>
        `- id=${s.id} | 章节=${s.sectionTitle} | 栏目=${s.groupTitle} | 要填=${s.label}`,
    )
    .join('\n');

  const system = [
    '你是一位资深中国执业律师助理, 正在把一份已经写好的民事诉状, 填进「最高人民法院要素式诉状标准范例」的表格里。',
    '',
    '硬性要求(必须全部遵守):',
    '1. 只输出一个 JSON 对象, 不要输出任何解释、前言、结语, 不要用 Markdown 代码块。',
    '2. JSON 形如 {"<id>": "<填入的内容>"}。',
    '3. **只使用下面列出的 id**, 不要自造 id、不要输出清单之外的 id。',
    '4. **只从原文抽取**。原文里没有的内容, **不要输出这个 id** —— 留空比编造好。',
    '5. **绝对不许编造或改写数字**: 金额、日期、数量、比例、条款号, 必须与原文完全一致。',
    '   原文写「2000元」就写「2000元」, 原文写「2026年6月14日」就写「2026年6月14日」。',
    '6. 内容要简洁, 是**填表格格子**用的, 不要写成段落、不要加标题、不要加「根据法律规定」这类话。',
    '7. 事实性的描述要忠于原文, 不要替客户加理由、加法条引用。',
    '8. 日期一律写成 YYYY-MM-DD; 金额写成纯数字(不带「元」, 除非原文里格子后面就有「元」字)。',
    '9. 一次最多填 ' + list.length + ' 个格子。填不满没关系, 但不要为了填满而编。',
  ].join('\n');

  const user = [
    '【待填格子清单】',
    slotLines,
    '',
    '【用户原文】',
    sourceText.slice(0, 12000),
    '',
    '【输出】',
    '只输出 JSON 对象。',
  ].join('\n');

  return { system, user };
}

/**
 * 解析 LLM 的输出并做接地校验。
 *
 * ⚠ LLM 可能返回:
 *   · 带 Markdown 代码块的 JSON → 要剥掉
 *   · 数组 → 只取对象
 *   · 非法 JSON → 一条都不留(宁可全空)
 *
 * @param llmText    LLM 的原始输出
 * @param slotIds    允许出现的 id 集合(不在里面的直接丢)
 * @param sourceText 依据文本(接地校验用)
 */
export function parseAndGroundFill(
  llmText: string,
  slotIds: string[],
  sourceText: string,
): { values: Record<string, string>; dropped: { key: string; reason: string }[] } {
  const allowed = new Set(slotIds);
  const dropped: { key: string; reason: string }[] = [];

  const raw = String(llmText ?? '').trim();
  let obj: unknown = null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    obj = JSON.parse(candidate);
  } catch {
    try {
      // 再试一次: 截取最外层大括号
      const i = candidate.indexOf('{');
      const j = candidate.lastIndexOf('}');
      if (i >= 0 && j > i) obj = JSON.parse(candidate.slice(i, j + 1));
    } catch {
      obj = null;
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    dropped.push({ key: '*', reason: 'AI 返回的不是 JSON 对象, 整条丢弃' });
    return { values: {}, dropped };
  }

  // 只保留允许的 id
  const picked: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (!allowed.has(k)) {
      dropped.push({ key: k, reason: 'id 不在待填清单里, 丢弃' });
      continue;
    }
    const text = typeof v === 'string' ? v : v == null ? '' : String(v);
    if (!text.trim()) {
      dropped.push({ key: k, reason: 'AI 返回了空内容' });
      continue;
    }
    picked[k] = text.trim();
  }

  // 接地校验
  const grounded = groundValues(picked, sourceText);
  for (const d of grounded.dropped) dropped.push({ key: d.key, reason: d.reason });
  return { values: grounded.kept, dropped };
}
