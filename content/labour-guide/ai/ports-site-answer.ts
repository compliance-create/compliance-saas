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
import { PUBLICITY_PATTERNS } from './ports';
// ⚠ 2026-12-01: 统一法条表 (src/lib/law-registry.ts)。
//   展示层的法条是**书内快照**, 里面还带着整部已废止的规范
//   (《…适用法律若干问题的解释(四)》法释〔2013〕4号, 已于 2021-01-01 整体废止)。
//   展示层是生成文件改不得, 所以在**端口装配时**按注册表把整部规范剔掉 ——
//   不剔的话, 它会进 legalBasis 池, 模型就会拿一份已经不能用的文件当依据。
import { isLawUsable } from '../../../src/lib/law-registry';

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
  /**
   * ⚠ **自修复重试**用: 上一条回答的校验问题(由路由在重试时传入)。
   *   装配进 prompt, 让模型知道上一条为什么不合格。
   */
  repairHint?: string;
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

// ---------- 期限/比例类数字 ----------

/**
 * 归一化后的单位。
 * ⚠ 只收"会构成法律结论"的单位 —— 期限/比例/倍数。
 *   计数类(次/项/人)不收: 误伤概率高, 危害也小得多。
 */
const NUM_UNITS: Record<string, string> = {
  个月: '月',
  月: '月',
  星期: '周',
  周: '周',
  天: '天',
  日: '天',
  小时: '时',
  时: '时',
  年: '年',
  '%': '%',
  '％': '%',
  倍: '倍',
};

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** 中文数词 -> 数值(覆盖 1~99; 期限数字都在这个量级) */
export function parseCnNumber(s: string): number | null {
  if (!s) return null;
  if (s.length === 1) return CN_DIGIT_MAP[s] ?? null;
  const tenIdx = s.indexOf('十');
  if (tenIdx >= 0) {
    const tens = tenIdx === 0 ? 1 : (CN_DIGIT_MAP[s[tenIdx - 1]] ?? null);
    if (tens == null) return null;
    const rest = s.slice(tenIdx + 1);
    const ones = rest ? (CN_DIGIT_MAP[rest] ?? null) : 0;
    if (ones == null) return null;
    return tens * 10 + ones;
  }
  let v = 0;
  for (const ch of s) {
    const d = CN_DIGIT_MAP[ch];
    if (d == null) return null;
    v = v * 10 + d;
  }
  return v;
}

/**
 * 提取一段文字里的"期限/比例类数字"。
 *
 * @returns Map<归一化 token, 原文形态>
 *   归一化 token 形如 "6月" / "1年" / "3年" / "1/3" / "2倍"。
 *   归一化的意义: 材料写"六个月"、模型答"6个月" → 必须认成同一个数,
 *   否则会把**引用材料里同一个数字**误判成"编造"。
 *
 * ⚠ 序数不算数量: "第一年"里的"一"是序数, 跳过(否则会凭空多出一个"1年")。
 */
export function extractDurationNumbers(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const s = String(text ?? '');

  const push = (norm: string, raw: string) => {
    if (!out.has(norm)) out.set(norm, raw);
  };

  // 阿拉伯数字 + 单位
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*(个月|月|星期|周|天|日|小时|时|年|%|％|倍)/g)) {
    const unit = NUM_UNITS[m[2]] ?? m[2];
    push(`${Number(m[1])}${unit}`, m[0].trim());
  }

  // 中文数词 + 单位(跳过序数)
  for (const m of s.matchAll(/([零一二两三四五六七八九十]{1,3})\s*(个月|月|星期|周|天|日|小时|时|年|倍)/g)) {
    const prev = m.index > 0 ? s[m.index - 1] : '';
    if (prev === '第') continue; // 序数(第一年), 不是数量
    const n = parseCnNumber(m[1]);
    if (n == null) continue;
    const unit = NUM_UNITS[m[2]] ?? m[2];
    push(`${n}${unit}`, m[0].trim());
  }

  // 分数(三分之一 / 三分之二)
  // ⚠ 中文分数是"**分母**分之分子": 三分之一 = 1/3, 别写成 3/1。
  for (const m of s.matchAll(/([零一二两三四五六七八九十]{1,3})\s*分之\s*([零一二两三四五六七八九十]{1,3})/g)) {
    const a = parseCnNumber(m[1]);
    const b = parseCnNumber(m[2]);
    if (a == null || b == null || a === 0) continue;
    push(`${b}/${a}`, m[0].trim());
  }

  return out;
}

// =====================================================
// 档位区间: 事实抽取 / 区间比较 / 上限声明
// =====================================================
//
// ⚠ 为什么需要这一层(2026-11-28 生产实测连续踩到三次):
//   ① 模型把材料里的"三个月以上不满一年"压缩成"一至三年" —— 区间边界被改写;
//   ② 模型按**字面**挑档: 问"三年合同"它抓到"不满三年"那一档(错), 问"一年期"抓到"不满一年"(错);
//   ③ 模型回显用户问句里的期限("五年合同") —— 旧版数字白名单把回显也当成"编造" -> 整条 422。
//
//   数字白名单管不了①②(数字本身都在材料里), 所以必须有**区间级**的校验。

/** 档位单位 -> 月数(区间比较的统一口径) */
const TIER_UNIT_MONTHS: Record<string, number> = {
  月: 1,
  年: 12,
  周: 0.25,
  天: 1 / 30,
  时: 1 / 720,
};

/** 边界事实: 月数 + 关系(gte=含下界 / lt=不含上界 / to=闭区间端点) + 原文 */
export type TierFact = { months: number; rel: 'gte' | 'lt' | 'to'; raw: string };

/** 区间(单位: 月)。缺省边界用 ±Infinity */
export type TierInterval = { lo: number; loInc: boolean; hi: number; hiInc: boolean };

export type TierStatement = {
  facts: TierFact[];
  interval: TierInterval | null;
  /** 该档适用区间的**原文**(如 "一年以上、不满三年") —— 报错与重试提示要用它 */
  rangeRaw: string;
  /** 该档的上限(以月计); 比例/倍数/无上限时为 null */
  limitMonths: number | null;
  /** 上限的归一化 token(如 "6月") */
  limitToken: string;
  /** 上限原文 */
  limitRaw: string;
};

const CN_NUM_CHARS = '零一二两三四五六七八九十百';

/** 数字 -> 数值(阿拉伯数字与中文数词都收) */
function parseAnyNumber(s: string): number | null {
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  return parseCnNumber(s);
}

/** 单位原文 -> 归一化单位 */
function tierUnitName(raw: string | undefined): string | null {
  if (!raw) return null;
  if (raw === '个月') return '月';
  if (raw === '星期') return '周';
  if (raw === '小时') return '时';
  return raw;
}

/** 单位原文 -> 月数 */
function tierUnitMonths(raw: string | undefined): number | null {
  const u = tierUnitName(raw);
  if (!u) return null;
  const v = TIER_UNIT_MONTHS[u];
  return v == null ? null : v;
}

/**
 * 抽出一段文字里的**边界事实**(数词 + 单位 + 关系)。
 *
 * 形状:
 *   三个月以上  → {3月, gte}
 *   不满一年    → {12月, lt}
 *   一年至三年  → {12月, to} + {36月, to}
 */
export function extractTierFacts(text: string): TierFact[] {
  const s = String(text ?? '').replace(/\s+/g, '');
  const facts: TierFact[] = [];
  const NUM = `[${CN_NUM_CHARS}\\d]+`;
  const UNIT = '(?:个月|月|星期|周|日|天|小时|时|年)';

  // ① 闭区间写法: "一年至三年" / "3年至5年"
  //    ⚠ 两侧**至少一侧**要带单位, 否则会误抓日期("2026-11")。
  for (const m of s.matchAll(new RegExp(`(${NUM})(?:${UNIT})?(至|到|~|～|—|–|-)(${NUM})(?:${UNIT})?`, 'g'))) {
    const head = m[0].match(new RegExp(`^(${NUM})(${UNIT})?`));
    const tail = m[0].match(new RegExp(`(${NUM})(${UNIT})$`));
    const u1 = tierUnitMonths(head?.[2]);
    const u2 = tierUnitMonths(tail?.[2]);
    const n1 = parseAnyNumber(m[1]);
    const n2 = parseAnyNumber(m[3]);
    if (n1 == null || n2 == null) continue;
    const unit1 = u1 ?? u2;
    const unit2 = u2 ?? u1;
    if (unit1 == null || unit2 == null) continue;
    facts.push({ months: n1 * unit1, rel: 'to', raw: m[0] });
    facts.push({ months: n2 * unit2, rel: 'to', raw: m[0] });
  }

  // ② 数词 + 单位 + 关系(以上 / 超过 / 不少于 …)
  for (const m of s.matchAll(new RegExp(`(${NUM})(${UNIT})(及以上|以上|超过|超出|不少于|不低于|至少|高于)`, 'g'))) {
    const n = parseAnyNumber(m[1]);
    const mo = tierUnitMonths(m[2]);
    if (n == null || mo == null) continue;
    facts.push({ months: n * mo, rel: 'gte', raw: m[0] });
  }

  // ③ 关系 + 数词 + 单位(不满 / 不足 / 少于 / 以下 / 以内 …)
  for (const m of s.matchAll(
    new RegExp(`(及以上|以上|超过|超出|不少于|不低于|至少|高于|不满|不足|少于|低于|以下|以内)(${NUM})(${UNIT})`, 'g'),
  )) {
    const n = parseAnyNumber(m[2]);
    const mo = tierUnitMonths(m[3]);
    if (n == null || mo == null) continue;
    facts.push({ months: n * mo, rel: 'lt', raw: m[0] });
  }

  return facts;
}

/** 边界事实 -> 区间 */
export function tierIntervalFromFacts(facts: TierFact[]): TierInterval | null {
  const gte = facts.filter((f) => f.rel === 'gte').map((f) => f.months);
  const lt = facts.filter((f) => f.rel === 'lt').map((f) => f.months);
  const to = facts.filter((f) => f.rel === 'to').map((f) => f.months);
  if (to.length >= 2) {
    const lo = Math.min(to[0], to[1]);
    const hi = Math.max(to[0], to[1]);
    return { lo, loInc: true, hi, hiInc: true };
  }
  if (gte.length === 0 && lt.length === 0) return null;
  return {
    lo: gte.length ? Math.min(...gte) : -Infinity,
    loInc: true,
    hi: lt.length ? Math.min(...lt) : Infinity,
    hiInc: false,
  };
}

/** 两个区间是否有交集(含端点开闭) */
export function intervalsOverlap(a: TierInterval, b: TierInterval): boolean {
  const loMax = Math.max(a.lo, b.lo);
  const hiMin = Math.min(a.hi, b.hi);
  if (loMax > hiMin) return false;
  if (loMax < hiMin) return true;
  // 端点重合: 该点必须被两边都包含才算重叠
  const loInc = a.lo === loMax ? a.loInc : b.loInc;
  const hiInc = a.hi === hiMin ? a.hiInc : b.hiInc;
  return loInc && hiInc;
}

/** 某个时长是否落在区间内 */
export function pointInInterval(months: number, iv: TierInterval): boolean {
  if (months < iv.lo) return false;
  if (months > iv.hi) return false;
  if (months === iv.lo && !iv.loInc) return false;
  if (months === iv.hi && !iv.hiInc) return false;
  return true;
}

/** 上限标记(后面跟着数字的才算一条档位) */
const TIER_LIMIT_MARKER = /(最多|最长|至多|不得超过|不超过|不得多于|不得高于|上限)/g;

/**
 * "法律上限"的严格措辞 —— 只有这些说法算**法律结论**, 才拿去比数字白名单。
 * ⚠ 为什么不把"能约定"算进来: "合同能约定三年"是在说**合同期限**,
 *   不是在说法定上限, 拿它去比白名单会误伤(与"回显用户期限"是同一类坑)。
 */
const STRICT_CLAIM_MARKER = /(最多|最长|至多|不得超过|不超过|不得多于|不得高于|上限|约定为|约定在)/g;

/**
 * "约定期限"的宽松措辞 —— 只用于**档位比对**(问题里的期限该落在哪一档),
 * 不参与数字白名单核对。
 */
const SOFT_CLAIM_MARKER = /(能约定|可以约定|可约定)/g;

/** 解析标记后面紧跟的上限 */
function parseLimitAfter(s: string, pos: number): { months: number | null; token: string; raw: string } | null {
  const tail = s.slice(pos, pos + 14);
  const m = tail.match(
    /^(?:为|是|在|得|即|最多|仅|只|应|该|不得超过|不超过|不得多于|不得高于)?\s*([零一二两三四五六七八九十百\d]+)\s*(个月|月|星期|周|日|天|小时|时|年|倍|%|％)/,
  );
  if (!m) return null;
  const n = parseAnyNumber(m[1]);
  if (n == null) return null;
  const token = `${n}${NUM_UNITS[m[2]] ?? m[2]}`;
  // ⚠ 上限的月数 = 数值 × 单位月数; 倍数/百分比不是期限 -> null(不参与区间比较)
  const unitMonths = tierUnitMonths(m[2]);
  return { months: unitMonths == null ? null : n * unitMonths, token, raw: m[0].trim() };
}

/**
 * 把一段文字拆成若干条"档位陈述"(区间 + 上限)。
 * 切分锚点是**上限标记**: 标记之前的那段文字就是这一档的适用区间。
 */
export function extractTierStatements(text: string): TierStatement[] {
  const s = String(text ?? '').replace(/\s+/g, '');
  const out: TierStatement[] = [];
  let last = 0;
  TIER_LIMIT_MARKER.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TIER_LIMIT_MARKER.exec(s))) {
    const before = s.slice(last, m.index);
    last = m.index + m[0].length;
    const limit = parseLimitAfter(s, last);
    if (!limit) continue;
    const facts = extractTierFacts(before);
    out.push({
      facts,
      interval: tierIntervalFromFacts(facts),
      rangeRaw: [...new Set(facts.map((f) => f.raw))].join('、'),
      limitMonths: limit.months,
      limitToken: limit.token,
      limitRaw: limit.raw,
    });
  }
  return out;
}

/**
 * 抽出答案里**作为法律上限出现**的数字。
 *
 * ⚠ 为什么只看"上限声明"(2026-11-28 实测):
 *   旧实现把答案里**所有**期限数字都拿去比材料白名单, 结果用户问
 *   "五年合同试用期最长多久", 模型回显"五年" -> 判红 -> 422。
 *   回显用户自己说的期限**不是编造**, 只有"作为法律结论说出来的上限"才需要核对。
 *
 * @returns [{ token, months, raw }] token 与 extractDurationNumbers 的归一化口径一致
 */
export function extractLimitClaims(
  text: string,
): { token: string; months: number | null; raw: string; strict: boolean }[] {
  const s = String(text ?? '').replace(/\s+/g, '');
  const out: { token: string; months: number | null; raw: string; strict: boolean }[] = [];
  const scan = (re: RegExp, strict: boolean) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const limit = parseLimitAfter(s, m.index + m[0].length);
      if (!limit) continue;
      out.push({ token: limit.token, months: limit.months, raw: limit.raw, strict });
    }
  };
  scan(STRICT_CLAIM_MARKER, true);
  scan(SOFT_CLAIM_MARKER, false);
  return out;
}

/**
 * 抽出**问题里**的具体合同期限(以月计)。
 * 用于: 用户问"三年合同…"时, 答案必须给出材料里三年那一档的上限。
 */
export function extractQuestionDurations(question: string): number[] {
  const s = String(question ?? '').replace(/\s+/g, '');
  const out: number[] = [];
  const NUM = `[${CN_NUM_CHARS}\\d]+`;
  const UNIT = '(?:个月|月|星期|周|日|天|小时|时|年)';
  for (const m of s.matchAll(new RegExp(`(${NUM})(${UNIT})`, 'g'))) {
    const n = parseAnyNumber(m[1]);
    const mo = tierUnitMonths(m[2]);
    if (n == null || mo == null) continue;
    out.push(n * mo);
  }
  // "半年" = 6 个月
  if (/半年/.test(s)) out.push(6);
  return [...new Set(out)];
}

/** 问题是不是"档位类"问题(问上限/多久/几个月) */
export function isTierQuestion(question: string): boolean {
  return /最长|最多|上限|多久|多长时间|多长|最久|最高|几个月|多几个月/.test(String(question ?? ''));
}

// =====================================================
// 措辞一致性 —— 软问题检查 (2026-11-29)
// =====================================================
// ⚠⚠ 为什么单独搞一层「软问题」, 而不是塞进 validate:
//   validate 判红 = 整条回答 422 = **用户什么也拿不到**(功能不可用)。
//   措辞不顺、漏写一条禁止性结论 —— 这些是"可修复"的问题, 不是"不可用"。
//   → 判红会把好答案变成 422, 误伤代价远大于漏放(2026-11-28 已吃过这个亏)。
//   → 所以: **软问题不判红**, 只用来触发一次自修复重试; 重试后仍有问题也照常返回。
//
// ⚠ 提示词里的「第一句必须是取决于」与「禁止性结论也要一并写」此前**只写在 rules 里**,
//   validate 的 10 条检查一条都没管 —— 模型没照做时无人拦截, 守卫照样全绿。
//   本模块就是那两条规则的**机械 counterpart**。
// =====================================================

/**
 * 条件限定语 —— 答案里出现这些, 说明它已经说清"取决于什么"。
 * ⚠ 只收**真正的条件措辞**, 不收"分档""具体如下"这类弱信号 ——
 *   弱信号会让"上限 + 完整分档"的答案也被误报。
 */
const CONDITION_MARKER =
  /(取决于|视合同期限|视期限|视情况|以合同期限为准|按合同期限|根据合同期限|以期限为准|按期限长短)/;

/** 禁止性措辞 */
const PROHIBITION_KEYWORD = /(不得|不能|不可以|不允许|禁止|无权)/;

/**
 * 软检查一次最多带多少条禁止性结论。
 * ⚠ 软问题会整条进重试提示语 —— 条数太多会把提示语淹没, 也放大误报面。
 */
export const MAX_PROHIBITIONS = 6;

/**
 * 从**材料**里抽出"禁止性结论"的分句。
 *
 * ⚠⚠ 只喂**表现(issue)**文本, ���**不喂建议动作(action)**:
 *   action 里会出现"把禁止约定试用期的几种情形写进合同审核要点"这种**元叙述** ——
 *   它提到"禁止", 但它不是一条法律结论, 拿它去要求模型复述会得到莫名其妙的重试。
 *   (实测 2026-11-29: 这正是第一版抽取会误报的地方。)
 */
export function extractProhibitions(issueTexts: string[]): string[] {
  const out: string[] = [];
  for (const t of issueTexts) {
    for (const raw of String(t ?? '').split(/[；;。！!？?\n]/)) {
      const c = raw.trim();
      if (!c) continue;
      // ⚠ 必须"禁止性动词 + 后续内容"才算结论; 孤零零一个"禁止"不算
      if (!/(不得|不能|不可以|不允许|禁止|无权)[^，。；;、]{2,24}/.test(c)) continue;
      out.push(c);
    }
  }
  return [...new Set(out)];
}

/** 这条禁止性结论, 在答案里算不算写到了 */
function prohibitionCovered(answer: string, clause: string): boolean {
  const a = answer.replace(/\s+/g, '');
  const c = clause.replace(/\s+/g, '');
  // 路径① 核心动词短语原样出现(允许模型换个主语/换数字)
  const after = c.replace(/^.*?(不得|不能|不可以|不允许|禁止|无权)/, '');
  if (after.length >= 3 && a.includes(after)) return true;
  // 路径② 换了说法: 数字 + 禁止性措辞 都在答案里
  if (PROHIBITION_KEYWORD.test(a)) {
    const nums = c.match(/[零一二两三四五六七八九十百]{1,3}(?=个月|年|天|日|周)|(?<=[^\d])\d+(?=[^\d])/g);
    if (nums && nums.some((n) => a.includes(n))) return true;
  }
  return false;
}

/**
 * 答案里**第一个**"作为法律上限说出来的数字"的位置。
 * ⚠ 与 extractLimitClaims 同一套口径: 标记后面必须紧跟数字才算上限声明。
 *   所以"试用期最长取决于合同期限"里的"最长"**不算**上限声明(后面是"取决于")。
 */
function firstStrictClaimPos(answer: string): number {
  const a = answer.replace(/\s+/g, '');
  const re = /(最多|最长|至多|不得超过|不超过|不得多于|不得高于|上限)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(a))) {
    const tail = a.slice(m.index + m[0].length, m.index + m[0].length + 14);
    if (/^(?:为|是|在|得|即|最多|仅|只|应|该)?[零一二两三四五六七八九十百\d]+/.test(tail)) {
      return m.index;
    }
  }
  return -1;
}

/**
 * 检出答案的**措辞问题**(软问题)。返回空数组 = 措辞没问题。
 *
 * ⚠⚠ 只在**通用档位问题**(问上限但没点具体合同期限)上生效 —— 见函数体里的说明。
 *
 * 检三类:
 *   ① 上限式导语: 先给一个最大值, 再说"取决于什么"。
 *      规则原文:「第一句必须是"取决于<条件>"…只写"最长为X"属于错答」。
 *      生产实测(2026-11-29)的实际形态:
 *        「试用期最长为六个月，取决于合同期限：三个月以上、不满一年的最长一个月；…」
 *        —— 限定语与上限同句、内容完整, 但顺序把上限放在了最前面。
 *   ①b 压根没说这个上限取决于什么(材料有 ≥2 档时)。
 *   ② 漏写禁止性结论: 材料里写了"不得约定", 答案里没写。
 *      ⚠ 禁止性结论只取**同一条既写了档位上限的材料**里的那些,
 *        否则问"产假最长多少天"也会被要求复述陪产假条款(实测误报)。
 */
export function detectToneIssues(answer: string, ctx: PortPromptContext): string[] {
  const issues: string[] = [];
  const a = String(answer ?? '').replace(/\s+/g, '');
  if (!a) return issues;

  const question = ctx.question ?? '';
  const qDurations = extractQuestionDurations(question);
  // ⚠⚠ **通用档位问题** = 问上限/多久, 但**没有**点具体合同期限。
  //   三类措辞检查**全部**挂在这个闸下:
  //   · 问"一年期合同试用期最长多久"时, 答案只需给"一年以上、不满三年"那一档,
  //     要求它写"取决于合同期限"(①/①b)或复述禁止性结论(②)都是**过度要求** ——
  //     实测(2026-11-29)正是这么误报过一次。
  //   · 提示词里对应的两条要求也只在通用档位场景下成立:
  //     rule「第一句必须是取决于<条件>」与 rule「问题里出现具体期限时先说明落在哪一档」
  //     是**互斥场景**, 不是同一场景的两种说法。
  const isGeneralTierQuestion = isTierQuestion(question) && qDurations.length === 0;
  if (!isGeneralTierQuestion) return issues;

  // ---------- 材料自己的档位上限(归一化口径与数字白名单一致) ----------
  const tierLimits = (ctx.tierTable ?? []).filter((t) => t.limitMonths != null);
  const tierLimitTokens = new Set(tierLimits.map((t) => t.limitToken));
  /** 答案里出现的"作为上限说出来的"档位数字 */
  const answerClaims = extractLimitClaims(a);
  /** 答案里**确实在讲这个档位** = 出现了材料档位里的某个上限数字 */
  const mentionsTierLimit = answerClaims.some((c) => tierLimitTokens.has(c.token));

  // ---------- ① 上限式导语 ----------
  const claimPos = firstStrictClaimPos(a);
  const condPos = a.search(CONDITION_MARKER);
  if (claimPos >= 0 && condPos >= 0 && claimPos < condPos) {
    issues.push(
      '第一句先给了上限(「最长/最多为X」), 再说「取决于什么」—— ' +
        '请把条件限定语放到最前面, 形如「取决于合同期限: 三个月以上、不满一年的最长一个月; …」',
    );
  }

  // ---------- ①b 压根没说这个上限取决于什么 ----------
  // ⚠ 只在"材料确实有 ≥2 档上限"时才提 —— 材料只有一档时, 本来就没有"取决于什么"。
  // ⚠ 答案里已经**逐档给了区间**的(形如"三个月以上不满一年的最长一个月")不报 ——
  //   它已经让用户知道每档各有条件, 再逼它写"取决于"属于过度要求。
  const answerTiers = extractTierStatements(a);
  const answerHasInterval = answerTiers.some((t) => t.interval != null);
  if (tierLimitTokens.size >= 2 && answerClaims.length > 0 && condPos < 0 && !answerHasInterval) {
    issues.push(
      '只给了一个上限, 没说它「取决于什么」—— 请先说清适用条件(如"取决于合同期限"), ' +
        '再逐档列出各档上限',
    );
  }

  // ---------- ② 漏写禁止性结论 ----------
  // ⚠⚠ 再加两道闸, 少一道就会张冠李戴:
  //   ① 只在**答案确实在讲这个档位**时查 —— 否则问"工资多久发一次"
  //      也会被要求复述试用期条款, 那是跑题不是严谨;
  //   ② 禁止性结论本身只来自**同一条既写了档位上限的材料**(见 buildContext)。
  if (tierLimitTokens.size > 0 && mentionsTierLimit) {
    for (const clause of ctx.prohibitions ?? []) {
      if (!prohibitionCovered(a, clause)) {
        issues.push(
          `漏掉了依据材料里的禁止性结论「${clause}」—— 对短合同/特定情形, ` +
            `「根本不能约定」比「最长几个月」更要紧, 请一并写上`,
        );
      }
    }
  }

  return issues;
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

/**
 * 自修复重试时, 回喂给模型的提示语。
 *
 * ⚠⚠ **硬问题与软问题必须分开说**:
 *   对软问题说"未通过内容校验"会让模型以为**内容错了** —— 它可能因此把
 *   本来正确的结论改错(比如把"最长六个月, 取决于合同期限"改成不含条件的版本)。
 *   那比不改更糟。
 *   → 硬问题说"未通过内容校验"; 软问题说"内容本身没有被判为错误, 只是措辞可以更好"。
 *
 * ⚠ 抽成**纯函数**是为了可测: 守卫与真模型回归都调它,
 *   不用在路由里抄一遍 —— 抄一遍就会出现"路由抄漏了, 守卫却全绿"。
 */
export function buildRepairHint(problems: string[], softIssues: string[]): string {
  const hard = Array.isArray(problems) ? problems : [];
  const soft = Array.isArray(softIssues) ? softIssues : [];
  const lines: string[] = [];
  if (hard.length) {
    lines.push('你上一条回答未通过内容校验, 原因如下:');
    for (const p of hard) lines.push(`- ${p}`);
  }
  if (soft.length) {
    if (hard.length) lines.push('');
    lines.push('你上一条回答的措辞有以下可以改进的地方(内容本身没有被判为错误):');
    for (const s of soft) lines.push(`- ${s}`);
  }
  lines.push('');
  lines.push('请**重新完整回答**, 并遵守:');
  lines.push('1) 逐档列出时**原样使用**【依据材料】里的区间限定语(如"三个月以上、不满一年"), 不要压缩成"不满一年""一至三年";');
  lines.push('2) 问题里点了具体合同期限时, 先说明它落在哪一档(用【依据材料】里的原话), 再给那一档的上限;');
  lines.push('3) 材料里分了几档就要列几档, 不要只给一个最大值;');
  lines.push('4) 材料里写明的"不得约定"类结论也要一并写进去;');
  lines.push('5) 回答"最长/最多/多久"这类问题时, **第一句先说条件限定语**(如"取决于合同期限:"), 再逐档给数值 —— 不要先把上限抛出来。');
  // ⚠⚠ JSON 坏掉是**格式问题**, 不是内容问题 —— 只说"未通过内容校验"等于没告诉模型改什么。
  //   实测(2026-11-29 真模型回归): 模型把 JSON 包在 ```json 代码块里、或在 JSON 后面又接了
  //   别的文字, 解析直接失败; 重试时它会**原样重复**同样的坏格式 -> 白白再烧一次模型调用。
  if (hard.some((p) => /不是合法 JSON/.test(p))) {
    lines.push('6) **只输出一个 JSON 对象**(形如 {"answer":"...","sourceIds":[],"legalBasis":[]}), ');
    lines.push('   不要用 ``` 代码块包起来, 不要在 JSON 前后写任何说明文字或 markdown 标题。');
  }
  return lines.join('\n');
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
    '不许编造金额、比例、时间; 需要数字时只引用材料里的数字 —— 期限分档、天数、比例、倍数都算, 材料里没有的数字不许出现。',
    '⚠⚠ **硬要求**: 回答"最长/最多/上限/多久/多长时间/最久/最高"这类问题时, **第一句必须是"取决于<条件>"**(例如"取决于合同期限"), 然后逐档列出各档数值(用【依据材料】里的原话), 最后给总上限(如"且不超过合同期限三分之一")。只写"最长为X"属于**错答** —— 它会让用户误以为所有合同都适用同一上限。',
    '⚠⚠ 用户问"最长/最多/上限/多久/多长时间/最久/最高"时, 如果材料里的上限**取决于条件**(例如按合同期限分档), 答案**必须**先说清"取决于什么", 再把每一档逐条列出, 形如「取决于合同期限: 三个月以上、不满一年的最长一个月; 一年以上、不满三年的最长两个月; 三年以上或无固定期限的最长六个月; 且不超过合同期限三分之一」。**只回一个最大值就是错答** —— 那会让用户误以为所有合同都适用。',
    '⚠⚠ **不许简写材料里的区间**: 每一档的适用区间必须**原样使用材料里的限定语**(例如"三个月以上、不满一年"), **不许**把它简化成只剩上界、或改成"某年起至某年"这种闭区间说法 —— 丢掉下界、或者把开区间写成闭区间, 都会让用户把3年合同误当成2个月档。',
    '⚠⚠ 如果问题里**出现了具体的合同期限**(例如"一年期""三年合同""签两年"), 答案必须先说明它**落在哪一档**, 再给那一档的上限(例如"三年合同属于三年以上或无固定期限这一档, 最长六个月")。**不许只报一个数字** —— 只报数字说明是按字面去匹配档位文字, 会把"三年"错配到"不满三年"那一档, 把"一年"错配到"不满一年"那一档。',
    '⚠ 材料里写明的**禁止性结论**(例如"不满三个月的合同不得约定试用期")也要一并写进答案, 不能只列上限 —— 对短合同来说"根本不能约定试用期"比"最长几个月"更要紧。',
    '⚠ 回答里不要写"依据材料未覆盖"来回避已经写明的档位; 材料写了就要用。',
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
    // ⚠ 禁止性结论只从**表现(issue)**里抽 —— action 里是"元叙述"
    //   (如"把禁止约定试用期的几种情形写进合同审核要点"), 不是法律结论。
    //   实测(2026-11-29 全量扫描 37 条风险): issue 抽出的 21 条全是法律结论,
    //   action 抽出的 9 条全是"把…写进…"这类程序描述。
    const prohibitionTexts: string[] = [];

    for (const h of hits) {
      const r = h.risk;
      allowed.push(r.id);
      // ⚠⚠ 只有**同一条材料里既写了档位上限、又写了禁止性结论**时,
      //   才要求答案把两者都写出来。
      //   理由: 「不满三个月的合同不得约定试用期」必须与「试用期上限分档」一起讲,
      //   但它跟"产假多少天""年终奖能不能发"毫无关系。
      //   实测(2026-11-29 全量扫描): issue 里能抽出 21 条禁止性分句,
      //   其中绝大多数属于**别的维度**(如"单位无权单方面否定员工的休假权利")——
      //   不加这道闸, 问"产假最长多少天"也会被要求复述陪产假条款 = 张冠李戴。
      const hitTier = extractTierStatements(`${r.topic} ${r.issue}`);
      if (hitTier.some((t) => t.limitMonths != null)) {
        prohibitionTexts.push(r.issue);
      }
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
      // ⚠⚠ 2026-12-01: **整部规范已废止/被替代**的, 连提示都不给。
      //   展示层里的 invalidArticles 只标了单条失效, 但《解释(四)》是整部废了 ——
      //   只剔条号不够, 整部都得出去, 否则模型照样会引用它。
      if (!isLawUsable(law.name)) continue;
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

    // ⚠ 档位区间表 = **模型实际看到的材料**里的分档(依据材料 + 依据法条)。
    //   只能取这里: 校验必须拿"模型看到的东西"当基准, 拿别的当基准就是自说自话。
    const tierTable = extractTierStatements([...blocks, ...lawBlock].join('\n'));

    // ⚠⚠ **问题里点了具体合同期限时, 端口替模型把档位算好**。
    //   实测(2026-11-28): 问"一年期合同试用期最长多久", 模型答"最长一个月" ——
    //   它把"一年"当成了"不满一年"(正确是"一年以上"那一档, 两个月), 重试也说服不了。
    //   原因: 让模型自己做区间判断, 它就会按字面挑档。
    //   → 这里用**材料自己的档位表**确定性地解析出该期限落在哪一档, 直接写进提示词。
    //   ⚠ 这一行完全由材料推导, 不引入任何材料以外的内容。
    const tierHints: string[] = [];
    for (const months of extractQuestionDurations(input.question)) {
      const tier = tierTable.find(
        (t) => t.interval && t.limitMonths != null && pointInInterval(months, t.interval),
      );
      if (!tier) continue;
      tierHints.push(
        `问题里提到的合同期限 ${months} 个月, 在依据材料里对应「${tier.rangeRaw}」这一档, ` +
          `该档的试用期上限是 ${tier.limitToken}(不是别的档的数字)。`,
      );
    }

    // ⚠ 期限/比例类数字白名单 = **命中章的全部材料**(该章所有风险条目 + 该章法条要点)。
    //   ① 为什么按**章**而不是只按命中的那几条:
    //      问"试用期工资"时模型顺带说"试用期最长六个月"是**合理**的 ——
    //      那个数字在同章的另外一条风险里。只按命中条目取白名单会把这种正常回答误判成编造。
    //   ② 为什么**不能**把**用户问题**里的数字算进去:
    //      否则用户问"最长6个月吗", 模型答"6个月"就放行了, 校验等于没有。
    //   ③ 章外的内容仍然拦住 —— 跨章乱引数字照样判红。
    const numMap = new Map<string, string>();
    const chapterIdSet = new Set(hits.map((h) => h.chapter.chapterId));
    for (const cid of chapterIdSet) {
      const ch = idx.chapters.get(cid);
      if (!ch) continue;
      for (const rid of ch.riskIds) {
        const r = idx.risks.get(rid);
        if (!r) continue;
        for (const [norm, raw] of extractDurationNumbers(`${r.topic} ${r.issue} ${r.action}`)) {
          numMap.set(norm, raw);
        }
      }
      for (const l of d.laws) {
        if (l.chapterId !== cid) continue;
        for (const [norm, raw] of extractDurationNumbers(`${l.point} ${(l.articles || []).join(' ')}`)) {
          numMap.set(norm, raw);
        }
      }
    }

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
        // ⚠ 档位提示: 端口算好的"这个期限落在哪一档"(见 buildContext 里的说明)
        (tierHints.length ? `【档位提示】\n${tierHints.join('\n')}\n\n` : '') +
        // ⚠ 自修复重试: 把上一条不合格的原因告诉模型, 让它**重答**而不是原样重复。
        (input.repairHint
          ? `【上一条回答未通过校验】\n${input.repairHint}\n请**重新回答**上面的问题, 严格按依据材料作答。\n\n`
          : '') +
        `请按以下结构输出 JSON:\n` +
        `{"answer":"...","sourceIds":["..."],"legalBasis":["【劳动合同法-第8条】"],"relatedToolIds":["..."],"relatedChartIds":["..."]}\n` +
        `sourceIds 只能取上面【依据材料】/【依据法条】里出现过的 id; legalBasis 只能取【依据法条】里出现过的名称与条号。`,
      sources,
      sourceTexts,
      allowedSourceIds: allowed,
      legalBasisPool,
      invalidLegalBasis,
      allowedNumbers: [...numMap.keys()],
      chapterIds,
      tierTable,
      question: input.question,
      // ⚠ 禁止性结论 = 软检查的**唯一**基准。
      //   只从命中条目的**表现(issue)**里抽(action 是元叙述, 抽了会误报)。
      //   限量 6 条: 软问题会整条进重试提示语, 太多会让提示语淹没重点,
      //   也把误报面放大 —— 命中前 6 条已经是相关度最高的那几条。
      prohibitions: extractProhibitions(prohibitionTexts).slice(0, MAX_PROHIBITIONS),
    };
  },

  /**
   * ⚠ **软问题**(措辞一致性)—— **不判红**, 只触发一次自修复重试。
   *
   * ⚠⚠ 为什么这两条要单独做一层:
   *   端口 rules 里写着「第一句必须是『取决于<条件>』」「材料里的禁止性结论也要一并写」,
   *   但 validate 的 10 条检查**一条都没管** —— 模型没照做时守卫照样全绿。
   *   (这正是"规则写在提示词里 = 建议, 不是机械保障"的典型案例。)
   *
   * ⚠⚠ 为什么**不**放进 validate:
   *   措辞不到位 ≠ 不可用。判红 = 整条回答 422 = 用户什么也拿不到。
   *   误伤代价远大于漏放 —— 所以软问题只用来**让模型重答一遍**,
   *   重试后仍有问题也照常返回答案。
   */
  softIssues(output: SiteAnswerOutput, ctx: PortPromptContext): string[] {
    return detectToneIssues(output.answer ?? '', ctx);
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

    // ② legalBasis 引用校验
    //    ⚠⚠ **越界引用不判红**(2026-11-28 改): 模型常会引用"真实存在但不在本次
    //      依据材料里"的法条(如问加班费时引《劳动法》、问社保基数时引《工资总额组成的规定》)。
    //      原来一律判红 -> 整条回答 422 -> **正常问题直接不可用**。
    //      实测: "加班费怎么算""社保基数怎么报"两条都被判死。
    //      代价对比: 422 是"功能用不了"; 多一个没有本站依据卡片的 chip 只是"多一条待核对的引用"。
    //      → 越界项改为**标记**(legalBasisUnverified), 由前端降级展示, 不阻断。
    //    ⚠ 失效条文仍然判红 —— 那是**明确错误**(不是"缺依据"), 不能放行。
    const pool = new Set(ctx.legalBasisPool ?? []);
    const invalidPool = new Set(ctx.invalidLegalBasis ?? []);
    for (const lb of output.legalBasis ?? []) {
      if (invalidPool.has(lb)) {
        problems.push(`legalBasis: 「${lb}」已标注失效 —— 不得作为依据引用`);
        continue;
      }
      if (!pool.has(lb)) {
        // 不判红, 但要能被看见: splitLegalBasis() 会把它列进 legalBasisUnverified。
        void lb;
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

    // ⑤ ⚠⚠ **展示层端口不做"照抄材料"阻断** —— 这是与内部层端口的**刻意区别**。
    //    为什么:
    //    · 展示层是**自有表述**, 与书内正文连续重合已被 verify-site-safe 压在 <30 字;
    //      模型逐字复述展示层 => 输出与书内正文的连续重合**仍然 <30 字** => 不构成侵权。
    //    · 而要求模型"把每一档都列出来"(见 rules)与"不许复述材料 >=30 字"**直接冲突** ——
    //      实测(2026-11-28): 模型把分档逐条列全, 答案完全正确, 却被这条判成 422,
    //      用户什么也拿不到。**给一个准确的答案, 远好过给不出答案。**
    //    · 内部层端口(PORT_QA_ANSWER)那条照抄检测**保留** —— 它喂的是书内原文, 复述即侵权。
    //    ⚠ 真正的版权防线在**数据层**(verify-site-safe)与**出站层**(outbound-guard), 不在这里。

    // ⑥ 正文里把失效条文当依据引用 —— 同样要拦
    //    ⚠ chip 数组是"结构化引用", 正文是"人读的句子" —— 两处都得看。
    //       只在"同一句话里同时出现法名与该条号"时才判, 且允许已说明失效的写法。
    problems.push(...checkInvalidCitedInProse(output.answer ?? '', ctx.invalidLegalBasis ?? []));

    // ⑦ 期限/比例类数字: **作为法律上限说出来**的, 必须来自依据材料
    //    ⚠ 为什么单列一条: 端口规则写着"不许编造金额、比例、时间",
    //      但原来**只查金额** —— 期限类数字完全没管。
    //      实测踩到(2026-11-28 生产实测): 模型答"试用期最长6个月",
    //      而展示层材料里根本没有分档数字, 它是从先验知识里补的,
    //      而且那条说法**是错的**(真实规则按合同期限分档, 另有"不超过合同期限三分之一")。
    //      金额检查拦不住这种错误 —— 期限/比例类数字必须单独管。
    //
    //    ⚠⚠ 三次修正(2026-11-28): 只查**上限声明**, 不查答案里的所有期限数字。
    //      旧版把"五年合同…"这种**回显用户问句**的期限也拿去比白名单,
    //      用户问"五年合同试用期最长多久"直接 422 —— 功能不可用。
    //      回显用户自己说的期限不是编造; 只有"作为法律结论说出来的上限"才需要核对。
    const allowedNums = new Set(ctx.allowedNumbers ?? []);
    const limitClaims = extractLimitClaims(output.answer ?? '');
    //    ⚠ 只核对**严格措辞**的上限声明(最多/最长/不得超过…):
    //      "能约定三个月"是在说约定期限, "合同能约定三年"更是在说合同期限 ——
    //      拿它们比白名单, 会把"回显用户说的期限"又误判成编造。
    for (const claim of limitClaims.filter((c) => c.strict)) {
      if (!allowedNums.has(claim.token)) {
        problems.push(
          `answer: 出现依据材料里没有的期限/比例数字「${claim.raw}」 —— 不许从先验知识里补`,
        );
      }
    }

    // ⑧ 档位区间: 答案的档位**不能与材料矛盾**
    //    ⚠ 为什么数字白名单不够: 模型把"三个月以上不满一年"压成"一至三年",
    //      数字一个不少(1月/2月/6月都在材料里), 但**区间被改写**了 ——
    //      于是3年合同被划进2个月档。必须比"区间"本身。
    //    ⚠ 只判**矛盾**, 不判"漏档": 漏一个档只是答得不全, 判红会让正确答案也变 422;
    //      矛盾则是明确的错答, 必须拦。
    const tierTable = ctx.tierTable ?? [];
    const answerTiers = extractTierStatements(output.answer ?? '');
    for (const at of answerTiers) {
      if (!at.interval || at.limitMonths == null) continue;
      for (const mt of tierTable) {
        if (!mt.interval || mt.limitMonths == null) continue;
        if (Math.abs(at.limitMonths - mt.limitMonths) < 1e-9) continue; // 上限一样 -> 不矛盾
        if (intervalsOverlap(at.interval, mt.interval)) {
          problems.push(
            `answer: 档位区间与依据材料矛盾 —— 答案的「${at.rangeRaw} → ${at.limitRaw}」那一档` +
              `与材料里的「${mt.rangeRaw} → ${mt.limitRaw}」档适用范围重叠, 但上限不同`,
          );
        }
      }
    }

    // ⑨ 问题里点了具体合同期限 -> 答案必须给出材料里那一档的上限
    //    ⚠ 实测踩到(2026-11-28): 问"一年期合同试用期最长多久", 模型按字面抓到
    //      "不满一年"那一档, 答"最长一个月"(正确是两个月) —— 数字合法, 档位错。
    //    ⚠ 答案没给任何期限上限时不判红(只是答得含糊, 不是错答)。
    const question = ctx.question ?? '';
    const qDurations = extractQuestionDurations(question);
    const claimMonths = new Set(
      limitClaims.filter((c) => c.months != null).map((c) => c.months as number),
    );
    if (qDurations.length && tierTable.length && claimMonths.size) {
      for (const months of qDurations) {
        const tier = tierTable.find(
          (t) => t.interval && t.limitMonths != null && pointInInterval(months, t.interval),
        );
        if (!tier || tier.limitMonths == null) continue;
        if (!claimMonths.has(tier.limitMonths)) {
          problems.push(
            `answer: 问题里的合同期限(${months}个月)对应依据材料里的「${tier.rangeRaw} → ${tier.limitRaw}」档, ` +
              `答案却没有给出该档的上限`,
          );
        }
      }
    }

    // ⑩ 档位类问题: 不能只回一个最大值
    //    ⚠ 只在"问题里没有具体合同期限"时启用 —— 问"三年合同…"只需答那一档,
    //      用全章档位表去要求它会把正确答案也判红。
    if (isTierQuestion(question) && !qDurations.length && tierTable.length) {
      const materialLimits = new Set(
        tierTable.filter((t) => t.limitMonths != null).map((t) => t.limitMonths as number),
      );
      const distinctMaterialLimits = materialLimits.size;
      if (distinctMaterialLimits >= 2 && claimMonths.size) {
        const covered = [...materialLimits].filter((m) => claimMonths.has(m)).length;
        if (covered < 2) {
          problems.push(
            `answer: 这是档位类问题, 答案只给出了 ${covered} 档上限 —— ` +
              `依据材料里有 ${distinctMaterialLimits} 档, 必须逐档列出`,
          );
        }
      }
    }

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

/**
 * 把模型给的 legalBasis 分成「有本站依据」与「没有依据(仅提示)」两组。
 *
 * ⚠ 为什么要分而不是直接判红:
 *   模型常会引用"真实存在但不在本次依据材料里"的法条 —— 问加班费引《劳动法》、
 *   问社保基数引《工资总额组成的规定》。原来一律判红 -> 整条回答 422 -> 正常问题不可用。
 *   现在: 不阻断, 但把越界项**显式标出来**, 前端降级展示, 用户知道这条没有本站依据卡片。
 *
 * ⚠ 失效条文不在这两组里 —— 它由 validate 判红(明确错误), 混进来语义就乱了。
 */
export function splitLegalBasis(
  legalBasis: string[],
  ctx: PortPromptContext,
): { verified: string[]; unverified: string[] } {
  const pool = new Set(ctx.legalBasisPool ?? []);
  const invalid = new Set(ctx.invalidLegalBasis ?? []);
  const verified: string[] = [];
  const unverified: string[] = [];
  for (const lb of legalBasis ?? []) {
    if (invalid.has(lb)) continue; // 失效条文: validate 会判红
    if (pool.has(lb)) verified.push(lb);
    else unverified.push(lb);
  }
  return { verified, unverified };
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
