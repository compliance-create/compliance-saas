// =====================================================
// AI 出口守卫 —— 提示词**发出前**的最后一道闸 (2026-11-28)
// =====================================================
//
// ⚠⚠⚠ 这道闸守的是**出站**方向, 与其它守卫守的"入站"方向相反:
//
//   入站: 展示层数据集本身有没有被污染      -> tools/verify-site-safe.mjs
//   出站: **即将发给第三方模型服务商的提示词**里有没有出版物原文
//          -> 本文件 + tools/verify-ai-outbound.mjs
//
// 为什么出站这道闸必需:
//   提示词会**原样**发到第三方 LLM API。把出版物原文发出去 = 复制受保护作品,
//   与"页面公开可见、且无授权"的版权口径直接冲突。而且这条路径**测不到**:
//   上游守卫保护的是数据集, 从数据集到"发出去那一刻"之间还隔着装配代码。
//   将来有人改端口让它读内部素材层, 上游守卫照样绿, 但原文已经出境了。
//
// ⚠ 为什么要和端口(ports-site-answer.ts)**分开**:
//   端口必须是**纯净的** —— 它只从展示层取数据, 一次都不碰内部素材层。
//   这样"端口不碰内部层"才能作为一条**静态可断言**的硬边界。
//   本文件是**审计者**, 合法地读内部素材层, 但只拿它当**比对基准**,
//   绝不把它写进提示词(guards 见 verify-ai-outbound.mjs 的反证)。
//
// ⚠ 语料为什么只取 prose(作者自己的文字), 不取 statute(法条正文):
//   法条属 A 类(不受著作权保护), 合理引用不侵权;
//   真正受保护的是作者自己写的解释与评析 —— 那才是"这本书怎么写的"。
//   展示层的法条正文风险由上游 verify-site-safe.mjs 的 statute 检查把关。
//
// ⚠ 阈值与上游版权守卫保持一致: 连续重合 >= 30 字即判红。
// =====================================================

import { loadDatasets } from './datasets';
import { normalizeCn } from './ports';
import type { PortPromptContext } from './ports';

/** 与上游版权守卫一致的连续重合阈值 */
export const OVERLAP_THRESHOLD = 30;

/**
 * 判定用的滑窗长度。
 *
 * ⚠ 为什么滑窗长度 == 阈值, 就等于"最长公共子串 >= 30"?
 *   因为"存在长度 30 的公共子串" 与 "最长公共子串长度 >= 30" **完全等价** ——
 *   一段公共子串长 30, 取它的任意 30 个连续字符仍是公共子串; 反之亦然。
 *   所以: 把提示词的每个 30 字窗口丢进语料的窗口哈希集合,
 *   命中即等价于"与书内原文连续重合 >= 30 字"。
 *   这样每次请求只需 O(提示词长度) 次哈希查找,
 *   而不是对 3000 段语料各跑一遍 O(n*m) 的最长公共子串 DP。
 */
const WINDOW = OVERLAP_THRESHOLD;

// ---------- 语料 ----------

type Segment = {
  label: string;
  /** 原文 */
  text: string;
  /** 归一化后的文本(去标点去空白) */
  norm: string;
};

type Corpus = {
  /** 内部素材层是否在本机可用 —— false 时无法做相似度判定 */
  available: boolean;
  segments: Segment[];
  /** 语料里所有 30 字窗口的哈希集合 */
  windows: Set<number>;
};

let corpusCache: Corpus | null = null;

/**
 * 64 位哈希(FNV-1a 变体, 两个不同种子拼成一个数)。
 *
 * ⚠ 为什么不用 32 位: 语料有几十万窗口, 32 位哈希按生日悖论会碰撞出几十对 ——
 *   一次假碰撞就等于"误拦一次正常请求"。拼成 53 位以内的一个数后,
 *   碰撞概率可以忽略; 而且下面还有一道 `includes` 复核, 碰撞最多多算一次。
 */
function hashWindow(s: string): number {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return h1 * 4294967296 + h2;
}

/**
 * 装载"书内原文"语料(只用于比对, **不进提示词**)。
 *
 * ⚠ 语料字段与 tools/lib/book-corpus.mjs 的 prose 集**一一对应** ——
 *   那边是静态守卫的基准, 这边是运行时的基准。
 *   两边必须覆盖同一批文本, 否则会出现"静态过了但运行时漏"或反之。
 *   (verify-ai-outbound.mjs 里有一条一致性检查专门盯这件事。)
 *
 * ⚠ book-corpus.mjs 额外收了 `data/chart-skeletons.json`(抽图时的节点文字),
 *   那一层是**抽取层**, 不进交付包, 生产服务器上没有 —— 所以这里不收,
 *   否则生产环境的语料会与开发环境不一致。
 */
function buildCorpus(): Corpus {
  if (corpusCache) return corpusCache;

  let d: ReturnType<typeof loadDatasets>;
  try {
    d = loadDatasets();
  } catch {
    // 内部素材层不在本机(克隆仓库场景) -> 无法做相似度判定, 如实上报
    corpusCache = { available: false, segments: [], windows: new Set() };
    return corpusCache;
  }

  const segments: Segment[] = [];
  const push = (label: string, text: unknown) => {
    const s = String(text ?? '').trim();
    if (!s) return;
    const norm = normalizeCn(s);
    if (norm.length < WINDOW) return; // 短于阈值, 不可能构成重合
    segments.push({ label, text: s, norm });
  };

  // --- 1. 问题及答疑 ---
  for (const q of d.qa.qa) {
    push(`qa:${q.id}.question`, q.question);
    push(`qa:${q.id}.answer`, q.answer);
  }
  for (const f of d.qa.focuses) {
    for (const b of f.bullets || []) push(`focus:${f.id}`, b);
  }
  for (const c of d.qa.cases || []) {
    push(`case:${c.id}.brief`, c.brief);
    push(`case:${c.id}.focus`, c.focus);
    push(`case:${c.id}.judgment`, c.judgment);
    push(`case:${c.id}.analysis`, c.analysis);
  }

  // --- 2. 解决方案 ---
  for (const s of d.solutions.solutions) {
    push(`sol:${s.id}.overview`, s.overview);
    push(`sol:${s.id}.body`, s.body);
  }

  // --- 3. 图表工具 ---
  for (const t of d['charts-tools'].tools) {
    push(`tool:${t.id}.title`, t.title);
    push(`tool:${t.id}.body`, t.body);
    for (const [k, v] of Object.entries(t.fields || {})) push(`tool:${t.id}.field.${k}`, `${k} ${v}`);
  }
  for (const t of d['charts-tools'].tables) {
    push(`table:${t.id}.title`, t.title);
    for (const h of t.headers || []) push(`table:${t.id}.header`, h);
    for (const r of t.rows || []) push(`table:${t.id}.row`, r.join(' '));
  }
  for (const c of d['charts-tools'].charts) {
    push(`chart:${c.id}.title`, c.title);
  }

  // --- 4. 问卷调查 ---
  for (const s of d.surveys.surveys) {
    for (const q of s.questions) {
      push(`${s.id}:${q.id}.question`, q.question);
      // ⚠ 题型是联合类型(普通问卷题 / 章节测评题), 字段要按 in 收窄
      if ('purpose' in q) push(`${s.id}:${q.id}.purpose`, q.purpose);
      if ('analysis' in q) push(`${s.id}:${q.id}.analysis`, q.analysis);
      for (const o of q.options || []) push(`${s.id}:${q.id}.opt.${o.key}`, o.text);
    }
  }

  // --- 建窗口索引 ---
  const windows = new Set<number>();
  for (const seg of segments) {
    for (let i = 0; i + WINDOW <= seg.norm.length; i++) {
      windows.add(hashWindow(seg.norm.slice(i, i + WINDOW)));
    }
  }

  corpusCache = { available: true, segments, windows };
  return corpusCache;
}

// ---------- 断言 ----------

export type OutboundCheck = {
  /** true = 真比对了; false = 没有基准可比(内部素材层不在本机) */
  checked: boolean;
  /** 语料段数 */
  corpusSize: number;
};

/**
 * ⚠⚠⚠ **出口断言: 即将发给模型的内容必须不含书内原文**
 *
 * 调用时机: **在调用模型之前**(runPort 的 beforeSend 钩子里)。
 *   提示词一旦发出去就收不回来了 —— 事后再断言只是"亡羊补牢"。
 *
 * 抛出: 命中书内原文时抛错, 路由据此返回 500 且**模型一次都没被调用**。
 *
 * @param ctx 端口装配出来的上下文
 */
export function assertPromptIsSiteSafe(ctx: PortPromptContext | undefined): OutboundCheck {
  if (!ctx) return { checked: false, corpusSize: 0 };

  const corpus = buildCorpus();
  if (!corpus.available || corpus.windows.size === 0) {
    // 没有基准可比 -> 如实返回"未检查", 绝不假装通过。
    // (上游静态守卫在有原文的机器上负责那一部分。)
    return { checked: false, corpusSize: corpus.segments.length };
  }

  const text = normalizeCn(`${ctx.system}\n${ctx.user}`);
  if (text.length >= WINDOW) {
    for (let i = 0; i + WINDOW <= text.length; i++) {
      const w = text.slice(i, i + WINDOW);
      if (!corpus.windows.has(hashWindow(w))) continue;
      // 哈希命中 -> 再用真正的子串包含复核一次, 排除哈希碰撞造成的误拦
      const seg = corpus.segments.find((s) => s.norm.includes(w));
      if (!seg) continue;
      throw new Error(
        `[labour-guide] 出口断言失败: 即将发给模型的内容与书内原文连续重合 >= ${WINDOW} 字` +
          `(命中 ${seg.label}) —— 已阻断, 未调用模型。`,
      );
    }
  }

  return { checked: true, corpusSize: corpus.segments.length };
}

/**
 * ⚠⚠⚠ **fail closed 的放行判定 —— 路由应该调的是这个, 不是 assertPromptIsSiteSafe**
 *
 * 为什么单独一个函数:
 *   "比不了就放行"是**假守门** —— 出口断言在基准语料缺失时静默失效,
 *   而这恰恰是版权口径最不能接受的状态(而且平时完全看不出来)。
 *   把这条判定放进守卫里, 才能被**运行时**断言证明:
 *   抛错时模型一次都没被调用。
 *
 * 抛错标记用 `[labour-guide-unverified]`, 与"命中原文"的 `[labour-guide]` 区分开:
 *   前者是**可用性**问题(503, 可重试), 后者是**严重违规**(500, 必须显形)。
 *
 * @param ctx 端口装配出来的上下文
 * @throws 比不了的时候抛错 —— 调用方必须**阻断**, 不许放行
 */
export function assertOutboundGate(ctx: PortPromptContext | undefined): OutboundCheck {
  const r = assertPromptIsSiteSafe(ctx);
  if (!r.checked) {
    throw new Error(
      `[labour-guide-unverified] 出口断言未执行: 内部素材层语料不可用(corpus=${r.corpusSize}), ` +
        `已阻断, 未调用模型。`,
    );
  }
  return r;
}

/**
 * 语料自检: 语料是否真的可用(非空且规模合理)。
 * ⚠ 没有它, "断言通过"就可能只是因为**什么都没有可比** —— 恒绿。
 */
export function outboundCorpusStats(): { available: boolean; segments: number; windows: number } {
  const c = buildCorpus();
  return { available: c.available, segments: c.segments.length, windows: c.windows.size };
}

/**
 * 导出语料原文 —— **只给守卫做一致性核对用**。
 *
 * ⚠ 为什么需要它: 静态守卫(tools/lib/book-corpus.mjs)与运行时守卫(本文件)
 *   必须覆盖**同一批书内文本**。否则会出现"静态过了但运行时漏判"。
 *   守卫用这个函数把两边的语料逐条比对, 少一条就报红。
 */
export function outboundCorpusTexts(): string[] {
  return buildCorpus().segments.map((s) => s.text);
}

/** 测试用: 清掉语料缓存 */
export function resetOutboundCorpus(): void {
  corpusCache = null;
}
