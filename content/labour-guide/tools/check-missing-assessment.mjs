import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve(process.argv[2] || '../data');
const chapters = JSON.parse(fs.readFileSync(path.join(DATA, 'chapters.json'), 'utf8'));

// 判定: 该章正文里到底有没有"第六节 企业用工风险测评"这个节
// 依据 = 第五节(法律法规)之后是否还有内容/标记, 以及第六节的题目是否抽出来了
console.log('=== 每章第六节体检 ===');
const withSec = [];
const withoutSec = [];
for (const c of chapters) {
  const has = c.assessment.length > 0;
  (has ? withSec : withoutSec).push(c.id);
}
console.log('抽到题目的章:', withSec.length);
console.log('未抽到题目的章:', withoutSec.join(', '));

// 直接看这两章的正文尾部(第五节之后有没有第六节)
for (const id of withoutSec) {
  const c = chapters.find((x) => x.id === id);
  console.log(`\n--- ${id} ${c.partName}/${c.chapterName} ---`);
  console.log('  law 条目数:', c.law.length);
  console.log('  law 最后一条:', JSON.stringify(c.law[c.law.length - 1]?.articles?.slice(-2) || []).slice(0, 300));
  console.log('  operation.body 尾部:', c.operation.body.slice(-160));
}
