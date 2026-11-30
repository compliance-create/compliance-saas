// scripts/inspect-docx.cjs
// 快速读一个 docx, 看文本结构 (用于设计模板)
const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');

const target = process.argv[2] || 'C:\\Users\\Administrator\\Desktop\\民商事要素式起诉状\\买卖合同纠纷民事起诉状.docx';

(async () => {
  if (!fs.existsSync(target)) {
    console.error('NOT FOUND:', target);
    process.exit(1);
  }
  const buffer = fs.readFileSync(target);
  const result = await mammoth.extractRawText({ buffer });
  console.log('--- DOCX TEXT (前 3000 字符) ---');
  console.log(result.value.substring(0, 3000));
  console.log('--- TOTAL LENGTH:', result.value.length);
})();
