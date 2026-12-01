// =====================================================
// 合同审阅 · 后台法条依据注入
// =====================================================
// 背景 (2026-10-16):
//   用户反馈「争议解决条款应当明确采用仲裁或者诉讼的方式,
//   如果按照诉讼方式应当明确有利于付费客户的管辖法院」。
//   根因不是模型不知道法, 而是**审阅提示词里根本没喂法条** ——
//   后台 `contract-items.ts` 第九章「争议解决与管辖」躺着 10 条带条号的依据
//   (仲裁条款 / 协议管辖 / 仲裁 vs 诉讼 / 专属管辖 ...),
//   但合同审阅走的是另一条 prompt, 完全没用到它们。
//
//   这里把后台审核清单里对应章节的条目抽出来, 拼成「权威依据」块塞进 prompt,
//   并要求 AI 在争议解决类风险上**逐条对齐这些依据**, 不得自行编造条号。
//
// 为什么从数据文件抽而不是写死字符串:
//   法条库改了(修正条号、增删条目), 这里自动跟着变, 不会出现
//   「后台写第35条、提示词里还写第34条」的两套说法。
// =====================================================
import { contractItems } from './data/contract-items';
import type { ChecklistItemSeed } from './modules/base';
import { normalizeArticle } from './law-registry';

/** 从后台审核清单里按章节取条目 */
function byChapter(chapter: string): ChecklistItemSeed[] {
  return contractItems
    .filter((i) => i.chapter === chapter)
    .sort((a, b) => a.orderIndex - b.orderIndex);
}

/**
 * 这条依据里到底有没有**可解析的条号**。
 *
 * ⚠ 为什么必须有这个判断 (2026-12-01):
 *   第九章第 7 项「仲裁 vs 诉讼」的 legalBasis 是 `仲裁法 相关司法解释` ——
 *   **没有条号**。而下面 DISPUTE_RESOLUTION_RULES 第 5 条要求模型
 *   「原样摘录上面依据里的条号」。上游没给条号, 模型只能自己编 ——
 *   编出来的条号会以"法律依据"的名义印在客户报告里。
 *   所以: 上游没给的条号, 必须**显式告诉模型"这里没有条号"**,
 *   而不是让规则去逼它编一个。
 */
function hasArticle(basis: string): boolean {
  for (const seg of (basis ?? '').split(/[;；]/)) {
    const s = seg.trim();
    if (!s) continue;
    const m = s.match(/第[^条]*条/);
    if (!m) continue;
    if (normalizeArticle(m[0]).length) return true;
  }
  return false;
}

/** 依据块里给模型的显式提示 —— 没有条号的依据必须带上它 */
export const NO_ARTICLE_MARK = '（未指定条号, 不得自行补写条号）';

/** 把后台条目渲染成给 LLM 看的依据块 */
function render(items: ChecklistItemSeed[]): string {
  return items
    .map((i) => {
      const bases = (i.legalBasis ?? [])
        .map((b) => (hasArticle(b) ? b : `${b} ${NO_ARTICLE_MARK}`))
        .join('; ');
      return `- ${i.title}: ${i.keyPoints}\n  依据: ${bases}`;
    })
    .join('\n');
}

/**
 * 争议解决与管辖的权威依据块
 * 用于强制 AI 明确「仲裁 or 诉讼」二选一, 并在选诉讼时给出对我方有利的法院
 */
export function disputeResolutionBasis(): string {
  const items = byChapter('9');
  const chapterTitle = items[0]?.chapterTitle ?? '争议解决与管辖';
  return `【后台法条依据 · ${chapterTitle}】\n${render(items)}`;
}

/** 全部可用的章节依据(按章节分组), 用于「legalBasis 必须摘自本清单」的约束 */
export function allChapterBases(): string {
  const groups = new Map<string, ChecklistItemSeed[]>();
  for (const i of contractItems) {
    const arr = groups.get(i.chapter) ?? [];
    arr.push(i);
    groups.set(i.chapter, arr);
  }
  return [...groups.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([ch, items]) => {
      const sorted = [...items].sort((a, b) => a.orderIndex - b.orderIndex);
      return `## ${sorted[0].chapterTitle}\n${render(sorted)}`;
    })
    .join('\n\n');
}

/**
 * 争议解决条款的写作规则
 *
 * 「有利于付费客户」的判定标准, 必须写死, 否则模型会随机站队:
 *   - 上传合同的那一方 = 付费客户 = 我方, 通常是甲方;
 *   - 协议管辖只能在与争议有实际联系的地点里选(民诉法第35条);
 *   - 原告住所地 / 合同签订地 / 合同履行地 都满足「实际联系」,
 *     其中**原告住所地对我方最有利** —— 被告要把应诉拉到我家门口,
 *     且我方住所地通常就是合同签订地与履行地, 三重连接点最稳。
 */
export const DISPUTE_RESOLUTION_RULES = `【争议解决条款 · 强制写作规则】
1. 必须在「仲裁」与「诉讼」之间**明确择一**, 并在 revisedText 里写死是哪一种。
   禁止出现「可仲裁也可诉讼」「或裁或审」这类表述 —— 依《仲裁法》,
   同时约定仲裁和诉讼的, 仲裁条款无效, 等于双方都失去管辖依据。
2. 若原文已约定仲裁: 只补全仲裁机构**全称**(如「北京仲裁委员会」),
   不要改成诉讼; 机构约定不明的仲裁条款同样无效(《仲裁法》第16-18条)。
3. 若原文约定诉讼或约定不明: 必须明确写出一家**具体法院全称**,
   并选择**有利于我方(上传合同的一方 / 付费客户)**的连接点:
   - 优先: 原告住所地法院 —— 被告应诉成本最高, 且我方住所地通常
     同时是合同签订地与履行地, 构成多重「实际联系」, 最难被推翻;
   - 次选: 合同签订地法院;
   - 再次: 合同履行地法院(需在条款中同时把履行地写明确)。
   不得选择对方所在地或明显远离双方经营地的法院。
4. 无论仲裁还是诉讼, 都不得违反专属管辖(不动产、港口作业、继承遗产)
   与级别管辖, 否则条款可能被认定无效(民诉法第34、18-23条)。
5. 该类风险的 legalBasis 字段必须**原样摘录**上面【后台法条依据】里对应条目的
   规范名与条号, 不得自行编造或改写条号。
   ⚠ 若该条依据后面标了「未指定条号」, 就**只写规范名**, 禁止补写任何条号 ——
   上游没给的条号, 你编出来就是错引, 而错引会直接印在客户的审核报告里。`;
