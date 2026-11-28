#!/usr/bin/env node
/**
 * =====================================================
 * 展示层作者素材包生成器
 *
 * 目的: 给"自有表述撰写者"(子 Agent)提供**按篇切分**的素材,
 *       让撰写工作可以并行, 且互不覆盖文件。
 *
 * ⚠ 刻意**不包含** cases(案例): 案例是叙事性文字 + 律师评析,
 *    著作权风险最高, 展示层 v1 决定不收录。
 *    不给撰写者看, 是为了从源头避免"顺手抄一句"。
 *
 * 用法: node tools/build-site-safe-sources.mjs
 * 输出: data/site-safe/_src/part-N.json  (N = 1..9)
 * =====================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const D = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const qa = D('datasets/3-qa.json');
const sol = D('datasets/4-solutions.json');
const ct = D('datasets/1-charts-tools.json');
const redrawn = D('data/charts-redrawn.json');
const parts = D('data/parts.json');

const OUT = path.join(ROOT, 'data', 'site-safe', '_src');
fs.mkdirSync(OUT, { recursive: true });

const chartByChapter = new Map();
for (const c of ct.charts) {
  if (!chartByChapter.has(c.chapterId)) chartByChapter.set(c.chapterId, []);
  chartByChapter.get(c.chapterId).push(c);
}
const toolByChapter = new Map();
for (const t of ct.tools) {
  if (!toolByChapter.has(t.chapterId)) toolByChapter.set(t.chapterId, []);
  toolByChapter.get(t.chapterId).push(t);
}
const tableByChapter = new Map();
for (const t of ct.tables) {
  if (!tableByChapter.has(t.chapterId)) tableByChapter.set(t.chapterId, []);
  tableByChapter.get(t.chapterId).push(t);
}
const solByChapter = new Map(sol.solutions.map((s) => [s.chapterId, s]));
const lawByChapter = new Map();
for (const l of sol.laws) {
  if (!lawByChapter.has(l.chapterId)) lawByChapter.set(l.chapterId, []);
  lawByChapter.get(l.chapterId).push(l);
}
const qaByChapter = new Map();
for (const q of qa.qa) {
  if (!qaByChapter.has(q.chapterId)) qaByChapter.set(q.chapterId, []);
  qaByChapter.get(q.chapterId).push(q);
}
const focusByChapter = new Map(qa.focuses.map((f) => [f.chapterId, f]));
const redrawById = new Map(redrawn.map((r) => [r.id, r]));

const ART = /第[零一二三四五六七八九十百]+条/g;

function articleNumbers(law) {
  const text = (law.articles || []).join('');
  const set = [];
  for (const m of text.matchAll(ART)) if (!set.includes(m[0])) set.push(m[0]);
  return set;
}

// ---- 按篇分组 ----
const partList = Array.isArray(parts) ? parts : parts.parts || Object.values(parts);
const byPart = new Map();
for (const s of sol.solutions) {
  if (!byPart.has(s.partNo)) byPart.set(s.partNo, []);
  byPart.get(s.partNo).push(s);
}

const index = [];
for (const [partNo, chapters] of [...byPart.entries()].sort((a, b) => a[0] - b[0])) {
  const partMeta = partList.find((p) => p.partNo === partNo) || {};
  const bundle = {
    partNo,
    partName: chapters[0]?.partName || partMeta.name || '',
    chapters: [],
  };
  for (const s of chapters) {
    const focus = focusByChapter.get(s.chapterId);
    const charts = (chartByChapter.get(s.chapterId) || []).map((c) => {
      const r = redrawById.get(c.id);
      return {
        id: c.id,
        // 重绘后的自有标题(已经定稿, 撰写者只需对齐用词)
        redrawnTitle: r ? r.title : c.title,
        redrawnSubtitle: r ? r.subtitle || '' : '',
        redrawnSteps: r ? (r.steps || []).map((st) => st.label) : [],
        redrawnBranches: r ? (r.branches || []).map((b) => b.question || '') : [],
        originalTitleInBook: c.title,
      };
    });
    bundle.chapters.push({
      chapterId: s.chapterId,
      chapterNo: s.chapterNo,
      chapterName: s.chapterName,
      // --- 内部素材(仅供理解事实与考点, 不得沿用措辞) ---
      solutionBody: s.body || '',
      focusBullets: focus ? focus.bullets : [],
      risks: (qaByChapter.get(s.chapterId) || []).map((q) => ({
        id: q.id,
        question: q.question,
        answer: q.answer,
      })),
      tools: (toolByChapter.get(s.chapterId) || []).map((t) => ({
        id: t.id,
        title: t.title,
        fields: t.fields || {},
        body: t.body || '',
      })),
      tables: (tableByChapter.get(s.chapterId) || []).map((t) => ({
        id: t.id,
        title: t.title,
        headers: t.headers,
        rows: t.rows,
      })),
      laws: (lawByChapter.get(s.chapterId) || []).map((l) => ({
        id: l.id,
        name: l.name,
        articleNumbers: articleNumbers(l),
        rawExcerpt: (l.articles || []).join(''),
      })),
      charts,
    });
  }
  const file = path.join(OUT, `part-${partNo}.json`);
  fs.writeFileSync(file, JSON.stringify(bundle, null, 2), 'utf8');
  index.push({
    partNo,
    partName: bundle.partName,
    file: `data/site-safe/_src/part-${partNo}.json`,
    chapters: bundle.chapters.length,
    tools: bundle.chapters.reduce((s, c) => s + c.tools.length, 0),
    risks: bundle.chapters.reduce((s, c) => s + c.risks.length, 0),
    laws: bundle.chapters.reduce((s, c) => s + c.laws.length, 0),
    bytes: fs.statSync(file).size,
  });
}

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
console.log('素材包:', index.length, '篇');
for (const i of index) {
  console.log(
    `  第${i.partNo}篇 ${i.partName}: ${i.chapters} 章 / ${i.tools} 范本 / ${i.risks} 风险 / ${i.laws} 法条  (${(i.bytes / 1024).toFixed(0)} KB)`,
  );
}
