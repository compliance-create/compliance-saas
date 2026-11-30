// 验证 Excel 另存后的文件里富文本三色是否被完整保留
const fs = require('fs');
const path = require('path');
const Module = require('module');
const OUT = process.argv[2];
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request.startsWith('@/lib/')) {
    request = path.join(OUT, request.slice('@/lib/'.length).replace(/\.ts$/, '').replace(/\//g, path.sep) + '.js');
  }
  return origResolve.call(this, request, ...args);
};
const JSZip = require('jszip');

(async () => {
  const file = process.argv[3];
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  // Excel 另存后可能用 sharedStrings, 富文本会落在 sharedStrings 里
  const names = Object.keys(zip.files);
  let xml = '';
  for (const n of names) {
    if (/xl\/(worksheets\/sheet1\.xml|sharedStrings\.xml)$/.test(n)) {
      xml += await zip.file(n).async('string');
    }
  }

  let pass = 0, fail = 0;
  const ok = (c, m, e) => { if (c) { pass++; console.log('  PASS  ' + m); } else { fail++; console.log('  FAIL  ' + m + (e !== undefined ? '  → ' + e : '')); } };

  // 富文本: 应该有 <r> run, 带 strike 的(删除)、纯蓝不带strike的(新增)、黑色的(保留)
  const runs = xml.match(/<r>([\s\S]*?)<\/r>/g) || [];
  ok(runs.length > 0, 'Excel 另存后仍保留富文本 run', 'runs=' + runs.length);

  const withStrike = runs.filter((r) => /<strike\/>/.test(r));
  const blueNoStrike = runs.filter((r) => /FF0000FF/.test(r) && !/<strike\/>/.test(r));
  const black = runs.filter((r) => /FF000000/.test(r));
  ok(withStrike.length > 0, '存在「删除」段(蓝色+删除线)', 'n=' + withStrike.length);
  ok(blueNoStrike.length > 0, '存在「新增」段(纯蓝)', 'n=' + blueNoStrike.length);
  ok(black.length > 0, '存在「保留」段(黑色)', 'n=' + black.length);

  // 合并单元格
  const merges = xml.match(/<mergeCell ref="[^"]+"/g) || [];
  ok(merges.length >= 2, '合并单元格被保留', 'n=' + merges.length);
  console.log('       合并区:', merges.join(' '));

  // 末行免责文字
  ok(/本报告由/.test(xml), '末行免责说明存在');
  ok(/不构成法律意见/.test(xml), '末行免责说明内容完整');

  // 冻结窗格
  ok(/<pane[^>]*ySplit="2"/.test(xml), '冻结前 2 行');

  console.log(`\n小计: PASS ${pass} / FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
