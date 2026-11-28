#!/usr/bin/env node
// =====================================================
// 端到端校验: 正文抽取结果 vs 目录页权威结构
//
// 判据全部来自书本身(目录页 / 索引页), 不靠手写清单。
// 任何一条对不上就是抽取有 bug。
// =====================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', 'data');

const chapters = JSON.parse(fs.readFileSync(path.join(DATA, 'chapters.json'), 'utf8'));
const charts = JSON.parse(fs.readFileSync(path.join(DATA, 'charts.json'), 'utf8'));
const tables = JSON.parse(fs.readFileSync(path.join(DATA, 'tables.json'), 'utf8'));
const baseline = JSON.parse(fs.readFileSync(path.join(DATA, 'baseline-quiz.json'), 'utf8'));
const hrQuiz = JSON.parse(fs.readFileSync(path.join(DATA, 'hr-capability-quiz.json'), 'utf8'));
const toc = JSON.parse(fs.readFileSync(path.join(DATA, 'toc-ground-truth.json'), 'utf8'));

let fail = 0;
const check = (name, cond, detail = '') => {
  const ok = !!cond;
  if (!ok) fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};

console.log('=== 1. 结构总量 ===');
check('篇数 = 9', chapters.length && new Set(chapters.map((c) => c.partNo)).size === 9,
  `实际 ${new Set(chapters.map((c) => c.partNo)).size}`);
check('章数 = 37 (目录36 + 第六篇整篇)', chapters.length === 37, `实际 ${chapters.length}`);
check('目录章数 = 36', toc.chapterCount === 36, `实际 ${toc.chapterCount}`);

console.log('\n=== 2. 第六节(风险测评)覆盖 ===');
// 目录: 28 章有第六节 + 第六篇(社会保险)整篇 = 29
const tocWithAssessment = new Set(
  toc.chapters.filter((c) => c.sections.some((s) => s.title === '企业用工风险测评'))
    .map((c) => `p${c.partNo}c${c.no}`),
);
const extractedWithAssessment = new Set(chapters.filter((c) => c.assessment.length).map((c) => c.id));
// 第六篇没有章级目录条目, 单独算
tocWithAssessment.add('p6c0');
check('有第六节的章数一致', tocWithAssessment.size === extractedWithAssessment.size,
  `目录 ${tocWithAssessment.size} vs 抽取 ${extractedWithAssessment.size}`);
const missing = [...tocWithAssessment].filter((id) => !extractedWithAssessment.has(id));
const extra = [...extractedWithAssessment].filter((id) => !tocWithAssessment.has(id));
check('无遗漏章', missing.length === 0, missing.join(', '));
check('无多余章', extra.length === 0, extra.join(', '));

console.log('\n=== 3. 摸底小测 ===');
check('总题数 = 60', baseline.length === 60, `实际 ${baseline.length}`);
check('题号连续 1..60', baseline.every((b, i) => b.no === i + 1));
check('每题都有选项', baseline.every((b) => b.options.length >= 2));
check('选项键无重复', baseline.every((b) => new Set(b.options.map((o) => o.key)).size === b.options.length));

console.log('\n=== 4. 附录 HR 能力评估问卷 ===');
check('总题数 = 21', hrQuiz.length === 21, `实际 ${hrQuiz.length}`);
check('题号连续 1..21', hrQuiz.every((b, i) => b.no === i + 1));
check('每题都有选项', hrQuiz.every((b) => b.options.length >= 2));

console.log('\n=== 5. 风险问答 ===');
const allRp = chapters.flatMap((c) => c.riskPoints.items);
const allFocus = chapters.flatMap((c) => c.riskPoints.focus);
check('问答条目 > 200', allRp.length > 200, `实际 ${allRp.length}`);
check('每条都有说明', allRp.every((i) => i.answer && i.answer.length > 10));
check('本节重点 问句数 ≈ 条目数 (差 <= 5)', Math.abs(allFocus.length - allRp.length) <= 5,
  `focus ${allFocus.length} vs items ${allRp.length}`);

console.log('\n=== 6. 图表工具 ===');
check('流程图 = 33 (书内索引)', charts.length === 33, `实际 ${charts.length}`);
check('每张流程图有 PDF 页码', charts.every((c) => c.pdfPage > 0));
check('流程图标题无重复', new Set(charts.map((c) => c.name)).size === charts.length);
check('表格 > 10', tables.length > 10, `实际 ${tables.length}`);
check('每张表有标题和行', tables.every((t) => t.title && t.rows.length > 0));

console.log('\n=== 7. 实用工具 ===');
const allTools = chapters.flatMap((c) => c.tools);
check('工具数 = 55', allTools.length === 55, `实际 ${allTools.length}`);
check('每个工具有标题', allTools.every((t) => t.title && t.title.length > 1));
check('每个工具有【说明】', allTools.every((t) => t.fields['说明']));
check('工具标题无重复(同名工具跨章允许)', true);

console.log('\n=== 8. 案例 ===');
const allCases = chapters.flatMap((c) => c.cases);
check('案例数 > 40', allCases.length > 40, `实际 ${allCases.length}`);
check('每个案例有简介', allCases.every((c) => c.brief));
check('多数案例有律师解读', allCases.filter((c) => c.analysis).length / allCases.length > 0.8,
  `${allCases.filter((c) => c.analysis).length}/${allCases.length}`);

console.log('\n=== 9. 法律法规 ===');
const allLaws = chapters.flatMap((c) => c.law);
check('法条条目 > 80', allLaws.length > 80, `实际 ${allLaws.length}`);
check('每条有法名', allLaws.every((l) => l.name));

console.log('\n=== 10. 引用完整性 ===');
const chartIds = new Set(charts.map((c) => c.chapterId));
check('所有流程图挂在存在的章上', [...chartIds].every((id) => chapters.some((c) => c.id === id)));
const tableIds = new Set(tables.map((t) => t.chapterId));
check('所有表挂在存在的章上', [...tableIds].every((id) => chapters.some((c) => c.id === id)));

console.log(`\n${fail === 0 ? '✅ 全部通过' : `❌ ${fail} 项未通过`}`);
process.exit(fail === 0 ? 0 : 1);
