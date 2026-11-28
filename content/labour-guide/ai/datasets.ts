// =====================================================
// 四大件数据集 —— 服务端加载器 + 检索 + 章节上下文装配
//
// ⚠ **服务端专用**: 用了 node:fs。
//    客户端要数据请走 API 路由, 不要把 1.1MB 的 JSON 直接 import 进 bundle。
//
// ⚠ 数据集是**只读**的: 加载后放进内存缓存, 同一进程内返回同一份对象。
//    需要改数据请改 tools/build-datasets.mjs 重新生成 JSON, 不要在运行时改。
// =====================================================

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type {
  ChartItem,
  ChapterAssessmentQuestion,
  DatasetBundle,
  DatasetId,
  LawItem,
  QaItem,
  SiteSafeChart,
  SiteSafeChapter,
  SiteSafeDataset,
  SiteSafeLaw,
  SiteSafeRisk,
  SiteSafeTool,
  SolutionItem,
  SourceRef,
  Survey,
  TableItem,
  ToolItem,
} from './schema';

// ---------- 定位 datasets 目录 ----------

function resolveDatasetsDir(): string {
  const candidates = [
    process.env.LABOUR_GUIDE_DATASETS_DIR,
    path.join(process.cwd(), 'content', 'labour-guide', 'datasets'),
    path.join(process.cwd(), 'datasets'),
  ].filter((p): p is string => typeof p === 'string' && p.length > 0);
  for (const c of candidates) {
    if (existsSync(path.join(c, 'manifest.json'))) return c;
  }
  throw new Error(
    '找不到 labour-guide 数据集目录。请确认工作目录是仓库根目录, 或设置 LABOUR_GUIDE_DATASETS_DIR。',
  );
}

// ---------- 加载 ----------

let cache: DatasetBundle | null = null;

export function loadDatasets(): DatasetBundle {
  if (cache) return cache;
  const dir = resolveDatasetsDir();
  const read = <T>(f: string): T => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as T;
  cache = {
    'charts-tools': read('1-charts-tools.json'),
    surveys: read('2-surveys.json'),
    qa: read('3-qa.json'),
    solutions: read('4-solutions.json'),
  };
  return cache;
}

/** 测试/脚本用: 换掉缓存 */
export function setDatasets(bundle: DatasetBundle | null): void {
  cache = bundle;
}

// ---------- 索引 ----------

export type DatasetIndex = {
  charts: Map<string, ChartItem>;
  tools: Map<string, ToolItem>;
  tables: Map<string, TableItem>;
  qa: Map<string, QaItem>;
  cases: Map<string, import('./schema').CaseItem>;
  focuses: Map<string, import('./schema').FocusList>;
  laws: Map<string, LawItem>;
  solutions: Map<string, SolutionItem>;
  assessments: Map<string, ChapterAssessmentQuestion>;
  surveys: Map<string, Survey>;
};

let indexCache: DatasetIndex | null = null;

export function getIndex(): DatasetIndex {
  if (indexCache) return indexCache;
  const d = loadDatasets();
  const idx: DatasetIndex = {
    charts: new Map(d['charts-tools'].charts.map((x) => [x.id, x])),
    tools: new Map(d['charts-tools'].tools.map((x) => [x.id, x])),
    tables: new Map(d['charts-tools'].tables.map((x) => [x.id, x])),
    qa: new Map(d.qa.qa.map((x) => [x.id, x])),
    cases: new Map(d.qa.cases.map((x) => [x.id, x])),
    focuses: new Map(d.qa.focuses.map((x) => [x.id, x])),
    laws: new Map(d.solutions.laws.map((x) => [x.id, x])),
    solutions: new Map(d.solutions.solutions.map((x) => [x.id, x])),
    assessments: new Map(),
    surveys: new Map(),
  };
  for (const s of d.surveys.surveys) {
    idx.surveys.set(s.id, s);
    if (s.id === 'chapter-assessment') {
      for (const q of s.questions) {
        const cq = q as ChapterAssessmentQuestion;
        if (cq.chapterId) idx.assessments.set(cq.id, cq);
      }
    }
  }
  indexCache = idx;
  return idx;
}

// ---------- 检索 ----------

/**
 * 轻量中文检索: **字符二元组**重叠度。
 * ⚠ 刻意不引入 embedding 依赖 —— 站点已有 src/lib/embeddings.ts,
 *    要上向量检索时把这里换成它, 接口不变(返回同样的 id 列表)。
 */
export function bigrams(s: string): Set<string> {
  const t = s.replace(/[\s　]+/g, '');
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

export function scoreOverlap(query: string, text: string): number {
  const q = bigrams(query);
  if (!q.size) return 0;
  const t = bigrams(text);
  let hit = 0;
  for (const g of q) if (t.has(g)) hit++;
  return hit / q.size;
}

export type QaHit = { item: QaItem; score: number };

/** 在 214 条风险答疑里检索 */
export function searchQa(
  query: string,
  opts: { chapterId?: string; topK?: number } = {},
): QaHit[] {
  const topK = opts.topK ?? 5;
  const d = loadDatasets();
  return d.qa.qa
    .filter((x) => (opts.chapterId ? x.chapterId === opts.chapterId : true))
    .map((item) => ({
      item,
      score: scoreOverlap(query, `${item.question} ${item.answer}`),
    }))
    .filter((h) => h.score > 0.05)
    .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id))
    .slice(0, topK);
}

/** 在实用工具标题/说明里检索 */
export function searchTools(
  query: string,
  opts: { chapterId?: string; topK?: number } = {},
): Array<{ item: ToolItem; score: number }> {
  const topK = opts.topK ?? 5;
  const d = loadDatasets();
  return d['charts-tools'].tools
    .filter((x) => (opts.chapterId ? x.chapterId === opts.chapterId : true))
    .map((item) => ({
      item,
      score: scoreOverlap(query, `${item.title} ${Object.values(item.fields).join(' ')}`),
    }))
    .filter((h) => h.score > 0.05)
    .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id))
    .slice(0, topK);
}

// ---------- 章节上下文装配 ----------

export type ChapterContext = {
  chapterId: string;
  title: string;
  partName: string;
  solution?: SolutionItem;
  qa: QaItem[];
  cases: import('./schema').CaseItem[];
  assessments: ChapterAssessmentQuestion[];
  charts: ChartItem[];
  tools: ToolItem[];
  tables: TableItem[];
  laws: LawItem[];
};

/** 取一章的全部关联内容 —— AI 端口拼上下文的主力入口 */
export function getChapterContext(chapterId: string): ChapterContext | null {
  const d = loadDatasets();
  const idx = getIndex();
  const solution = idx.solutions.get(`sol-${chapterId}`);
  if (!solution) return null;
  return {
    chapterId,
    title: solution.chapterName,
    partName: solution.partName,
    solution,
    qa: solution.qaIds.map((id) => idx.qa.get(id)).filter((x): x is QaItem => !!x),
    cases: solution.caseIds.map((id) => idx.cases.get(id)).filter((x): x is NonNullable<typeof x> => !!x),
    assessments: solution.assessmentIds
      .map((id) => idx.assessments.get(id))
      .filter((x): x is ChapterAssessmentQuestion => !!x),
    charts: solution.chartIds.map((id) => idx.charts.get(id)).filter((x): x is ChartItem => !!x),
    tools: solution.toolIds.map((id) => idx.tools.get(id)).filter((x): x is ToolItem => !!x),
    tables: solution.tableIds.map((id) => idx.tables.get(id)).filter((x): x is TableItem => !!x),
    laws: solution.lawIds.map((id) => idx.laws.get(id)).filter((x): x is LawItem => !!x),
  };
}

// ---------- 展示层(唯一允许进站) ----------

let siteSafeCache: SiteSafeDataset | null = null;

/**
 * 载入展示层数据集。
 * ⚠ 展示层文件**不存在时抛错**, 不静默降级 —— 因为展示层缺失意味着
 *    "站点只能渲染内部素材层" 或者 "展示层还没建", 两种都必须让人知道。
 */
export function loadSiteSafe(): SiteSafeDataset {
  if (siteSafeCache) return siteSafeCache;
  const dir = resolveDatasetsDir();
  const file = path.join(dir, '5-site-safe.json');
  if (!existsSync(file)) {
    throw new Error(
      '找不到 datasets/5-site-safe.json。请先跑 content/labour-guide/tools/build-site-safe.mjs。',
    );
  }
  siteSafeCache = JSON.parse(readFileSync(file, 'utf8')) as SiteSafeDataset;
  return siteSafeCache;
}

/** 测试/脚本用: 换掉展示层缓存 */
export function setSiteSafe(ds: SiteSafeDataset | null): void {
  siteSafeCache = ds;
}

export type SiteSafeIndex = {
  chapters: Map<string, SiteSafeChapter>;
  tools: Map<string, SiteSafeTool>;
  charts: Map<string, SiteSafeChart>;
  risks: Map<string, SiteSafeRisk>;
  laws: Map<string, SiteSafeLaw>;
};

let siteSafeIndexCache: SiteSafeIndex | null = null;

export function getSiteSafeIndex(): SiteSafeIndex {
  if (siteSafeIndexCache) return siteSafeIndexCache;
  const d = loadSiteSafe();
  siteSafeIndexCache = {
    chapters: new Map(d.chapters.map((x) => [x.chapterId, x])),
    tools: new Map(d.tools.map((x) => [x.id, x])),
    charts: new Map(d.charts.map((x) => [x.id, x])),
    risks: new Map(d.risks.map((x) => [x.id, x])),
    laws: new Map(d.laws.map((x) => [x.id, x])),
  };
  return siteSafeIndexCache;
}

/** 一章的展示层内容(可直接喂给页面渲染) */
export function getSiteSafeChapter(chapterId: string): {
  chapter: SiteSafeChapter;
  charts: SiteSafeChart[];
  tools: SiteSafeTool[];
  risks: SiteSafeRisk[];
} | null {
  const idx = getSiteSafeIndex();
  const chapter = idx.chapters.get(chapterId);
  if (!chapter) return null;
  return {
    chapter,
    charts: chapter.chartIds.map((id) => idx.charts.get(id)).filter((x): x is SiteSafeChart => !!x),
    tools: chapter.toolIds.map((id) => idx.tools.get(id)).filter((x): x is SiteSafeTool => !!x),
    risks: chapter.riskIds.map((id) => idx.risks.get(id)).filter((x): x is SiteSafeRisk => !!x),
  };
}

/** 测试/脚本用: 换掉展示层索引缓存 */
export function setSiteSafeIndex(idx: SiteSafeIndex | null): void {
  siteSafeIndexCache = idx;
}

// ---------- 引用串 ----------

const BOOK_TITLE = '《AAA企业劳动用工风险管理实操指南》';

export function citeOf(
  dataset: DatasetId,
  id: string,
  opts: { title?: string; chapterTitle?: string; pdfPage?: number | null } = {},
): SourceRef {
  const page = opts.pdfPage ? `P${opts.pdfPage}` : '';
  const what = opts.title ?? '';
  const where = opts.chapterTitle ? ` · ${opts.chapterTitle}` : '';
  return {
    dataset,
    id,
    chapterTitle: opts.chapterTitle,
    title: opts.title,
    pdfPage: opts.pdfPage ?? null,
    cite: [BOOK_TITLE, page, what, where].filter(Boolean).join(' '),
    citePublic: citePublicOf(what, where),
  };
}

/**
 * 对外可展示的引用串 —— **不含书名、不含页码**。
 * ⚠ 这是唯一允许出现在公开页面上的引用形式。
 *    页面渲染时必须用 citePublic; 用 cite 等于给第三方出版物打广告。
 */
export function citePublicOf(title?: string, chapterTitle?: string): string {
  return [chapterTitle, title].filter(Boolean).join(' · ');
}

/** 把法条拆成 "《法名》第X条" 的引用形式(站点 prompt 要求用【】包裹渲染成 chip) */
export function articleRefs(law: LawItem, max = 3): string[] {
  const refs: string[] = [];
  for (const line of law.articles) {
    const m = line.match(/^第[一二三四五六七八九十百零〇\d]+条/);
    if (m) refs.push(`《${law.name}》${m[0]}`);
    if (refs.length >= max) break;
  }
  return refs;
}
