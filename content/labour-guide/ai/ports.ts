// =====================================================
// AI 结合端口 —— 四大件数据集的**能力层**
//
// 定位:
//   data/*.json      = 抽取层(贴着书的原文)
//   datasets/*.json  = 四大件数据集(按用途重组, 带稳定 id)
//   ai/ports.ts      = **端口**: 声明每个 AI 能力吃什么、吐什么、凭什么、怎么验
//
// 一个端口 = 6 件事:
//   1. id / title / purpose  —— 它是什么
//   2. dataset               —— 它吃四大件里的哪一件
//   3. input / output        —— 输入输出契约(在 schema.ts 里定义类型)
//   4. buildContext()        —— **纯函数**, 把数据集条目装配成 prompt 上下文
//   5. rules                 —— 进 system prompt 的硬规矩
//   6. validate()            —— **纯函数**, 校验模型输出; 返回非空 = 不予采纳
//
// ⚠ 为什么 validate 要独立于 buildContext:
//   "纯逻辑 ≠ 有人调用"(项目 AGENTS.md 的教训)。端口只是**声明**,
//   真正跑起来的是 ai/adapters/llm.ts —— 它必须**每个端口都真的调一遍 validate**,
//   并且有一条**反证**: 把输出改坏, validate 必须报红。
//   validate 恒绿 = 这个端口没有护栏。
//
// ⚠ 全局三条硬规矩(与站点 AGENTS.md 一致):
//   · 法条校验是 advisory —— 只提示, **不改写**; 认不出的法律名不许偷偷换成别的法。
//   · 数据集**不含金额** —— 输出里出现金额就是编造, validate 要报出来。
//   · 结论必须能回溯到 sourceIds —— 没有 sourceIds 的输出不予采纳。
// =====================================================

import type { DatasetId, PortContext, SourceRef } from './schema';
import {
  articleRefs,
  citeOf,
  getChapterContext,
  getIndex,
  loadDatasets,
  searchQa,
  searchTools,
} from './datasets';

// =====================================================
// 端口通用类型
// =====================================================

export type PortPromptContext = {
  system: string;
  user: string;
  /** 这次装配用到的原文条目 —— 模型的 sourceIds 必须落在这个集合里 */
  sources: SourceRef[];
  /** 给模型的 id 白名单 */
  allowedSourceIds: string[];
  /**
   * id -> 原文文本。供 validate 检查"模型是不是把原文整段搬出来了"。
   * ⚠ 只放**真正会被引用**的正文(答疑正文/指引正文/范本字段),
   *    不要把整本书塞进来 —— 这里只用于比对, 不进 prompt。
   */
  sourceTexts?: Record<string, string>;
  /**
   * 可选的法条引用白名单(2026-11-28 新增, 展示层端口用)。
   * 形如「【劳动合同法-第8条】」—— 模型输出的 legalBasis 必须落在这个集合里,
   * 否则就是"凭空引法条"。
   * ⚠ 只给**法名 + 条号**, 不给法条正文(正文属 A 类也不必给)。
   */
  legalBasisPool?: string[];
  /**
   * 已标注**失效**的法条引用(2026-11-28 新增, 展示层端口用)。
   * 形如「【最高人民法院…解释(四)-第5条】」。
   *
   * ⚠ 这些条文**不得**列入 legalBasis 当依据, 只能在答案里作为背景说明提及
   *   (且必须写明"已失效")。validate 会把误引**判红**, 不是静默放过 ——
   *   但它与"凭空引法条"是两种不同的错误, 报错文案必须分开。
   */
  invalidLegalBasis?: string[];
  /**
   * 依据材料里出现的**期限/比例类数字**白名单(2026-11-28 新增)。
   * 形如 ["1月", "3月", "6月", "1年", "3年", "1/3"]。
   *
   * ⚠ 为什么需要它:
   *   端口规则写着"不许编造金额、比例、时间", 但原来只查**金额**。
   *   实测踩到: 模型答"试用期最长6个月", 而展示层材料里根本没有分档数字 ——
   *   它是从先验知识里补的, 而且那条说法**是错的**(真实规则按合同期限分档,
   *   还有"不超过合同期限三分之一")。金额检查完全拦不住这种错误。
   *
   * ⚠ 白名单只取**模型实际看到的材料**(依据材料 + 依据法条):
   *   绝不能把**用户问题**里的数字算进去 —— 否则用户问"最长6个月吗",
   *   模型答"6个月"就放行了, 校验等于没有。
   */
  allowedNumbers?: string[];
  /**
   * 可选的章节 id 列表(2026-11-28 新增, 展示层端口用) —— 用于回查与展示。
   */
  chapterIds?: string[];
  /**
   * 本次依据材料里的**档位区间表**(2026-11-28 三次修正新增, 展示层端口用)。
   * 形如: [{ interval: {lo:3, loInc:true, hi:12, hiInc:false}, limitMonths:1, limitToken:"1月" }]
   *
   * ⚠ 为什么需要它:
   *   数字白名单只管"数字本身", 可模型会把材料的区间**改写**(把
   *   "三个月以上不满一年"压成"一至三年"), 数字一个不少, 答案却是错的。
   *   → 必须有一份"材料自己的档位表", 才能判出"答案的档位与材料矛盾"。
   */
  tierTable?: {
    interval: { lo: number; loInc: boolean; hi: number; hiInc: boolean } | null;
    /** 该档适用区间的原文(如 "一年以上、不满三年") */
    rangeRaw: string;
    limitMonths: number | null;
    limitToken: string;
    limitRaw: string;
  }[];
  /**
   * 用户原始问题(2026-11-28 三次修正新增, 展示层端口用)。
   * ⚠ 用来判断"是不是档位类问题""问题里有没有具体合同期限" ——
   *   两者决定要不要做档位校验(否则正常问题会被误判成 422)。
   */
  question?: string;
  /**
   * 依据材料里的**禁止性结论**(2026-11-29 新增, 展示层端口用)。
   * ⚠ 为什么要单独带出来: 「不满三个月的合同不得约定试用期」这类结论在
   *   【依据材料】里只是一句话, 模型漏掉它**不会**被 validate 判红
   *   (判红 = 整条回答 422 = 功能不可用), 但漏掉对短合同的用户很要紧。
   *   → 放进 ctx 是为了**软检查**: 检出漏写 → 触发自修复重试 → 重写一遍。
   */
  prohibitions?: string[];
};

export type PortDefinition<I, O> = {
  id: string;
  title: string;
  purpose: string;
  dataset: DatasetId;
  buildContext: (input: I) => PortPromptContext;
  rules: string[];
  validate: (output: O, ctx: PortPromptContext) => string[];
  /**
   * ⚠ **软检查**(2026-11-29 新增, 可选)。
   *
   * 与 validate 的分工:
   *   · validate  -> **硬问题**: 事实错/自相矛盾/编造 -> 判红 -> 422
   *   · softIssues -> **软问题**: 措辞不到位/答得不全 -> **不判红**,
   *     只用来触发一次自修复重试; 重试后仍有问题也**照常返回答案**。
   *
   * ⚠ 为什么不把软问题塞进 validate:
   *   措辞不顺不是"不可用"。判红会把一个好答案变成 422 ——
   *   误伤的代价远大于漏放(2026-11-28 已经吃过一次这个亏)。
   */
  softIssues?: (output: O, ctx: PortPromptContext) => string[];
};

/** 金额编造探测: 输出里出现"¥/￥/万元/元/万/亿 + 数字"就报出来 */
const AMOUNT_RE = /(?:[¥￥]\s?\d[\d,.]*|\d[\d,.]*\s*(?:万元|亿元|万|元))/;
const CITATION_RE = /【([^】]+)】/g;

/**
 * ⚠⚠ 对外文案里**不允许出现**出版物标识。
 *    本站没有该书的授权且页面公开可见 —— 输出一旦提到书名/出版方,
 *    等于在自家页面上替第三方出版物做宣传, 也等于承认内容来自该书。
 *    所有端口的 validate() 都会跑这条检查。
 */
export const PUBLICITY_PATTERNS: Array<{ re: RegExp; why: string }> = [
  { re: /AAA企业劳动用工风险管理实操指南/, why: '出现出版物书名' },
  { re: /本书|这本书|本指南|本手册/, why: '出现出版物自指' },
  { re: /腰封|书签指引/, why: '出现出版物标识' },
  { re: /劳动法讲习所/, why: '出现出版方名称' },
  { re: /企业风险测评报告/, why: '出现出版方推广物名称' },
  { re: /出版社|ISBN|isbn/, why: '出现出版信息' },
];

/** 检查一段对外文字里有没有出版物标识; 返回问题清单 */
function checkPublicity(where: string, text: string | undefined | null): string[] {
  const problems: string[] = [];
  const s = String(text ?? '');
  if (!s) return problems;
  for (const p of PUBLICITY_PATTERNS) {
    const m = s.match(p.re);
    if (m) problems.push(`${where}: ${p.why} —— 命中「${m[0]}」(对外文案不得出现)`);
  }
  return problems;
}

/**
 * 对外免责语 —— ⚠ 不得写书名。站内所有 AI 输出共用这一句。
 */
const BASE_DISCLAIMER = '以上内容依据现行劳动法律法规整理, 不构成个案法律意见。';

// ---------- 照抄检测 ----------
// 模型的输出是"生成"出来的, 理论上不该整段复制原文;
// 但模型很容易把原文的句子结构搬过来 —— 那就等于在页面上展示了第三方出版物原文。
// 所以每个端口的 validate() 都要跑一遍: 输出与依据原文的最长公共子串 >= 30 字 -> 判红。
const COPY_THRESHOLD = 30;

/** 去掉标点与空白后比较 —— 换标点不算"重写" */
export function normalizeCn(s: string): string {
  return String(s ?? '')
    .replace(/[\s\u3000-\u303f\uff00-\uffef]/g, '')
    .replace(/[!-/:-@[-`{-~]/g, '');
}

/** 两段文本的最长公共子串长度(归一化后) */
export function longestCommonSubstring(a: string, b: string): number {
  const s = normalizeCn(a);
  const t = normalizeCn(b);
  if (!s.length || !t.length) return 0;
  let best = 0;
  const dp = new Array<number>(t.length + 1).fill(0);
  for (let i = 1; i <= s.length; i++) {
    let prev = 0;
    for (let j = 1; j <= t.length; j++) {
      const tmp = dp[j];
      dp[j] = s[i - 1] === t[j - 1] ? prev + 1 : 0;
      if (dp[j] > best) best = dp[j];
      prev = tmp;
    }
  }
  return best;
}

/** 输出里有没有把某条依据原文整段搬出来 */
function checkCopy(where: string, outText: string | undefined | null, ctx: PortPromptContext): string[] {
  const problems: string[] = [];
  if (!outText) return problems;
  for (const [id, src] of Object.entries(ctx.sourceTexts ?? {})) {
    if (!src) continue;
    if (longestCommonSubstring(outText, src) >= COPY_THRESHOLD) {
      problems.push(
        `${where}: 与依据 ${id} 连续重合 >= ${COPY_THRESHOLD} 字 —— 疑似照抄原文, 需改写后重新生成`,
      );
    }
  }
  return problems;
}

function systemOf(rules: string[]): string {
  return [
    '你是面向中国小微企业的劳动合规顾问, 语气专业但通俗。',
    '回答必须: 短小精悍(中文 300 字以内)、给出可执行的下一步、末尾注明"不构成个案法律意见"。',
    '',
    '【硬规矩】',
    ...rules.map((r, i) => `${i + 1}. ${r}`),
  ].join('\n');
}

function companyBlock(ctx?: PortContext): string {
  if (!ctx) return '';
  const bits: string[] = [];
  if (ctx.companyName) bits.push(`公司: ${ctx.companyName}`);
  if (ctx.industryCode) bits.push(`行业: ${ctx.industryCode}`);
  if (ctx.headcount) bits.push(`员工数: ${ctx.headcount}`);
  if (ctx.revenueCents) bits.push(`年营收: ${(ctx.revenueCents / 100).toLocaleString('zh-CN')}元`);
  return bits.length ? `【企业情况】\n${bits.join(' | ')}\n\n` : '';
}

// =====================================================
// 端口 1: 问题及答疑
// =====================================================

export type QaAnswerInput = {
  question: string;
  chapterId?: string;
  topK?: number;
  context?: PortContext;
};

export type QaAnswerOutput = {
  answer: string;
  /** 必须回引的数据集条目 id */
  sourceIds: string[];
  citations: SourceRef[];
  /** 形如「《劳动合同法》第8条」 */
  legalBasis: string[];
  relatedToolIds: string[];
  relatedChartIds: string[];
  disclaimer: string;
};

export const QA_ANSWER_PORT: PortDefinition<QaAnswerInput, QaAnswerOutput> = {
  id: 'PORT_QA_ANSWER',
  title: '问题及答疑',
  purpose: '把书里的 214 条风险答疑变成可回溯的单点答复',
  dataset: 'qa',
  rules: [
    '**只能**依据【依据材料】里给出的内容回答; 材料没覆盖的, 明说"依据材料未覆盖", 不许推断。',
    '引用法条用【法律名称-第xx条】格式(站点会把【】渲染成可点击的法条 chip)。',
    '认不出的法律名**不许偷偷换成别的法** —— 拿不准就只写材料里出现过的名字。',
    '不许编造金额、比例、时间; 需要数字时只引用材料里的数字。',
    '每条结论后面带上来源标记(形如 [qa-p1c1-01]), 便于回查。',
    '⚠ 输出里**不许出现任何出版物名称、书名或出版方**(包括"本书""该指南"这类说法)。',
  ],
  buildContext(input) {
    const hits = searchQa(input.question, {
      chapterId: input.chapterId,
      topK: input.topK ?? 4,
    });
    const idx = getIndex();
    const sources: SourceRef[] = [];
    const allowed: string[] = [];
    const blocks: string[] = [];
    const sourceTexts: Record<string, string> = {};

    for (const h of hits) {
      const item = h.item;
      allowed.push(item.id);
      sourceTexts[item.id] = item.answer;
      sources.push(
        citeOf('qa', item.id, {
          title: item.question,
          chapterTitle: `${item.partName} · ${item.chapterName}`,
          pdfPage: item.pdfPage,
        }),
      );
      blocks.push(
        `【答疑 ${item.id}】(${item.partName} · ${item.chapterName}${item.pdfPage ? ` P${item.pdfPage}` : ''})\n` +
          `问: ${item.question}\n答: ${item.answer}`,
      );
    }

    // 关联法条(取命中章节的法条, 供模型挑)
    const lawIds = new Set<string>();
    for (const h of hits) {
      const cc = getChapterContext(h.item.chapterId);
      for (const l of cc?.laws ?? []) lawIds.add(l.id);
    }
    const lawBlock: string[] = [];
    for (const id of lawIds) {
      const law = idx.laws.get(id);
      if (!law) continue;
      allowed.push(law.id);
      sources.push(
        citeOf('solutions', law.id, {
          title: law.name,
          chapterTitle: `${law.partName} · ${law.chapterName}`,
          pdfPage: law.pdfPage,
        }),
      );
      const refs = articleRefs(law, 4);
      lawBlock.push(`【法条 ${law.id}】${law.name}\n${refs.join(' / ')}`);
    }

    // 关联工具/流程图
    const toolIds: string[] = [];
    const chartIds: string[] = [];
    for (const h of hits) {
      const cc = getChapterContext(h.item.chapterId);
      for (const t of cc?.tools ?? []) {
        if (!toolIds.includes(t.id)) toolIds.push(t.id);
      }
      for (const c of cc?.charts ?? []) {
        if (!chartIds.includes(c.id)) chartIds.push(c.id);
      }
    }
    for (const id of toolIds) {
      const t = idx.tools.get(id);
      if (!t) continue;
      allowed.push(t.id);
      sources.push(citeOf('charts-tools', t.id, { title: t.title, chapterTitle: t.chapterName, pdfPage: t.pdfPage }));
    }
    for (const id of chartIds) {
      const c = idx.charts.get(id);
      if (!c) continue;
      allowed.push(c.id);
      sources.push(citeOf('charts-tools', c.id, { title: c.title, chapterTitle: c.chapterName, pdfPage: c.pdfPage }));
    }

    return {
      system: systemOf(QA_ANSWER_PORT.rules),
      user:
        `${companyBlock(input.context)}【用户问题】\n${input.question}\n\n` +
        `【依据材料】\n${blocks.join('\n\n') || '(本次未检索到相关条目)'}\n\n` +
        `【依据法条】\n${lawBlock.join('\n') || '(无)'}\n\n` +
        `请按以下结构输出 JSON:\n` +
        `{"answer":"...","sourceIds":["..."],"legalBasis":["《劳动合同法》第8条"],"relatedToolIds":["..."],"relatedChartIds":["..."]}\n` +
        `sourceIds 只能取上面【依据材料】/【依据法条】里出现过的 id; legalBasis 只能取【依据法条】里的名字。`,
      sources,
      allowedSourceIds: allowed,
      sourceTexts,
    };
  },
  validate(output, ctx) {
    const problems: string[] = [];
    const ids = output?.sourceIds;
    if (!Array.isArray(ids) || ids.length === 0) {
      problems.push('sourceIds 为空: 没有可回溯依据的输出不予采纳');
    } else {
      for (const id of ids) {
        if (!ctx.allowedSourceIds.includes(id)) {
          problems.push(`sourceIds 含本次上下文之外的 id: ${id}`);
        }
      }
    }
    if (!output?.answer || output.answer.trim().length < 10) {
      problems.push('answer 为空或过短');
    }
    if (AMOUNT_RE.test(output?.answer ?? '')) {
      problems.push('answer 里出现金额 —— 数据集不含金额, 疑似编造');
    }
    for (const cite of output?.legalBasis ?? []) {
      if (!/^《.+》第.+条/.test(cite)) {
        problems.push(`legalBasis 格式不对(要《法名》第X条): ${cite}`);
      }
    }
    // 法条 advisory: 只提示, 不改写 —— 提示语里必须出现"未在原文中找到"
    for (const m of (output?.answer ?? '').matchAll(CITATION_RE)) {
      const name = m[1].split('-')[0].replace(/^《|》$/g, '');
      const known = ctx.sources.some((s) => (s.title ?? '').includes(name));
      if (!known) problems.push(`⚠ 法条待核: 【${m[1]}】未在本次原文依据里出现(advisory, 不改写)`);
    }
    // 对外文案不得出现出版物标识
    problems.push(...checkPublicity('answer', output?.answer));
    problems.push(...checkPublicity('disclaimer', output?.disclaimer));
    // 输出不得整段照抄依据原文
    problems.push(...checkCopy('answer', output?.answer, ctx));
    for (const c of output?.citations ?? []) {
      if (c.cite && PUBLICITY_PATTERNS.some((p) => p.re.test(c.cite!))) {
        problems.push(`citation ${c.id} 的 cite 含出版物标识 —— 对外渲染必须用 citePublic`);
      }
    }
    return problems;
  },
};

// =====================================================
// 端口 2: 问卷调查
// =====================================================

export type SurveyEvalInput = {
  surveyId: string;
  /** questionId -> 选项 key */
  answers: Record<string, string>;
  context?: PortContext;
};

export type SurveyFinding = {
  questionId: string;
  question: string;
  chosen: string;
  /** 该题关注点的自有表述概括(不许照抄依据原文) */
  focus: string;
  /** 法律要点的自有表述概括(不许照抄依据原文) */
  analysis: string;
  legalBasis: string[];
  sourceIds: string[];
  /** 建议动作(指向依据里的操作指引/工具) */
  recommendation: string;
};

export type SurveyEvalOutput = {
  findings: SurveyFinding[];
  summary: string;
  nextSteps: string[];
  sourceIds: string[];
  citations: SourceRef[];
  disclaimer: string;
};

export const SURVEY_EVAL_PORT: PortDefinition<SurveyEvalInput, SurveyEvalOutput> = {
  id: 'PORT_SURVEY_EVAL',
  title: '问卷调查',
  purpose: '把 141 道题的作答变成可回溯的风险画像与整改动作',
  dataset: 'surveys',
  rules: [
    '**依据材料里没有标准答案** —— 不许判定某个选项"对/错", 只指出"这一项对应哪个关注点"。',
    '每条发现必须回引该题在材料里的【问题设计目的】与【法律分析】。',
    '⚠ 【问题设计目的】/【法律分析】是**依据材料**, 不是可直接展示的文字 —— ' +
      '你要**用自己的话概括**后写进 focus/analysis, **不许整段照抄**。',
    '风险等级**不由你判定** —— 等级由站点的审核项配置决定, 你只给依据。',
    '建议动作要指向材料里的操作指引/实用工具(给 id), 不许自己编流程。',
    '不许编造金额、比例、期限。',
    '⚠ 输出里**不许出现任何出版物名称、书名或出版方**(包括"本书""该指南"这类说法)。',
  ],
  buildContext(input) {
    const d = loadDatasets();
    const idx = getIndex();
    const survey = d.surveys.surveys.find((s) => s.id === input.surveyId);
    const sources: SourceRef[] = [];
    const allowed: string[] = [];
    const blocks: string[] = [];
    const sourceTexts: Record<string, string> = {};

    if (!survey) {
      return {
        system: systemOf(SURVEY_EVAL_PORT.rules),
        user: `【问卷 id】${input.surveyId}\n(该问卷不存在)`,
        sources,
        allowedSourceIds: allowed,
      };
    }

    for (const [qid, chosen] of Object.entries(input.answers)) {
      const q = survey.questions.find((x) => x.id === qid);
      if (!q) continue;
      allowed.push(q.id);
      const opt = q.options.find((o) => o.key === chosen);
      const chapterId = 'chapterId' in q ? q.chapterId : undefined;
      const purpose = 'purpose' in q ? q.purpose : '';
      const analysis = 'analysis' in q ? q.analysis : '';
      // 比对基准: 题干 + 设计目的 + 法律分析
      sourceTexts[q.id] = [q.question, purpose, analysis].filter(Boolean).join('\n');
      sources.push(
        citeOf('surveys', q.id, {
          title: q.question,
          chapterTitle: 'chapterId' in q ? `${q.partName} · ${q.chapterName}` : survey.title,
          pdfPage: q.pdfPage,
        }),
      );
      blocks.push(
        `【题目 ${q.id}】${q.question}\n` +
          `选项: ${q.options.map((o) => `${o.key}. ${o.text}`).join(' / ')}\n` +
          `用户选择: ${chosen}${opt ? ` (${opt.text})` : ''}\n` +
          (purpose ? `【问题设计目的】${purpose}\n` : '') +
          (analysis ? `【法律分析】${analysis}\n` : ''),
      );
      // 关联法条(章节测评题所在章)
      if (chapterId) {
        const cc = getChapterContext(chapterId);
        for (const l of cc?.laws ?? []) {
          allowed.push(l.id);
          sources.push(
            citeOf('solutions', l.id, {
              title: l.name,
              chapterTitle: `${l.partName} · ${l.chapterName}`,
              pdfPage: l.pdfPage,
            }),
          );
        }
      }
    }

    return {
      system: systemOf(SURVEY_EVAL_PORT.rules),
      user:
        `${companyBlock(input.context)}【问卷】${survey.title}(${survey.scope})\n\n` +
        `【作答明细】\n${blocks.join('\n\n') || '(没有作答)'}\n\n` +
        `请按以下结构输出 JSON:\n` +
        `{"findings":[{"questionId":"...","question":"...","chosen":"A","focus":"...","analysis":"...","legalBasis":["《法名》第X条"],"sourceIds":["..."],"recommendation":"..."}],` +
        `"summary":"...","nextSteps":["..."],"sourceIds":["..."]}`,
      sources,
      allowedSourceIds: allowed,
      sourceTexts,
    };
  },
  validate(output, ctx) {
    const problems: string[] = [];
    if (!Array.isArray(output?.findings)) {
      problems.push('findings 不是数组');
      return problems;
    }
    if (output.findings.length === 0) problems.push('findings 为空');
    for (const f of output.findings) {
      if (!ctx.allowedSourceIds.includes(f.questionId)) {
        problems.push(`findings 里的 questionId 不在本次上下文: ${f.questionId}`);
      }
      if (!f.sourceIds || f.sourceIds.length === 0) {
        problems.push(`发现 ${f.questionId} 没有 sourceIds`);
      }
      for (const id of f.sourceIds ?? []) {
        if (!ctx.allowedSourceIds.includes(id)) problems.push(`sourceId 越界: ${id}`);
      }
      if (AMOUNT_RE.test(f.recommendation ?? '') || AMOUNT_RE.test(f.analysis ?? '')) {
        problems.push(`发现 ${f.questionId} 出现金额 —— 疑似编造`);
      }
      // 对外文案: 不得出现出版物标识, 也不得整段照抄依据材料
      problems.push(...checkPublicity(`findings[${f.questionId}].analysis`, f.analysis));
      problems.push(...checkPublicity(`findings[${f.questionId}].focus`, f.focus));
      problems.push(...checkPublicity(`findings[${f.questionId}].recommendation`, f.recommendation));
      problems.push(...checkCopy(`findings[${f.questionId}].analysis`, f.analysis, ctx));
      problems.push(...checkCopy(`findings[${f.questionId}].focus`, f.focus, ctx));
    }
    if (AMOUNT_RE.test(output.summary ?? '')) problems.push('summary 出现金额 —— 疑似编造');
    problems.push(...checkPublicity('summary', output.summary));
    problems.push(...checkCopy('summary', output.summary, ctx));
    for (const s of output.nextSteps ?? []) problems.push(...checkPublicity('nextSteps', s));
    return problems;
  },
};

// =====================================================
// 端口 3: 图表工具
// =====================================================

export type ToolPickInput = {
  scenario: string;
  chapterId?: string;
  kinds?: Array<'flowchart' | 'template' | 'table'>;
  topK?: number;
  context?: PortContext;
};

export type ToolPickOutput = {
  picks: Array<{
    id: string;
    kind: 'flowchart' | 'template' | 'table';
    title: string;
    why: string;
    image?: { file: string; servedAs: string };
  }>;
  guidance: string;
  sourceIds: string[];
  citations: SourceRef[];
  disclaimer: string;
};

export const TOOL_PICK_PORT: PortDefinition<ToolPickInput, ToolPickOutput> = {
  id: 'PORT_TOOL_PICK',
  title: '图表工具',
  purpose: '按企业场景, 从 33 张流程图 + 55 套范本 + 16 张表里挑出该用的那几件',
  dataset: 'charts-tools',
  rules: [
    '只推荐**清单里真实存在**的条目(id 必须原样给出)。',
    '流程图是图片资产, 你只能"指出该看哪张图", **不许描述图里的内容**(你没看过图)。',
    '范本是**模板**: 说明"这个模板怎么用、填什么", 不许替客户把内容填好再当结论。',
    '⚠ 范本的【说明】/【适用】/【基本要素】/【法律风险】是**依据材料**, ' +
      '你只能**用自己的话概括**这个模板的用途与填法, **不许照抄原话**。',
    '不许编造金额。',
    '⚠ 输出里**不许出现任何出版物名称、书名或出版方**(包括"本书""该指南"这类说法)。',
  ],
  buildContext(input) {
    const d = loadDatasets();
    const idx = getIndex();
    const kinds = input.kinds ?? ['flowchart', 'template', 'table'];
    const topK = input.topK ?? 5;
    const sources: SourceRef[] = [];
    const allowed: string[] = [];
    const blocks: string[] = [];

    const hits = searchTools(input.scenario, { chapterId: input.chapterId, topK });
    const sourceTexts: Record<string, string> = {};
    for (const h of hits) {
      if (!kinds.includes('template')) continue;
      allowed.push(h.item.id);
      sourceTexts[h.item.id] = [h.item.title, ...Object.values(h.item.fields)].join('\n');
      sources.push(citeOf('charts-tools', h.item.id, { title: h.item.title, chapterTitle: h.item.chapterName, pdfPage: h.item.pdfPage }));
      blocks.push(
        `【实用工具 ${h.item.id}】${h.item.title}(${h.item.partName} · ${h.item.chapterName})\n` +
          Object.entries(h.item.fields)
            .map(([k, v]) => `【${k}】${v}`)
            .join('\n'),
      );
    }

    if (kinds.includes('flowchart')) {
      const charts = d['charts-tools'].charts.filter(
        (c) => !input.chapterId || c.chapterId === input.chapterId,
      );
      for (const c of charts) {
        allowed.push(c.id);
        sources.push(citeOf('charts-tools', c.id, { title: c.title, chapterTitle: `${c.partName} · ${c.chapterName}`, pdfPage: c.pdfPage }));
      }
      blocks.push(
        `【流程图清单】(只给标题与 id, 不要描述图内容)\n` +
          charts.map((c) => `- ${c.id} ${c.title}(${c.chapterName})`).join('\n'),
      );
    }

    if (kinds.includes('table')) {
      const tables = d['charts-tools'].tables.filter(
        (t) => !input.chapterId || t.chapterId === input.chapterId,
      );
      for (const t of tables) {
        allowed.push(t.id);
        sources.push(citeOf('charts-tools', t.id, { title: t.title, chapterTitle: t.chapterName, pdfPage: t.pdfPage }));
      }
      blocks.push(
        `【表格清单】\n` +
          tables.map((t) => `- ${t.id} ${t.title}(表 ${t.no}, ${t.chapterName}) 表头: ${t.headers.join(' / ')}`).join('\n'),
      );
    }

    return {
      system: systemOf(TOOL_PICK_PORT.rules),
      user:
        `${companyBlock(input.context)}【企业场景】\n${input.scenario}\n\n` +
        `【可选工具】\n${blocks.join('\n\n') || '(无)'}\n\n` +
        `请按以下结构输出 JSON:\n` +
        `{"picks":[{"id":"...","kind":"template|flowchart|table","title":"...","why":"..."}],` +
        `"guidance":"...","sourceIds":["..."]}`,
      sources,
      allowedSourceIds: allowed,
      sourceTexts,
    };
  },
  validate(output, ctx) {
    const problems: string[] = [];
    const idx = getIndex();
    if (!Array.isArray(output?.picks)) {
      problems.push('picks 不是数组');
      return problems;
    }
    if (output.picks.length === 0) problems.push('picks 为空');
    for (const p of output.picks) {
      const known =
        idx.tools.has(p.id) || idx.charts.has(p.id) || idx.tables.has(p.id);
      if (!known) problems.push(`picks 里的 id 不存在: ${p.id}`);
      if (!ctx.allowedSourceIds.includes(p.id)) {
        problems.push(`pick 的 id 不在本次上下文: ${p.id}`);
      }
      if (p.kind === 'flowchart') {
        const c = idx.charts.get(p.id);
        if (!c) {
          problems.push(`flowchart id 不存在: ${p.id}`);
        } else if (!p.image?.servedAs) {
          problems.push(`flowchart ${p.id} 缺 image.servedAs`);
        }
      }
      if (AMOUNT_RE.test(p.why ?? '')) problems.push(`pick ${p.id} 的理由里出现金额 —— 疑似编造`);
      problems.push(...checkPublicity(`picks[${p.id}].why`, p.why));
      problems.push(...checkCopy(`picks[${p.id}].why`, p.why, ctx));
    }
    problems.push(...checkPublicity('guidance', output?.guidance));
    problems.push(...checkCopy('guidance', output?.guidance, ctx));
    return problems;
  },
};

// =====================================================
// 端口 4: 解决方案
// =====================================================

export type SolutionPlanInput = {
  chapterId: string;
  context?: PortContext;
};

export type SolutionPlanOutput = {
  steps: Array<{ text: string; sourceId: string }>;
  legalBasis: string[];
  toolIds: string[];
  chartIds: string[];
  tableIds: string[];
  sourceIds: string[];
  citations: SourceRef[];
  disclaimer: string;
};

export const SOLUTION_PLAN_PORT: PortDefinition<SolutionPlanInput, SolutionPlanOutput> = {
  id: 'PORT_SOLUTION_PLAN',
  title: '解决方案',
  purpose: '把某章的操作指引变成可执行的分步方案, 并挂上法条与工具',
  dataset: 'solutions',
  rules: [
    '步骤必须来自该章【操作指引】, 不许自己发明流程。',
    '⚠ 【操作指引】是**依据材料**, 不是可直接展示的文字 —— ' +
      '你要**用自己的话把每一步写清楚**(动作 + 谁来做 + 留什么痕), **不许整段照抄**。',
    '每一步都要带 sourceId(指向该章 solution 的 id 或其下的 qa/assessment id)。',
    '金额留给站点的 impact-engine 按 impactKey 口径算, **你一个数字都不许编**。',
    '法条只引用本章列出的, 认不出的法律名不许换成别的法。',
    '⚠ 输出里**不许出现任何出版物名称、书名或出版方**(包括"本书""该指南"这类说法)。',
  ],
  buildContext(input) {
    const cc = getChapterContext(input.chapterId);
    const sources: SourceRef[] = [];
    const allowed: string[] = [];
    if (!cc) {
      return {
        system: systemOf(SOLUTION_PLAN_PORT.rules),
        user: `【章节】${input.chapterId}(不存在)`,
        sources,
        allowedSourceIds: allowed,
      };
    }
    const sol = cc.solution!;
    allowed.push(sol.id);
    // 比对基准: 指引正文 —— 模型不许整段照抄
    const sourceTexts: Record<string, string> = { [sol.id]: `${sol.overview}\n${sol.body}` };
    sources.push(
      citeOf('solutions', sol.id, {
        title: `${sol.partName} · ${sol.chapterName}`,
        pdfPage: sol.pdfPage,
      }),
    );

    const lawBlock: string[] = [];
    for (const l of cc.laws) {
      allowed.push(l.id);
      sources.push(
        citeOf('solutions', l.id, {
          title: l.name,
          chapterTitle: `${l.partName} · ${l.chapterName}`,
          pdfPage: l.pdfPage,
        }),
      );
      lawBlock.push(`【法条 ${l.id}】${l.name}\n${articleRefs(l, 6).join(' / ')}`);
    }

    const toolBlock = cc.tools
      .map((t) => `- ${t.id} ${t.title}(${Object.values(t.fields).slice(0, 2).join(' / ')})`)
      .join('\n');
    for (const t of cc.tools) {
      allowed.push(t.id);
      sources.push(citeOf('charts-tools', t.id, { title: t.title, chapterTitle: t.chapterName, pdfPage: t.pdfPage }));
    }
    const chartBlock = cc.charts.map((c) => `- ${c.id} ${c.title}`).join('\n');
    for (const c of cc.charts) {
      allowed.push(c.id);
      sources.push(citeOf('charts-tools', c.id, { title: c.title, chapterTitle: c.chapterName, pdfPage: c.pdfPage }));
    }
    const tableBlock = cc.tables.map((t) => `- ${t.id} ${t.title}`).join('\n');
    for (const t of cc.tables) {
      allowed.push(t.id);
      sources.push(citeOf('charts-tools', t.id, { title: t.title, chapterTitle: t.chapterName, pdfPage: t.pdfPage }));
    }

    return {
      system: systemOf(SOLUTION_PLAN_PORT.rules),
      user:
        `${companyBlock(input.context)}【章节】${sol.partName} · ${sol.chapterName}\n\n` +
        `【操作指引原文】\n${sol.overview}\n${sol.body}\n\n` +
        `【本章法条】\n${lawBlock.join('\n') || '(无)'}\n\n` +
        `【可配工具】\n${toolBlock || '(无)'}\n` +
        `【可配流程图】\n${chartBlock || '(无)'}\n` +
        `【可配表格】\n${tableBlock || '(无)'}\n\n` +
        `请按以下结构输出 JSON:\n` +
        `{"steps":[{"text":"...","sourceId":"sol-..."}],"legalBasis":["《法名》第X条"],` +
        `"toolIds":["..."],"chartIds":["..."],"tableIds":["..."],"sourceIds":["..."]}`,
      sources,
      allowedSourceIds: allowed,
      sourceTexts,
    };
  },
  validate(output, ctx) {
    const problems: string[] = [];
    if (!Array.isArray(output?.steps) || output.steps.length === 0) {
      problems.push('steps 为空');
    }
    for (const s of output?.steps ?? []) {
      if (!s.sourceId) problems.push('有步骤没带 sourceId');
      else if (!ctx.allowedSourceIds.includes(s.sourceId)) {
        problems.push(`步骤的 sourceId 越界: ${s.sourceId}`);
      }
      if (AMOUNT_RE.test(s.text ?? '')) problems.push(`步骤里出现金额 —— 疑似编造: ${s.text.slice(0, 30)}`);
      problems.push(...checkPublicity('steps', s.text));
      problems.push(...checkCopy('steps', s.text, ctx));
    }
    for (const id of [...(output?.toolIds ?? []), ...(output?.chartIds ?? []), ...(output?.tableIds ?? [])]) {
      if (!ctx.allowedSourceIds.includes(id)) problems.push(`关联 id 越界: ${id}`);
    }
    for (const b of output?.legalBasis ?? []) {
      if (!/^《.+》第.+条/.test(b)) problems.push(`legalBasis 格式不对: ${b}`);
    }
    return problems;
  },
};

// =====================================================
// 端口注册表
// =====================================================

export const AI_PORTS = {
  PORT_QA_ANSWER: QA_ANSWER_PORT,
  PORT_SURVEY_EVAL: SURVEY_EVAL_PORT,
  PORT_TOOL_PICK: TOOL_PICK_PORT,
  PORT_SOLUTION_PLAN: SOLUTION_PLAN_PORT,
} as const;

export type AiPortId = keyof typeof AI_PORTS;

/** 供适配层用: 把输出里的 JSON 文本解出来 */
export function parseJsonOutput<T>(raw: string): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : trimmed;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型输出里找不到 JSON 对象');
  return JSON.parse(body.slice(start, end + 1)) as T;
}

export { BASE_DISCLAIMER };
