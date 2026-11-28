// =====================================================
// 站点问答端口 —— **基于展示层** (2026-11-28)
// =====================================================
//
// ⚠⚠⚠ **为什么不能直接用 PORT_QA_ANSWER**
//   `PORT_QA_ANSWER.buildContext()` 喂给模型的是**书内答疑原文**
//   (`datasets/3-qa.json` 的 `item.answer`)。
//   本站没有该书的展示授权, 而模型的提示词会**原样发给第三方模型服务商** ——
//   把出版物原文发出去 = 复制受保护作品, 与"页面公开可见"的口径冲突。
//
//   所以本端口是**独立实现**: 上下文只来自 `datasets/5-site-safe.json`
//   (展示层, 每一句都是自有表述)。
//
//   两条路径的分工:
//   · PORT_QA_ANSWER   —— 内部用(检索与溯源), 吃内部原文, **不对外**
//   · PORT_SITE_ANSWER —— **对外用**(站点问答 API), 只吃展示层
//
//   同理, 照抄检测的基准也换成了展示层自己的文本 ——
//   模型如果照抄展示层(我们自己的话), 那不是侵权, 不该判红;
//   真正要防的是"照抄出版物原文", 那由**输出侧**的出版物标识检查 +
//   上游的 verify-site-safe.mjs 双重把关。
//
// 用法:
//   import { PORT_SITE_ANSWER } from '@/content/labour-guide/ai';
//   const r = await runPort(PORT_SITE_ANSWER, { question, context });
// =====================================================

// ⚠ 本文件**不碰内部素材层**: 一次都没读 datasets/1..4。
//   出口断言(比对书内原文)放在 ai/outbound-guard.ts ——
//   审计者与装配者分开, 才能把"端口只吃展示层"变成一条可静态断言的硬边界。
import {
  getSiteSafeIndex,
  loadSiteSafe,
} from './datasets';
import { scoreOverlap } from './datasets';
import type {
  SiteSafeChapter,
  SiteSafeLaw,
  SiteSafeRisk,
  SourceRef,
} from './schema';
import type { PortDefinition, PortPromptContext } from './ports';
import { longestCommonSubstring, PUBLICITY_PATTERNS } from './ports';

// ---------- 检索 ----------

/**
 * 在**展示层**里找最相关的风险条目。
 *
 * ⚠ 为什么不用内部层那套 `searchQa`:
 *   内部层能查到的是书里的问句与答疑正文, 我们**不能**把它发给模型。
 *   展示层的风险条目(topic/issue/action) 是自有表述, 可以放心用。
 *
 * ⚠ 检索会比内部层弱一些(自有表述的措辞与用户提问不同),
 *   所以策略是**章级召回 + 条级排序**:
 *   先用整章的 summary/keyActions 定位"哪一章在讲这件事", 再取该章的风险条目。
 *   这样即使措辞对不上, 也能把正确的章捞出来。
 */
export type SiteSafeHit = {
  risk: SiteSafeRisk;
  chapter: SiteSafeChapter;
  score: number;
};

/** 单个风险条目的可检索文本 */
function riskText(r: SiteSafeRisk): string {
  return `${r.topic} ${r.issue} ${r.action}`;
}

/** 整章的可检索文本 —— 用于章级定位 */
function chapterText(c: SiteSafeChapter): string {
  return `${c.title} ${c.chapterName} ${c.summary} ${c.keyActions.join(' ')}`;
}

/**
 * 检索展示层风险。
 * @param question 用户问题
 * @param chapterId 指定章(可选; 给了就只在该章里找)
 * @param topK 取几条
 */
export function searchSiteSafeRisks(
  question: string,
  opts: { chapterId?: string; topK?: number } = {},
): SiteSafeHit[] {
  const topK = opts.topK ?? 4;
  const d = loadSiteSafe();
  const idx = getSiteSafeIndex();

  const chapters = opts.chapterId
    ? d.chapters.filter((c) => c.chapterId === opts.chapterId)
    : d.chapters;

  // ① 章级打分: 问题与整章文本的重叠度
  const chapterScores = chapters
    .map((c) => ({ c, s: scoreOverlap(question, chapterText(c)) }))
    .filter((x) => x.s > 0.02)
    .sort((a, b) => b.s - a.s);

  // 章级命中为空时(措辞完全对不上), 退回全量条目打分, 保证一定有材料
  const useChapters = chapterScores.length > 0 ? chapterScores : chapters.map((c) => ({ c, s: 0 }));

  // ② 条级打分: 在命中的章里, 按条目文本再排一次
  const hits: SiteSafeHit[] = [];
  for (const { c, s: cs } of useChapters) {
    for (const riskId of c.riskIds) {
      const risk = idx.risks.get(riskId);
      if (!risk) continue;
      const rs = scoreOverlap(question, riskText(risk));
      // 章级分 + 条级分: 章级保证"在这一章里找", 条级保证"找最贴题的那条"
      hits.push({ risk, chapter: c, score: cs * 0.4 + rs * 0.6 });
    }
  }

  hits.sort((a, b) => b.score - a.score || a.risk.id.localeCompare(b.risk.id));
  return hits.slice(0, topK);
}

// ---------- 端口定义 ----------

export type SiteAnswerInput = {
  question: string;
  chapterId?: string;
  topK?: number;
  context?: {
    companyName?: string;
    industryCode?: string;
    headcount?: number;
    revenueCents?: number;
  };
};

export type SiteAnswerOutput = {
  answer: string;
  /** 依据到的风险条目 id(可回查展示层) */
  sourceIds: string[];
  /** 形如「《劳动合同法》第8条」 */
  legalBasis: string[];
  /** 相关章节 id */
  chapterIds: string[];
  /** 相关表单 id */
  relatedToolIds: string[];
  /** 相关流程图 id */
  relatedChartIds: string[];
  disclaimer: string;
};

const SITE_DISCLAIMER = '以上内容依据现行劳动法律法规整理, 不构成个案法律意见。';

/** 把法条引用转成站点 chip 格式 【法律名称-第xx条】 */
function chipRef(law: SiteSafeLaw, article: string): string {
  return `【${law.name}-${article}】`;
}

/**
 * 把一个法条的条号拆成「仍在生效」与「已标注失效」两组 —— **纯函数**。
 *
 * ⚠ 为什么要单独抽出来:
 *   失效条文的排除是整个修复的关键动作, 必须能被**反证**证明它真的由
 *   `invalidArticles` 标记驱动 —— 把标记去掉, 它就必须回到"有效"那组。
 *   (在 buildContext 里内联写的话, 守卫只能看到结果, 看不到驱动因素。)
 */
export function splitArticlesByValidity(law: {
  articles: string[];
  invalidArticles?: string[];
}): { valid: string[]; invalid: string[] } {
  const invalidSet = new Set(law.invalidArticles ?? []);
  const articles = law.articles ?? [];
  return {
    valid: articles.filter((a) => !invalidSet.has(a)),
    invalid: articles.filter((a) => invalidSet.has(a)),
  };
}

export const PORT_SITE_ANSWER: PortDefinition<SiteAnswerInput, SiteAnswerOutput> = {
  id: 'PORT_SITE_ANSWER',
  title: '劳动用工问答(展示层)',
  purpose: '基于展示层自有表述回答劳动用工问题, 带法条引用',
  dataset: 'site-safe',
  rules: [
    '**只能**依据【依据材料】里给出的内容回答; 材料没覆盖的, 明说"依据材料未覆盖", 不许推断。',
    '引用法条用【法律名称-第xx条】格式(站点会把【】渲染成可点击的法条 chip)。',
    '认不出的法律名**不许偷偷换成别的法** —— 拿不准就只写材料里出现过的名字。',
    '不许编造金额、比例、时间; 需要数字时只引用材料里的数字。',
    '每条结论后面带上来源标记(形如 [qa-p1c1-01]), 便于回查。',
    '⚠ 输出里**不许出现任何出版物名称、书名或出版方**(包括"本书""该指南"这类说法)。',
    '⚠ 【依据法条】里标注"已标注失效"的条文, **只能**作为背景说明提及(且必须写明它已失效), **不得**列入 legalBasis; legalBasis 里只放仍在生效的条文。',
  ],

  buildContext(input: SiteAnswerInput): PortPromptContext {
    const d = loadSiteSafe();
    const idx = getSiteSafeIndex();
    const hits = searchSiteSafeRisks(input.question, {
      chapterId: input.chapterId,
      topK: input.topK ?? 4,
    });

    const sources: SourceRef[] = [];
    const sourceTexts: Record<string, string> = {};
    const blocks: string[] = [];
    const allowed: string[] = [];

    for (const h of hits) {
      const r = h.risk;
      allowed.push(r.id);
      // ⚠ 照抄检测的基准 = **展示层自己的文本**(我们自己的话, 照抄不侵权)
      sourceTexts[r.id] = `${r.topic} ${r.issue} ${r.action}`;
      sources.push({
        dataset: 'site-safe',
        id: r.id,
        chapterTitle: `${h.chapter.partName} · ${h.chapter.chapterName}`,
        title: r.topic,
        pdfPage: null,
        cite: `${h.chapter.chapterTitle} · ${r.topic}`,
        citePublic: `${h.chapter.chapterTitle} · ${r.topic}`,
      });
      blocks.push(
        `【风险 ${r.id}】(${h.chapter.partName} · ${h.chapter.chapterName})\n` +
          `主题: ${r.topic}\n表现: ${r.issue}\n建议动作: ${r.action}`,
      );
    }

    // 关联法条: 取命中章里的法条要点(展示层自有表述, 不是法条原文)
    const lawIds = new Set<string>();
    for (const h of hits) {
      for (const id of h.chapter.riskIds) void id; // 保持语义: 法条按章取
      for (const l of d.laws) {
        if (l.chapterId === h.chapter.chapterId) lawIds.add(l.id);
      }
    }
    const lawBlock: string[] = [];
    const legalBasisPool: string[] = [];
    /** 已标注失效的条文 —— **不进 legalBasis 池**, 只作为"不可作为依据"的提示材料 */
    const invalidLegalBasis: string[] = [];
    for (const id of lawIds) {
      const law = idx.laws.get(id);
      if (!law) continue;
      allowed.push(law.id);
      sources.push({
        dataset: 'site-safe',
        id: law.id,
        chapterTitle: '',
        title: law.name,
        pdfPage: null,
        cite: law.name,
        citePublic: law.name,
      });
      // ⚠ 已标注失效的条文: 从有效条号里剔出去, 单独标注。
      //   不剔的话, 模型会把它当成可引用的依据 —— 失效条文进了 legalBasis 池
      //   就等于把"已失效"这件事丢掉了。
      const { valid: validArts, invalid: invalidArts } = splitArticlesByValidity(law);
      // ⚠ 只给"法名 + 条号 + 自有表述要点", **不给法条正文**
      lawBlock.push(
        `【法条 ${law.id}】${law.name}\n` +
          `条号: ${validArts.join(' / ') || '未列明'}` +
          (invalidArts.length
            ? `\n⚠ 已标注失效, 只能作为背景说明提及, 不得列入 legalBasis 作为依据: ${invalidArts.join(' / ')}`
            : '') +
          `\n要点: ${law.point}`,
      );
      for (const a of validArts) legalBasisPool.push(chipRef(law, a));
      for (const a of invalidArts) invalidLegalBasis.push(chipRef(law, a));
    }

    // 关联表单 / 流程图
    const toolIds: string[] = [];
    const chartIds: string[] = [];
    for (const h of hits) {
      for (const id of h.chapter.toolIds) if (!toolIds.includes(id)) toolIds.push(id);
      for (const id of h.chapter.chartIds) if (!chartIds.includes(id)) chartIds.push(id);
    }
    for (const id of toolIds) {
      const t = idx.tools.get(id);
      if (!t) continue;
      allowed.push(t.id);
      sources.push({
        dataset: 'site-safe',
        id: t.id,
        chapterTitle: '',
        title: t.name,
        pdfPage: null,
        cite: t.name,
        citePublic: t.name,
      });
    }
    for (const id of chartIds) {
      const c = idx.charts.get(id);
      if (!c) continue;
      allowed.push(c.id);
      sources.push({
        dataset: 'site-safe',
        id: c.id,
        chapterTitle: '',
        title: c.title,
        pdfPage: null,
        cite: c.title,
        citePublic: c.title,
      });
    }

    const chapterIds = [...new Set(hits.map((h) => h.chapter.chapterId))];

    return {
      system: [
        '你是面向中国小微企业的劳动合规顾问, 语气专业但通俗。',
        '回答必须: 短小精悍(中文 300 字以内)、给出可执行的下一步、末尾注明"不构成个案法律意见"。',
        '',
        '【硬规矩】',
        ...PORT_SITE_ANSWER.rules.map((r, i) => `${i + 1}. ${r}`),
      ].join('\n'),
      user:
        `${companyBlock(input.context)}【用户问题】\n${input.question}\n\n` +
        `【依据材料】\n${blocks.join('\n\n') || '(本次未检索到相关条目)'}\n\n` +
        `【依据法条】\n${lawBlock.join('\n\n') || '(无)'}\n\n` +
        `请按以下结构输出 JSON:\n` +
        `{"answer":"...","sourceIds":["..."],"legalBasis":["【劳动合同法-第8条】"],"relatedToolIds":["..."],"relatedChartIds":["..."]}\n` +
        `sourceIds 只能取上面【依据材料】/【依据法条】里出现过的 id; legalBasis 只能取【依据法条】里出现过的名称与条号。`,
      sources,
      sourceTexts,
      allowedSourceIds: allowed,
      legalBasisPool,
      invalidLegalBasis,
      chapterIds,
    };
  },

  validate(output: SiteAnswerOutput, ctx: PortPromptContext) {
    const problems: string[] = [];

    if (!output.answer || !String(output.answer).trim()) {
      problems.push('answer: 内容为空');
    }

    // ① sourceIds 必须在依据材料里出现过
    const allowed = new Set(ctx.allowedSourceIds ?? []);
    for (const id of output.sourceIds ?? []) {
      if (!allowed.has(id)) problems.push(`sourceIds: 引用了不存在的 id ${id}`);
    }

    // ② legalBasis 必须是材料里出现过的法条引用
    //    ⚠ 已标注**失效**的条文单独判红: 它不在 pool 里, 但报错原因必须分开 ——
    //    "引用了失效条文"和"凭空引法条"是两回事, 混在一起会让人以为是模型在瞎编。
    const pool = new Set(ctx.legalBasisPool ?? []);
    const invalidPool = new Set(ctx.invalidLegalBasis ?? []);
    for (const lb of output.legalBasis ?? []) {
      if (invalidPool.has(lb)) {
        problems.push(`legalBasis: 「${lb}」已标注失效 —— 不得作为依据引用`);
        continue;
      }
      if (!pool.has(lb)) {
        problems.push(`legalBasis: 「${lb}」不在依据法条里 —— 不许凭空引法条`);
      }
    }

    // ③ 出版物标识: 输出里不许出现书名/本书/出版方
    //    ⚠ 复用 ports.ts 的 PUBLICITY_PATTERNS —— 两套标准不一致就会漏判。
    for (const p of PUBLICITY_PATTERNS) {
      if (p.re.test(output.answer ?? '')) {
        problems.push(`answer: ${p.why}`);
      }
    }

    // ④ 不许编造金额
    if (/\d+\s*(万元|亿元|元整)|[¥￥]\s*\d/.test(output.answer ?? '')) {
      problems.push('answer: 出现金额 —— 依据材料里没有金额, 不许编');
    }

    // ⑤ 照抄检测: 基准是**展示层自己的文本**(我们自己的话, 照抄不侵权)
    //    ⚠ 注意这里**不是**出版物原文 —— 出站前的原文检查由 verify-site-safe.mjs 负责。
    const outText = output.answer ?? '';
    for (const [id, src] of Object.entries(ctx.sourceTexts ?? {})) {
      if (!src) continue;
      if (longestCommonSubstring(outText, src) >= 30) {
        problems.push(`answer: 与依据 ${id} 连续重合 >= 30 字 —— 请用自己的话表述`);
      }
    }

    // ⑥ 正文里把失效条文当依据引用 —— 同样要拦
    //    ⚠ chip 数组是"结构化引用", 正文是"人读的句子" —— 两处都得看。
    //       只在"同一句话里同时出现法名与该条号"时才判, 且允许已说明失效的写法。
    problems.push(...checkInvalidCitedInProse(output.answer ?? '', ctx.invalidLegalBasis ?? []));

    return problems;
  },
};

// ---------- 出口断言在别处 ----------
//
// ⚠ `assertPromptIsSiteSafe()` 不在本文件 —— 见 ai/outbound-guard.ts。
//   原因: 本文件必须保持"只吃展示层"的纯净性, 出口审计是另一件事。

function companyBlock(ctx?: SiteAnswerInput['context']): string {
  if (!ctx) return '';
  const bits: string[] = [];
  if (ctx.companyName) bits.push(`公司: ${ctx.companyName}`);
  if (ctx.industryCode) bits.push(`行业: ${ctx.industryCode}`);
  if (ctx.headcount) bits.push(`员工数: ${ctx.headcount}`);
  if (ctx.revenueCents) bits.push(`年营收: ${(ctx.revenueCents / 100).toLocaleString('zh-CN')}元`);
  return bits.length ? `【企业情况】\n${bits.join(' | ')}\n\n` : '';
}

// ---------- 失效条文的正文级检查 ----------

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** 阿拉伯数字 -> 中文数字(条号只到几十, 不需要更复杂的转换) */
function cnNumber(n: number): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n < 10) return CN_DIGITS[n];
  if (n < 20) return `十${n % 10 ? CN_DIGITS[n % 10] : ''}`;
  if (n < 100) return `${CN_DIGITS[Math.floor(n / 10)]}十${n % 10 ? CN_DIGITS[n % 10] : ''}`;
  return String(n);
}

/** 从 chip「【法名-第5条】」里拆出法名与条号 */
function parseChip(chip: string): { name: string; article: string } | null {
  const m = String(chip ?? '').match(/^【(.+)-(.+)】$/);
  if (!m) return null;
  return { name: m[1], article: m[2] };
}

/** 法名的可匹配变体: 全称 + 简称(取"解释(四)"这类简称) */
function nameVariants(name: string): string[] {
  const out = [name];
  const i = name.lastIndexOf('解释');
  if (i > 0) out.push(name.slice(i));
  return out;
}

/** 句中出现这些词 = 作者已经说明了"这条已失效" —— 那是**正确用法**, 放行 */
const INVALIDITY_HINT = /失效|废止|不再适用|不再作为|不得作为|应核对|已标注/;

/**
 * 正文里把失效条文当依据引用 —— 判红。
 *
 * ⚠ 设计取向: **宁可漏判, 不可误判**。
 *   只在"同一句话里同时出现法名(或简称)与该条号"时才判;
 *   句中出现"已失效/已标注失效/应核对"等说明时**放行**(那是正确用法)。
 *   宁可漏(漏判只是少拦一次), 也不要把"该条已失效"的正确说明误判成错误
 *   —— 误判会让整个接口 422, 用户看到的是"服务坏了"。
 */
export function checkInvalidCitedInProse(answer: string, invalidChips: string[]): string[] {
  const problems: string[] = [];
  if (!answer || !invalidChips.length) return problems;
  const sentences = String(answer).split(/[。！？；\n]/);
  for (const chip of invalidChips) {
    const parsed = parseChip(chip);
    if (!parsed) continue;
    const variants = nameVariants(parsed.name);
    const tokens = [parsed.article];
    const numMatch = parsed.article.match(/^第(\d+)条$/);
    if (numMatch) tokens.push(`第${cnNumber(Number(numMatch[1]))}条`);
    for (const s of sentences) {
      if (!variants.some((v) => s.includes(v))) continue;
      if (!tokens.some((t) => s.includes(t))) continue;
      if (INVALIDITY_HINT.test(s)) continue;
      problems.push(
        `answer: 引用了已标注失效的条文「${parsed.name}${parsed.article}」且未说明其已失效 —— 不得作为依据`,
      );
      break;
    }
  }
  return problems;
}
