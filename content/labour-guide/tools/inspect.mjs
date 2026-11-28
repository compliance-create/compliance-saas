import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve(process.argv[2] || '../data');
const chapters = JSON.parse(fs.readFileSync(path.join(DATA, 'chapters.json'), 'utf8'));
const charts = JSON.parse(fs.readFileSync(path.join(DATA, 'charts.json'), 'utf8'));

console.log('=== 每章分布 ===');
for (const c of chapters) {
  console.log(
    `  ${c.id.padEnd(6)} p${c.partNo} ${(c.partName || '').padEnd(18)} c${String(c.chapterNo).padEnd(2)} ${(c.chapterName || '').padEnd(20)} rp=${String(c.riskPoints.items.length).padStart(2)} cases=${String(c.cases.length).padStart(2)} charts=${String(c.operation.charts.length).padStart(2)} tools=${String(c.tools.length).padStart(2)} asm=${String(c.assessment.length).padStart(2)} tables=${c.tables.length}`,
  );
}
console.log('\n=== charts ===');
for (const c of charts) console.log(`  ${c.name} | ${c.chapterId} | 印刷${c.page} -> PDF${c.pdfPage}`);

// 基线问卷题目完整性抽查
const baseline = JSON.parse(fs.readFileSync(path.join(DATA, 'baseline-quiz.json'), 'utf8'));
console.log('\n=== baseline quiz ===');
console.log('  count:', baseline.length);
console.log('  nos:', baseline.map((b) => b.no).join(','));
const noOpt = baseline.filter((b) => b.options.length === 0);
console.log('  无选项题:', noOpt.length, noOpt.slice(0, 5).map((b) => b.no).join(','));
console.log('  示例:', JSON.stringify(baseline[0], null, 2).slice(0, 600));
