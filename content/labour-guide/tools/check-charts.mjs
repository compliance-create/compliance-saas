import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve(process.argv[2] || '../data');
const charts = JSON.parse(fs.readFileSync(path.join(DATA, 'charts.json'), 'utf8'));

// 书里的「操作指引索引」权威清单(从 PDF 第 17-18 页读出)
const INDEX = [
  ['招聘流程图', 22], ['用人单位告知义务操作流程图', 22], ['企业内部背景调查流程图', 31],
  ['第三方背景调查合作流程图', 32], ['体检通知流程图', 45], ['录用通知流程图', 70],
  ['试用期管理流程图', 87], ['劳动合同订立流程图', 108], ['劳动合同变更实操流程图', 128],
  ['劳动合同临近期满的处理流程图', 154], ['薪资结构的拆分思路图', 166], ['薪酬支付的合法性指引图', 175],
  ['执行特殊工时制的流程图', 182], ['加班管理流程表', 192], ['请休假流程表', 203],
  ['病假申请流程图', 225], ['医疗期满用人单位工作流程图', 238], ['用人单位保密管理措施图', 252],
  ['竞业限制要素表', 267], ['培训与服务期流程图', null], ['社保实操流程图', null],
  ['规章制度制定及修订流程图', 287], ['规章制度制定注意事项图', 310], ['协商解除流程图', 326],
  ['员工主动辞职流程图', 337], ['员工被迫辞职流程图', 355], ['严重违规解除流程图', 366],
  ['不胜任解除流程图', 378], ['客观情况发生重大变化解除流程图', 380], ['文书通知送达流程图', 390],
  ['劳动合同到期后操作指引图', 399], ['经济性裁员操作流程图', 409], ['实习生用工管理流程图', 443],
];

console.log('=== 索引清单 vs 抽取结果 ===');
const got = new Map();
for (const c of charts) if (!got.has(c.name)) got.set(c.name, c);
let miss = 0;
for (const [name, printed] of INDEX) {
  const c = got.get(name);
  if (!c) { console.log(`  ✗ 缺失: ${name} (印刷${printed})`); miss++; continue; }
  console.log(`  ✓ ${name.padEnd(24)} ${c.chapterId} PDF${c.pdfPage}`);
}
console.log(`\n索引 ${INDEX.length} 项, 抽取命中 ${INDEX.length - miss}, 缺失 ${miss}`);
const extra = charts.filter((c) => !INDEX.some(([n]) => n === c.name));
console.log('抽取到但索引没有的:', extra.map((c) => c.name).join(', ') || '(无)');
