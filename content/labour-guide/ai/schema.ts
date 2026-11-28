// =====================================================
// 《AAA企业劳动用工风险管理实操指南》四大件数据集 —— 类型契约
//
// 四大件(datasets/*.json)与本文件是**一对一**的:
//   改了 JSON 的字段 -> 必须同步改这里的类型 -> 再改 ai/ports.ts 的装配器。
//   `tools/build-datasets.mjs` 负责生成 JSON, 本文件只描述它的**形状**。
//
// ⚠ 全局纪律(来自项目 AGENTS.md):
//   1. 法条校验是 advisory —— 只提示, **不改写** AI 输出; 认不出的法律名不许偷偷换成别的法。
//   2. 对外文案里的数字要能被代码佐证 —— 本数据集**不含任何金额**。
//   3. impactKey 留空会走 impact-engine 的兜底公式凭空算钱 -> 数据集侧只给**定性**口径,
//      金额一律交给站点已注册的 impactKey 规则。
// =====================================================

export type DatasetId = 'charts-tools' | 'surveys' | 'qa' | 'solutions' | 'site-safe';

// ---------- 通用 ----------

/** 条目的来源定位 —— AI 的每一句结论都要能靠它回溯到书上的原文 */
export type SourceRef = {
  dataset: DatasetId;
  /** 稳定 id(如 qa-p1c1-01 / chart-07 / tool-p5c1-02) */
  id: string;
  chapterId?: string;
  chapterTitle?: string;
  title?: string;
  /** 书里的 PDF 页码(1-based) */
  pdfPage?: number | null;
  /** 人读引用串, 形如「《AAA企业劳动用工风险管理实操指南》P44 招聘流程图」 */
  cite: string;
  /**
   * 对外可展示的引用串 —— **不含书名、不含页码**。
   * ⚠ `cite` 只用于内部溯源(日志/调试/内部报告), 一旦要出现在公开页面上,
   *    必须改用 `citePublic`, 否则等于在页面上给第三方出版物打广告。
   */
  citePublic?: string;
};

/** 公司上下文 —— 与站点 src/lib 的 company/industry 口径一致 */
export type PortContext = {
  companyName?: string;
  industryCode?: string;
  headcount?: number;
  revenueCents?: number;
};

// =====================================================
// 1) 图表工具
// =====================================================

export type ChartAsset = {
  file: string;
  bytes: number;
  /** 复制到仓库根 public/charts/ 之后的对外 URL */
  servedAs: string;
  format: 'png';
  width: number;
  sourceType: 'pdf-vector-rasterized';
};

export type ChartItem = {
  id: string;
  kind: 'flowchart';
  title: string;
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
  pdfPage: number | null;
  asset: ChartAsset;
  /** 流程图是矢量图, 文字层抽不出来 -> 没有结构化文字, AI 只能引用不能改写 */
  structured: false;
};

export type ToolItem = {
  id: string;
  kind: 'template';
  title: string;
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
  pdfPage: number | null;
  /** 【说明】/【适用】/【基本要素】/【法律风险】 —— 原文照搬 */
  fields: Record<string, string>;
  /** 范本正文(原文) */
  body: string;
};

export type TableItem = {
  id: string;
  kind: 'table';
  title: string;
  no: string;
  chapterId: string;
  partNo: number;
  chapterName: string;
  pdfPage: number | null;
  headers: string[];
  rows: string[][];
  rawRows: string[];
  structured: true;
};

export type ChartsToolsDataset = {
  meta: DatasetMeta;
  charts: ChartItem[];
  tools: ToolItem[];
  tables: TableItem[];
};

// =====================================================
// 2) 问卷调查
// =====================================================

export type SurveyOption = { key: string; text: string };

export type SurveyQuestion = {
  id: string;
  no: number | string;
  question: string;
  options: SurveyOption[];
  pdfPage?: number | null;
};

/** 章节第六节的测评题 —— 比总题库多两段**原文讲解**, 是 AI 回答的锚点 */
export type ChapterAssessmentQuestion = SurveyQuestion & {
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
  /** 【问题设计目的】 */
  purpose: string;
  /** 【法律分析】 */
  analysis: string;
};

export type Survey = {
  id: 'baseline' | 'hr-capability' | 'chapter-assessment';
  title: string;
  scope: string;
  questionCount: number;
  questions: Array<SurveyQuestion | ChapterAssessmentQuestion>;
};

export type SurveysDataset = {
  meta: DatasetMeta;
  surveys: Survey[];
};

// =====================================================
// 3) 问题及答疑
// =====================================================

export type QaItem = {
  id: string;
  no: string;
  question: string;
  /** 原文"说明" */
  answer: string;
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
  pdfPage: number | null;
};

export type FocusList = {
  id: string;
  bullets: string[];
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
};

export type CaseItem = {
  id: string;
  /** 案例简介 */
  brief: string;
  /** 争议焦点 */
  focus: string;
  /** 判决结果 */
  judgment: string;
  /** 律师解读 */
  analysis: string;
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
  pdfPage: number | null;
};

export type QaDataset = {
  meta: DatasetMeta;
  qa: QaItem[];
  focuses: FocusList[];
  cases: CaseItem[];
};

// =====================================================
// 4) 解决方案
// =====================================================

export type LawItem = {
  id: string;
  name: string;
  /** 法条原文(按书里的排版行保留) */
  articles: string[];
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
  pdfPage: number | null;
};

export type SolutionItem = {
  id: string;
  chapterId: string;
  partNo: number;
  partName: string;
  chapterNo: number;
  chapterName: string;
  /** 操作指引导语 */
  overview: string;
  /** 操作指引正文(原文) */
  body: string;
  chartIds: string[];
  toolIds: string[];
  tableIds: string[];
  lawIds: string[];
  assessmentIds: string[];
  qaIds: string[];
  caseIds: string[];
  pdfPage: number | null;
};

export type SolutionsDataset = {
  meta: DatasetMeta;
  solutions: SolutionItem[];
  laws: LawItem[];
  lawIndex: Array<{ name: string; count: number; chapters: string[] }>;
};

// =====================================================
// 数据集元信息
// =====================================================

export type DatasetMeta = {
  datasetId: DatasetId;
  title: string;
  version: string;
  source: {
    book: string;
    kind: string;
    totalPdfPages: number;
    structure: string;
    extraction: string;
    verified: boolean;
    verification: string[];
  };
  generatedBy: string;
  counts: Record<string, number>;
  notes?: string[];
};

export type DatasetBundle = {
  'charts-tools': ChartsToolsDataset;
  surveys: SurveysDataset;
  qa: QaDataset;
  solutions: SolutionsDataset;
};

// =====================================================
// 5) 展示层 —— **唯一允许进站**的数据集
//
// ⚠ 这一层的每一句文字都是"回到法律依据重新组织"的自有表述,
//    不含任何第三方出版物的原文; 图表指向本方自绘的 assets/charts-redrawn/*.svg。
//    内部素材层(1..4)保留原文, 只供检索与 AI 端口使用, **不得进入页面渲染**。
//    边界细则见 docs/COPYRIGHT.md, 写作规范见 docs/SITE-SAFE-SPEC.md。
// =====================================================

export type SiteSafeMeta = {
  datasetId: 'site-safe';
  title: string;
  version: string;
  policy: string;
  disclaimer: string;
  generatedBy: string;
  counts: Record<string, number>;
  notes?: string[];
  sourceParts?: string[];
};

export type SiteSafeChapter = {
  chapterId: string;
  /** 篇号 */
  partNo: number;
  /** 篇名 */
  partName: string;
  chapterNo: number;
  /** 书里的章名(主题标签) */
  chapterName: string;
  /** 站点展示用的完整章标题, 形如「第1篇  招聘入职 · 第1章  招聘广告」 */
  chapterTitle: string;
  title: string;
  /** 自有表述摘要 */
  summary: string;
  /** 自有表述关键动作 */
  keyActions: string[];
  legalBasis: string[];
  chartIds: string[];
  toolIds: string[];
  riskIds: string[];
};

export type SiteSafeToolField = {
  label: string;
  hint: string;
};

export type SiteSafeTool = {
  id: string;
  /** 所属章(p1c1 …) —— 由 build-site-safe.mjs 从 id 派生 */
  chapterId: string;
  name: string;
  purpose: string;
  usage: string;
  fields: SiteSafeToolField[];
  legalBasis: string[];
  redFlags: string[];
};

export type SiteSafeChart = {
  id: string;
  title: string;
  subtitle: string;
  kind: 'flow' | 'table';
  /** 相对 content/labour-guide 的自绘 SVG 路径 */
  svg: string;
  legalBasis: string[];
  /** 依据什么整理 —— 不含书名 */
  sourceNote: string;
};

export type SiteSafeRisk = {
  id: string;
  /** 所属章(p1c1 …) */
  chapterId: string;
  topic: string;
  issue: string;
  action: string;
  legalBasis: string[];
};

export type SiteSafeLaw = {
  id: string;
  /** 所属章(p1c1 …) */
  chapterId: string;
  name: string;
  /** 条文号, 形如 ["第八条"] */
  articles: string[];
  /**
   * 已标注**失效**的条文号(可选), 形如 ["第五条"]。
   *
   * ⚠ 这些条文**不得**作为依据引用:
   *   端口会把它们排除出 legalBasis 池, 并在 validate 里判红。
   *   失效条文只允许在答案里作为背景说明提及(且必须写明"已失效")。
   * ⚠ 格式必须与 articles 一致(同为中文数字或同为阿拉伯数字),
   *   否则排除会失效 —— 构建脚本 build-site-safe.mjs 会把两边一起归一化。
   */
  invalidArticles?: string[];
  /** 自有表述的规范要点 */
  point: string;
};

export type SiteSafeDataset = {
  meta: SiteSafeMeta;
  chapters: SiteSafeChapter[];
  tools: SiteSafeTool[];
  charts: SiteSafeChart[];
  risks: SiteSafeRisk[];
  laws: SiteSafeLaw[];
};
