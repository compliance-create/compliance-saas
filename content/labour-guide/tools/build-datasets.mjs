#!/usr/bin/env node
/**
 * =====================================================
 * 把抽取层(data/*.json)组装成**四大件数据集**(datasets/*.json)
 *
 *   1) 图表工具 charts-tools  —— 33 张流程图(PNG) + 55 套实用工具范本 + 16 张表格
 *   2) 问卷调查 surveys       —— 摸底小测 60 题 + HR 能力评估 21 题 + 各章风险测评 60 题
 *   3) 问题及答疑 qa          —— 214 条风险问答 + 213 条本节重点 + 55 个经典案例
 *   4) 解决方案 solutions     —— 37 章操作指引 + 102 条法条依据 + 交叉引用
 *
 * ⚠ 原则: **只搬运原文, 不改写措辞**。
 *    每条都带稳定 id / 章节定位 / pdfPage, 供 AI 端口做**可回溯的引用**(防编造)。
 *
 * ⚠ id 必须是纯 ASCII —— `scripts/make-zip.cjs` 打包时硬守卫"条目名必须全是 ASCII"。
 *    中文只出现在**内容**字段里(内容可以是中文, 文件名/ID 不能)。
 *
 * 用法: node tools/build-datasets.mjs
 * =====================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const OUT = path.join(ROOT, 'datasets');

const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const write = (f, obj) => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, f), JSON.stringify(obj, null, 2), 'utf8');
  const kb = (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(1);
  console.log(`  ${f.padEnd(26)} ${kb.padStart(8)} KB`);
};

const chapters = read('chapters.json');
const parts = read('parts.json');
const charts = read('charts.json');
const tables = read('tables.json');
const baseline = read('baseline-quiz.json');
const hrQuiz = read('hr-capability-quiz.json');
const stats = read('stats.json');

const chartManifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'assets', 'charts', 'manifest.json'), 'utf8'),
);

// ---------- 通用元信息 ----------
const SOURCE = {
  book: 'AAA企业劳动用工风险管理实操指南',
  kind: '纸质书 PDF',
  totalPdfPages: 513,
  structure: '9 篇 × 37 章 × 每章 6 节',
  extraction: 'pdftotext -raw / -layout 双源抽取 + WinRT 矢量渲染',
  verified: true,
  verification: [
    'tools/verify.mjs —— 30 项结构校验',
    'tools/check-charts.mjs —— 对书内"操作指引索引" 33/33 命中',
    'tools/check-tools.mjs —— 对书内"实用工具索引" 56/56 命中',
    'tools/verify-assessment.mjs —— 测评题题干完整性 60/60(含反证)',
  ],
};

const meta = (datasetId, title, extra = {}) => ({
  datasetId,
  title,
  version: '1.0.0',
  source: SOURCE,
  generatedBy: 'content/labour-guide/tools/build-datasets.mjs',
  ...extra,
});

const loc = (c) => ({
  chapterId: c.id,
  partNo: c.partNo,
  partName: c.partName,
  chapterNo: c.chapterNo,
  chapterName: c.chapterName,
});

// =====================================================
// 1) 图表工具
// =====================================================
const toolItems = [];
for (const c of chapters) {
  (c.tools || []).forEach((t, i) => {
    toolItems.push({
      id: `tool-${c.id}-${String(i + 1).padStart(2, '0')}`,
      kind: 'template',
      title: t.title,
      ...loc(c),
      pdfPage: t.pdfPage ?? null,
      // 【说明】/【适用】/【基本要素】/【法律风险】 —— 原文照搬
      fields: t.fields || {},
      body: t.template || '',
    });
  });
}

const chartItems = charts.map((c, i) => {
  const m = chartManifest[i];
  return {
    id: m.id,
    kind: 'flowchart',
    title: c.name,
    // ⚠ charts.json 里的条目**自带** chapterId/章号, 不能走 loc() —— loc() 取的是章对象的 .id
    chapterId: c.chapterId,
    partNo: c.partNo,
    partName: c.partName,
    chapterNo: c.chapterNo,
    chapterName: c.chapterName,
    pdfPage: c.pdfPage,
    // ⚠ 流程图是 PDF 里的**矢量图**, 文字层抽不出来 -> 只能出图, 没有结构化文字。
    //    所以这里只有图片资产, 没有 steps/节点字段。
    asset: {
      file: m.file,
      bytes: m.bytes,
      servedAs: m.servedAs, // ⚠️ 仅内部参考路径, 不可对外(见 publishable) // 复制到仓库根 public/charts/ 之后的 URL
      format: 'png',
      width: 1700,
      sourceType: 'pdf-vector-rasterized',
      // ⚠️⚠️ 这张 PNG 是从**书页**渲染出来的, 是作者的原创图示作品。
      //    本站没有该书的展示授权且页面公开可见 -> **不可对外发布**。
      //    对外只能用下面 redrawn 指向的自绘 SVG。
      publishable: false,
      internalOnly: true,
    },
    // 对外可用的图: 本方自绘版式(assets/charts-redrawn/*.svg)
    redrawn: {
      file: `${m.id}.svg`,
      servedAs: `/charts/${m.id}.svg`,
      sourceType: 'self-drawn-svg',
      publishable: true,
    },
    structured: false, // 显式声明: 这类图表没有结构化数据, AI 只能引用图不能改写图
  };
});

// ⚠ 表号**不能直接当 id**: 书里本身就有两张"4-3"表(p4c5 医疗期限与工作年限对照 /
//    p4c6 女职工三期管理注意事项) —— 书的编号自己撞了。
//    所以 id 用 章 id + 序号 保证唯一, no 保留书里的原始编号(便于回查)。
const tableItems = tables.map((t, i) => ({
  id: `table-${t.chapterId}-${String(i + 1).padStart(2, '0')}`,
  kind: 'table',
  title: t.title,
  no: t.no,
  chapterId: t.chapterId,
  partNo: t.partNo,
  chapterName: t.chapterName,
  pdfPage: t.pdfPage,
  headers: (t.cells && t.cells[0]) || [],
  rows: (t.cells || []).slice(1),
  rawRows: t.rows || [],
  structured: true,
}));

write(
  '1-charts-tools.json',
  {
    meta: meta('charts-tools', '图表工具', {
      counts: { charts: chartItems.length, tools: toolItems.length, tables: tableItems.length },
      notes: [
        '流程图 = 矢量图渲染的 PNG, 无结构化文字(AI 只能引用, 不能逐节点改写)',
        '实用工具 = 原文范本 + 【说明/适用/基本要素/法律风险】四段说明',
        '表格 = 已按列切分的结构化单元格',
      ],
    }),
    charts: chartItems,
    tools: toolItems,
    tables: tableItems,
  },
);

// =====================================================
// 2) 问卷调查
// =====================================================
const chapterAssessments = [];
for (const c of chapters) {
  (c.assessment || []).forEach((q, i) => {
    chapterAssessments.push({
      id: `sq-${c.id}-${String(i + 1).padStart(2, '0')}`,
      chapterId: c.id,
      partNo: c.partNo,
      partName: c.partName,
      chapterNo: c.chapterNo,
      chapterName: c.chapterName,
      no: q.no || String(i + 1),
      question: q.question,
      options: q.options || [],
      // 【问题设计目的】/【法律分析】 —— 原文照搬, 是 AI 回答时的**讲解锚点**
      purpose: q.purpose || '',
      analysis: q.analysis || '',
      pdfPage: q.pdfPage ?? null,
    });
  });
}

write(
  '2-surveys.json',
  {
    meta: meta('surveys', '问卷调查', {
      counts: {
        baseline: baseline.length,
        hrCapability: hrQuiz.length,
        chapterAssessment: chapterAssessments.length,
        total: baseline.length + hrQuiz.length + chapterAssessments.length,
      },
      notes: [
        '摸底小测 = 书前 60 题总题库(全章覆盖)',
        'HR 能力评估 = 附录 21 题(面向 HR 从业者能力自评)',
        '章节风险测评 = 各章第六节 60 题, 每题带【问题设计目的】与【法律分析】',
        '选项一律保留原文, 不做归一化; 正确答案未在书中给出, 不要由 AI 猜测',
      ],
    }),
    surveys: [
      {
        id: 'baseline',
        title: '摸底小测',
        scope: '书前总题库',
        questionCount: baseline.length,
        questions: baseline.map((q) => ({
          id: `bq-${q.no}`,
          no: q.no,
          question: q.question,
          options: q.options || [],
          pdfPage: q.pdfPage ?? null,
        })),
      },
      {
        id: 'hr-capability',
        title: '附录 HR 能力评估调查问卷',
        scope: '附录',
        questionCount: hrQuiz.length,
        questions: hrQuiz.map((q) => ({
          id: `hq-${q.no}`,
          no: q.no,
          question: q.question,
          options: q.options || [],
          pdfPage: q.pdfPage ?? null,
        })),
      },
      {
        id: 'chapter-assessment',
        title: '企业用工风险测评',
        scope: '各章第六节',
        questionCount: chapterAssessments.length,
        questions: chapterAssessments,
      },
    ],
  },
);

// =====================================================
// 3) 问题及答疑
// =====================================================
const qaItems = [];
const focusItems = [];
const caseItems = [];
for (const c of chapters) {
  (c.riskPoints?.items || []).forEach((q, i) => {
    qaItems.push({
      id: `qa-${c.id}-${String(i + 1).padStart(2, '0')}`,
      no: q.no || String(i + 1),
      question: q.question,
      answer: q.answer,
      ...loc(c),
      pdfPage: q.pdfPage ?? null,
    });
  });
  if ((c.riskPoints?.focus || []).length) {
    focusItems.push({
      id: `focus-${c.id}`,
      bullets: c.riskPoints.focus,
      ...loc(c),
    });
  }
  (c.cases || []).forEach((k, i) => {
    caseItems.push({
      id: `case-${c.id}-${String(i + 1).padStart(2, '0')}`,
      brief: k.brief,      // 案例简介
      focus: k.focus,      // 争议焦点
      judgment: k.judgment,// 判决结果
      analysis: k.analysis,// 律师解读
      ...loc(c),
      pdfPage: k.pdfPage ?? null,
    });
  });
}

write(
  '3-qa.json',
  {
    meta: meta('qa', '问题及答疑', {
      counts: { qa: qaItems.length, focusLists: focusItems.length, focusBullets: focusItems.reduce((s, f) => s + f.bullets.length, 0), cases: caseItems.length },
      notes: [
        'qa = 第一节"企业常见用工风险点"的逐条答疑(问 + 说明), 214 条',
        'focus = 每章开头的"本节重点"问题清单, 213 条',
        'cases = 第二节"经典案例"(简介/焦点/判决/律师解读), 55 个',
        '案例的判决结果与律师解读是**原文**, 引用时必须带案例 id, 不许改写结论',
      ],
    }),
    qa: qaItems,
    focuses: focusItems,
    cases: caseItems,
  },
);

// =====================================================
// 4) 解决方案
// =====================================================
const lawItems = [];
const lawIndex = new Map();
for (const c of chapters) {
  (c.law || []).forEach((l, i) => {
    const id = `law-${c.id}-${String(i + 1).padStart(2, '0')}`;
    lawItems.push({
      id,
      name: l.name,
      // 法条原文按行保留(书里是分栏排版, 行即原排版行)
      articles: l.articles || [],
      ...loc(c),
      pdfPage: l.pdfPage ?? null,
    });
    if (!lawIndex.has(l.name)) lawIndex.set(l.name, { name: l.name, count: 0, chapters: [] });
    const e = lawIndex.get(l.name);
    e.count++;
    if (!e.chapters.includes(c.id)) e.chapters.push(c.id);
  });
}

/** 表 id 查表(与 tableItems 的编号规则保持一致) */
const tableIdOf = (t) => {
  const i = tables.indexOf(t);
  return `table-${t.chapterId}-${String(i + 1).padStart(2, '0')}`;
};

const solutionItems = chapters.map((c) => ({
  id: `sol-${c.id}`,
  ...loc(c),
  // 第三节"操作指引"
  overview: c.operation?.overview || '',
  body: c.operation?.body || '',
  chartIds: (c.operation?.charts || []).map((ch, i) => {
    const idx = charts.findIndex((x) => x.name === ch.name && x.chapterId === c.id);
    return idx >= 0 ? chartManifest[idx].id : `chart-unknown-${c.id}-${i}`;
  }),
  toolIds: (c.tools || []).map((t, i) => `tool-${c.id}-${String(i + 1).padStart(2, '0')}`),
  tableIds: tables.filter((t) => t.chapterId === c.id).map(tableIdOf),
  lawIds: (c.law || []).map((l, i) => `law-${c.id}-${String(i + 1).padStart(2, '0')}`),
  assessmentIds: (c.assessment || []).map((q, i) => `sq-${c.id}-${String(i + 1).padStart(2, '0')}`),
  qaIds: (c.riskPoints?.items || []).map((q, i) => `qa-${c.id}-${String(i + 1).padStart(2, '0')}`),
  caseIds: (c.cases || []).map((k, i) => `case-${c.id}-${String(i + 1).padStart(2, '0')}`),
  pdfPage: null,
}));

write(
  '4-solutions.json',
  {
    meta: meta('solutions', '解决方案', {
      counts: { solutions: solutionItems.length, laws: lawItems.length, distinctLaws: lawIndex.size },
      notes: [
        'solution = 每章第三节"操作指引"(原文正文) + 指向图表工具/问卷/答疑/法条的交叉引用 id',
        'law = 第五节"法律法规及政策指南"的法条原文(102 条, 涉及 70+ 部法律法规)',
        '⚠ 法条校验是 advisory: 引用时只提示, 不许把认不出的法律名偷偷换成别的法',
        '⚠ 本数据集**不含任何金额** —— 金额由站点 impact-engine 按 impactKey 口径算, 不许在此编造',
      ],
    }),
    solutions: solutionItems,
    laws: lawItems,
    lawIndex: [...lawIndex.values()].sort((a, b) => b.count - a.count),
  },
);

// =====================================================
// manifest
// =====================================================
const manifest = {
  generatedBy: 'content/labour-guide/tools/build-datasets.mjs',
  version: '1.0.0',
  source: SOURCE,
  datasets: [
    { id: 'charts-tools', title: '图表工具', file: '1-charts-tools.json', counts: { charts: chartItems.length, tools: toolItems.length, tables: tableItems.length } },
    { id: 'surveys', title: '问卷调查', file: '2-surveys.json', counts: { baseline: baseline.length, hrCapability: hrQuiz.length, chapterAssessment: chapterAssessments.length, total: baseline.length + hrQuiz.length + chapterAssessments.length } },
    { id: 'qa', title: '问题及答疑', file: '3-qa.json', counts: { qa: qaItems.length, focuses: focusItems.length, cases: caseItems.length } },
    { id: 'solutions', title: '解决方案', file: '4-solutions.json', counts: { solutions: solutionItems.length, laws: lawItems.length, distinctLaws: lawIndex.size } },
  ],
  rawStats: stats,
  aiPorts: [
    { id: 'PORT_QA_ANSWER', dataset: 'qa', file: 'ai/ports.ts' },
    { id: 'PORT_SURVEY_EVAL', dataset: 'surveys', file: 'ai/ports.ts' },
    { id: 'PORT_TOOL_PICK', dataset: 'charts-tools', file: 'ai/ports.ts' },
    { id: 'PORT_SOLUTION_PLAN', dataset: 'solutions', file: 'ai/ports.ts' },
    { id: 'PORT_ITEM_SEED', dataset: 'solutions', file: 'ai/adapters/site-seed.ts' },
  ],
};
write('manifest.json', manifest);

console.log('\n四大件数据集已生成:');
console.log(`  图表工具  流程图 ${chartItems.length} / 工具 ${toolItems.length} / 表格 ${tableItems.length}`);
console.log(`  问卷调查  摸底 ${baseline.length} + HR ${hrQuiz.length} + 章节测评 ${chapterAssessments.length} = ${baseline.length + hrQuiz.length + chapterAssessments.length}`);
console.log(`  问题答疑  问答 ${qaItems.length} / 重点 ${focusItems.length} 组 / 案例 ${caseItems.length}`);
console.log(`  解决方案  指引 ${solutionItems.length} / 法条 ${lawItems.length} (${lawIndex.size} 部)`);
