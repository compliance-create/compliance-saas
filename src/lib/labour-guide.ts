// =====================================================
// 劳动用工实务库 —— 服务端数据封装 (2026-11-28)
//
// 这是「劳动用工实务库」公开页面(/labour-guide)与服务端组件的**唯一**数据入口。
//
// ⚠⚠⚠ **版权边界 —— 本文件是那道闸门**
//   页面上的每一个字都必须来自 `datasets/5-site-safe.json`(展示层)。
//   展示层里的每一句都是"回到法律依据重新组织"的自有表述, 不含第三方出版物原文。
//   内部素材层(datasets/1..4)保留书内原文, **只供检索与 AI 端口**, 不得进页面。
//
//   为什么在这里再断言一次(而不是只靠上游守卫):
//     上游 `content/labour-guide/tools/verify-site-safe.mjs` 是**发布前**跑的,
//     保护的是"数据集本身"。但从数据集到页面之间还有一层代码 ——
//     将来有人在这里手写一段文案、或误 import 内部层的某个字段, 上游守卫**测不到**。
//     所以本文件在**运行时**再卡一次: 任何要渲染出去的字符串, 必须能在展示层里找到。
//     找不到 → 直接抛错, 页面 500, 而不是悄悄把出版物的原文发到公网上。
//
//   口径与依据: content/labour-guide/docs/COPYRIGHT.md
//   接入说明:   content/labour-guide/docs/INTEGRATION.md (路径 A + 路径 D)
//
// ⚠ **服务端专用**: 底层用 node:fs 读 JSON, 不要把这个模块 import 进客户端组件。
//    客户端要数据请走 /api/labour-guide/* 路由。
// =====================================================

import {
  getSiteSafeChapter,
  getSiteSafeIndex,
  loadSiteSafe,
  type SiteSafeChart,
  type SiteSafeLaw,
  type SiteSafeRisk,
  type SiteSafeTool,
} from './labour-guide-source';

// ⚠ 统一法条表 (src/lib/law-registry.ts) —— 本站的"规范级"唯一真相。
//   实务库展示层里的法条是**书内快照**, 里面还留着已经废止的规范
//   (《…适用法律若干问题的解释(四)》已于 2021-01-01 整体废止)。
//   展示层是生成文件、改不得, 所以在**读取边界**按注册表过滤 ——
//   这正是"派生层"该干的活: 不改来源, 只在出口把关。
//
// ⚠ 剔除逻辑集中在 src/lib/labour-guide-sanitize.ts 的 sanitiseGuidePayload:
//   **一个入口处理全部载体**(章节/图表/范本/风险/法条) ——
//   散着写就一定会漏一个载体(线上验收已经抓到过一次: 风险卡的徽章漏了)。
import { sanitiseGuidePayload, filterUsableCitations } from './labour-guide-sanitize';

// ---------- 展示层文本白名单 ----------

/**
 * 展示层里出现过的所有「用户可见字符串」集合。
 * 页面要渲染的每个字符串都必须是这个集合的成员。
 *
 * ⚠ 为什么用集合而不是"看起来像不像":
 *   相似度判断会有漏网之鱼(改写几个字就绕过了), 而集合是**精确**的。
 *   代价是: 页面里任何**我们自己写**的固定文案(按钮文字、说明句)都不在集合里,
 *   所以那些文案不走这个断言 —— 它们是本方原创的, 本来就安全。
 *   被断言覆盖的是**从数据集流出来的**内容, 那才是风险所在。
 */
let allowedText: Set<string> | null = null;

function collectAllowedText(): Set<string> {
  if (allowedText) return allowedText;
  const d = loadSiteSafe();
  const s = new Set<string>();

  const add = (v: unknown) => {
    if (typeof v === 'string' && v.length > 0) s.add(v);
  };
  const addAll = (arr: unknown) => {
    if (Array.isArray(arr)) arr.forEach(add);
  };

  for (const c of d.chapters) {
    add(c.title);
    add(c.summary);
    add(c.chapterName);
    add(c.chapterTitle);
    add(c.partName);
    addAll(c.keyActions);
    addAll(c.legalBasis);
  }
  for (const t of d.tools) {
    add(t.name);
    add(t.purpose);
    add(t.usage);
    addAll(t.legalBasis);
    addAll(t.redFlags);
    for (const f of t.fields) {
      add(f.label);
      add(f.hint);
    }
  }
  for (const c of d.charts) {
    add(c.title);
    add(c.subtitle);
    add(c.sourceNote);
    addAll(c.legalBasis);
  }
  for (const r of d.risks) {
    add(r.topic);
    add(r.issue);
    add(r.action);
    addAll(r.legalBasis);
  }
  for (const l of d.laws) {
    add(l.name);
    add(l.point);
    addAll(l.articles);
  }

  allowedText = s;
  return s;
}

/**
 * 断言这些字符串都能在展示层找到。
 * ⚠ 这是**运行时护栏**, 故意设计成"宁可页面挂掉, 也不能漏发原文"。
 */
export function assertPageText(parts: readonly unknown[]): void {
  const allow = collectAllowedText();
  for (const p of parts) {
    if (typeof p !== 'string') continue;
    const t = p.trim();
    if (t.length === 0) continue;
    if (!allow.has(t)) {
      throw new Error(
        `[labour-guide] 拒绝渲染: 这段文字不在展示层(5-site-safe.json)里 —— ` +
          `可能是误引了内部素材层的原文。片段: ${t.slice(0, 40)}`,
      );
    }
  }
}

// ---------- 对外类型 ----------

export type GuideChapterSummary = {
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
  chapterTitle: string;
  title: string;
  summary: string;
  keyActions: string[];
  legalBasis: string[];
  chartCount: number;
  toolCount: number;
  riskCount: number;
};

export type GuideChapterDetail = {
  chapter: {
    chapterId: string;
    partNo: number;
    partName: string;
    chapterNo: number;
    chapterName: string;
    chapterTitle: string;
    title: string;
    summary: string;
    keyActions: string[];
    legalBasis: string[];
  };
  charts: SiteSafeChart[];
  tools: SiteSafeTool[];
  risks: SiteSafeRisk[];
  laws: SiteSafeLaw[];
};

/** 站点上展示的图表 URL —— 走 API 路由流式返回, 不把图复制进 public/ */
export function chartUrl(chart: SiteSafeChart): string {
  // ⚠ id 白名单: chart.id 形如 chart-01, 拼进 URL 前再校验一次
  if (!/^chart-\d{2}$/.test(chart.id)) {
    throw new Error(`[labour-guide] 非法图表 id: ${chart.id}`);
  }
  return `/api/labour-guide/chart/${chart.id}`;
}

// ---------- 读取接口 ----------

/** 全部章节(按 篇 → 章 排序) */
export function listGuideChapters(): GuideChapterSummary[] {
  const idx = getSiteSafeIndex();
  const d = loadSiteSafe();

  const rows = d.chapters.map((c) => {
    const chapter = idx.chapters.get(c.chapterId)!;
    // ⚠ 同样过一遍剔除入口 —— 章节级 legalBasis 也可能指向已废止规范。
    //   (目录页当前不渲染它, 但读取边界不能留一个"带雷的字段"给下一个人用。)
    const legalBasis = filterUsableCitations(chapter.legalBasis);
    assertPageText([
      chapter.title,
      chapter.summary,
      chapter.chapterName,
      chapter.chapterTitle,
      chapter.partName,
      ...chapter.keyActions,
      ...legalBasis,
    ]);
    return {
      chapterId: chapter.chapterId,
      partNo: chapter.partNo,
      partName: chapter.partName,
      chapterNo: chapter.chapterNo,
      chapterName: chapter.chapterName,
      chapterTitle: chapter.chapterTitle,
      title: chapter.title,
      summary: chapter.summary,
      keyActions: chapter.keyActions,
      legalBasis,
      chartCount: chapter.chartIds.length,
      toolCount: chapter.toolIds.length,
      riskCount: chapter.riskIds.length,
    };
  });

  rows.sort((a, b) => a.partNo - b.partNo || a.chapterNo - b.chapterNo);
  return rows;
}

/** 按篇分组(页面左侧目录用) */
export function listGuideParts(): {
  partNo: number;
  partName: string;
  chapters: GuideChapterSummary[];
}[] {
  const chapters = listGuideChapters();
  const parts: { partNo: number; partName: string; chapters: GuideChapterSummary[] }[] = [];
  for (const c of chapters) {
    let p = parts.find((x) => x.partNo === c.partNo);
    if (!p) {
      p = { partNo: c.partNo, partName: c.partName, chapters: [] };
      parts.push(p);
    }
    p.chapters.push(c);
  }
  return parts;
}

/** 单章详情(含图表/范本/风险/法条) */
export function getGuideChapter(chapterId: string): GuideChapterDetail | null {
  const got = getSiteSafeChapter(chapterId);
  if (!got) return null;

  // ⚠ 展示层的章节**没有** lawIds 字段 —— 法条是靠 laws[].chapterId 反向归属到章的。
  //   (别照抄内部素材层 SolutionItem.lawIds 的写法, 那是另一套 schema。)
  const rawLaws = loadSiteSafe().laws.filter((l) => l.chapterId === chapterId);

  const detail: GuideChapterDetail = {
    chapter: {
      chapterId: got.chapter.chapterId,
      partNo: got.chapter.partNo,
      partName: got.chapter.partName,
      chapterNo: got.chapter.chapterNo,
      chapterName: got.chapter.chapterName,
      chapterTitle: got.chapter.chapterTitle,
      title: got.chapter.title,
      summary: got.chapter.summary,
      keyActions: got.chapter.keyActions,
      legalBasis: got.chapter.legalBasis,
    },
    charts: got.charts,
    tools: got.tools,
    risks: got.risks,
    laws: rawLaws,
  };

  // ⚠⚠ 2026-12-01: 读取边界的**唯一**剔除入口。
  //   展示层是书内快照, 仍带着《最高人民法院关于审理劳动争议案件适用法律若干问题的
  //   解释(四)》(法释〔2013〕4号) —— 该解释已于 2021-01-01 依据法释〔2020〕16号
  //   整体废止, 内容被《解释(一)》吸收替代。
  //   把它当"法律依据"印在页面上 = 教用户去查一份已经不能用的文件。
  //
  //   ⚠⚠ **五类载体一个都不能漏** —— 线上验收抓到的就是这个:
  //   第一版只在 laws 上剔, 风险答疑卡 / 范本 / 流程图的 legalBasis 徽章
  //   照样把《解释(四)》印出来。现在统一走 sanitiseGuidePayload, 一个入口全覆盖。
  const safe = sanitiseGuidePayload(detail);

  // ⚠ 渲染前统一过一遍护栏
  // ⚠ 注意: 断言的是**过滤后**的文本 —— 渲染什么就断言什么, 两者必须是同一份。
  assertPageText([
    safe.chapter.title,
    safe.chapter.summary,
    safe.chapter.chapterName,
    safe.chapter.chapterTitle,
    safe.chapter.partName,
    ...safe.chapter.keyActions,
    ...safe.chapter.legalBasis,
    ...safe.charts.flatMap((c) => [c.title, c.subtitle, c.sourceNote, ...c.legalBasis]),
    ...safe.tools.flatMap((t) => [
      t.name,
      t.purpose,
      t.usage,
      ...t.legalBasis,
      ...t.redFlags,
      ...t.fields.flatMap((f) => [f.label, f.hint]),
    ]),
    ...safe.risks.flatMap((r) => [r.topic, r.issue, r.action, ...r.legalBasis]),
    ...safe.laws.flatMap((l) => [l.name, l.point, ...l.articles]),
  ]);

  return safe;
}

/** 展示层总量(页面头部用) */
export function guideCounts(): { chapters: number; tools: number; charts: number; risks: number; laws: number } {
  const idx = getSiteSafeIndex();
  return {
    chapters: idx.chapters.size,
    tools: idx.tools.size,
    charts: idx.charts.size,
    risks: idx.risks.size,
    laws: idx.laws.size,
  };
}
