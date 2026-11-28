import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve(process.argv[2] || '../data');
const chapters = JSON.parse(fs.readFileSync(path.join(DATA, 'chapters.json'), 'utf8'));

// 目录里标注"有第六节 企业用工风险测评"的章 (来自 PDF 目录页)
const WITH_ASSESSMENT = [
  'p1c3', 'p1c4', 'p1c5', 'p2c1', 'p2c2', 'p2c3', 'p3c1', 'p3c2', 'p3c3',
  'p4c3', 'p4c4', 'p4c5', 'p4c6', 'p5c1', 'p5c2', 'p6c0', 'p7c1', 'p7c2',
  'p8c1', 'p8c2', 'p8c3', 'p8c4', 'p8c5', 'p8c6', 'p8c7', 'p8c8', 'p8c9',
  'p9c1', 'p9c2', 'p9c3', 'p9c4',
];

console.log('=== 第六节(风险测评)覆盖 ===');
console.log('目录标注有第六节的章:', WITH_ASSESSMENT.length);
let ok = 0;
const missing = [];
for (const id of WITH_ASSESSMENT) {
  const c = chapters.find((x) => x.id === id);
  if (!c) { console.log(`  ? 章不存在: ${id}`); continue; }
  if (c.assessment.length) { ok++; continue; }
  missing.push(id);
}
console.log(`抽取到题目的章: ${ok}/${WITH_ASSESSMENT.length}`);
console.log('未抽到题目的章:', missing.join(', ') || '(无)');

// 有第六节但目录没列的
const extra = chapters.filter((c) => c.assessment.length && !WITH_ASSESSMENT.includes(c.id));
console.log('目录没列但抽到题目的章:', extra.map((c) => `${c.id}(${c.assessment.length})`).join(', ') || '(无)');

console.log('\n=== 题目总数 ===');
console.log('assessment 总数:', chapters.reduce((s, c) => s + c.assessment.length, 0));
console.log('带问题设计目的的:', chapters.reduce((s, c) => s + c.assessment.filter((a) => a.purpose).length, 0));
console.log('带法律分析的:', chapters.reduce((s, c) => s + c.assessment.filter((a) => a.analysis).length, 0));
console.log('有选项的:', chapters.reduce((s, c) => s + c.assessment.filter((a) => a.options.length).length, 0));

console.log('\n=== 风险问答 ===');
console.log('focus 问句总数:', chapters.reduce((s, c) => s + c.riskPoints.focus.length, 0));
console.log('有说明的条目:', chapters.reduce((s, c) => s + c.riskPoints.items.filter((i) => i.answer).length, 0));
console.log('问答条目总数:', chapters.reduce((s, c) => s + c.riskPoints.items.length, 0));

console.log('\n=== 实用工具 ===');
const tools = chapters.flatMap((c) => c.tools.map((t) => ({ ...t, id: c.id })));
console.log('工具总数:', tools.length);
console.log('有范本正文的:', tools.filter((t) => t.template).length);
console.log('有【说明】的:', tools.filter((t) => t.fields['说明']).length);
console.log('标题样例:', tools.slice(0, 8).map((t) => t.title).join(' | '));
