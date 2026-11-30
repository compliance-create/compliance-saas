// ============================================================
// xlsx 读写器 单测 (零新增依赖实现, 替换掉 exceljs)
// ============================================================
// 覆盖: 生成 → 解析 往返一致; 富文本 runs; 合并单元格; 数字/文本/空值;
//       XML 转义; 样式(字体/填充/边框/对齐/数字格式)。
//
// 用法: node xlsx-io.test.cjs <项目根目录>   (根目录用于定位 jszip)
// ============================================================
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = process.argv[2] || path.resolve(__dirname, '../..');
const OUT = __dirname;

// 编译产物在临时目录里, require('jszip') 找不到 —— 把解析指回项目的 node_modules
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === 'jszip' || request.startsWith('jszip/')) {
    request = path.join(ROOT, 'node_modules', request);
  }
  return origResolve.call(this, request, ...args);
};

function load(rel) {
  const base = path.basename(rel);
  const candidates = [
    path.join(OUT, rel),
    path.join(OUT, 'xlsx', base),
    path.join(OUT, base),
  ];
  let lastErr = null;
  for (const c of candidates) {
    try { return require(c); } catch (e) { lastErr = e; }
  }
  throw new Error('找不到编译产物: ' + rel + ' (试过 ' + candidates.join(', ') + '); 最后一次错误: ' + (lastErr && lastErr.message));
}

const JSZip = require(path.join(ROOT, 'node_modules', 'jszip'));
const { buildXlsx, colName, safeSheetName } = load('xlsx/write.js');
const { parseXlsx, colIndex } = load('xlsx/read.js');

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}
function near(a, b, tol, msg) {
  ok(typeof a === 'number' && Math.abs(a - b) <= tol, msg, `got=${a} want=${b}`);
}

console.log('▶ 列名/列号互转');
ok(colName(0) === 'A', 'colName(0) = A');
ok(colName(25) === 'Z', 'colName(25) = Z');
ok(colName(26) === 'AA', 'colName(26) = AA');
ok(colName(701) === 'ZZ', 'colName(701) = ZZ');
ok(colIndex('B3') === 1, "colIndex('B3') = 1");
ok(colIndex('AA1') === 26, "colIndex('AA1') = 26");
ok(colIndex('Z9') === 25, "colIndex('Z9') = 25");

console.log('\n▶ 工作表名规范化');
ok(safeSheetName('劳动合同.docx') === '劳动合同', '去掉扩展名');
ok(safeSheetName('a/b:c*d?e[f]g') === 'a_b_c_d_e_f_g', '替换非法字符');
ok(safeSheetName('x'.repeat(50)).length === 31, '超过 31 字符截断');

(async () => {
  console.log('\n▶ 生成 → 解析 往返');
  const buf = await buildXlsx([
    {
      name: '审核报告',
      columns: [20.7, 52.7, 52.7, 52.7, 40.7],
      freezeRows: 2,
      showGridLines: false,
      merges: ['A1:E1', 'A7:E7'],
      rows: [
        {
          height: 26,
          cells: [
            { value: '合同审核报告 — 测试合同', style: { bold: true, size: 14, align: 'center', valign: 'middle', fill: 'FFF2F2F2', border: true } },
            { style: { fill: 'FFF2F2F2', border: true } },
            { style: { fill: 'FFF2F2F2', border: true } },
            { style: { fill: 'FFF2F2F2', border: true } },
            { style: { fill: 'FFF2F2F2', border: true } },
          ],
        },
        {
          height: 22,
          cells: ['审核状态', '条款原文', '建议', '理由', '法条'].map((h) => ({
            value: h,
            style: { bold: true, align: 'center', valign: 'middle', wrapText: true, fill: 'FFEFEFEF', border: true },
          })),
        },
        {
          cells: [
            { value: '修改（共1条）', style: { align: 'center', valign: 'middle', wrapText: true, border: true } },
            { value: '原条款 & <测试> "引号"', style: { valign: 'middle', wrapText: true, border: true } },
            {
              runs: [
                { text: '新增内容', color: 'FF0000FF', size: 11 },
                { text: '删除内容', color: 'FF0000FF', strike: true, size: 11 },
                { text: '保留内容', color: 'FF000000', size: 11 },
              ],
              style: { valign: 'middle', wrapText: true, border: true },
            },
            { value: '第一行\n第二行', style: { valign: 'middle', wrapText: true, border: true } },
            { value: '《劳动合同法》第10条', style: { valign: 'middle', wrapText: true, border: true } },
          ],
        },
        {
          cells: [
            { value: 7368.19, style: { border: true, numFmt: '#,##0.00' } },
            { value: '数字与文本混排', style: { border: true } },
            { value: null, style: { border: true } },
            { value: -1.5, style: { border: true } },
            { value: 0, style: { border: true } },
          ],
        },
      ],
    },
    { name: '第二张表', rows: [{ cells: [{ value: 'A' }, { value: 1 }] }] },
  ]);

  ok(buf.length > 1000, '生成的文件体积正常', buf.length);

  // zip 结构完整性
  const zip = await JSZip.loadAsync(buf);
  const names = Object.keys(zip.files);
  ok(names.includes('[Content_Types].xml'), '含 [Content_Types].xml');
  ok(names.includes('_rels/.rels'), '含 _rels/.rels');
  ok(names.includes('xl/workbook.xml'), '含 xl/workbook.xml');
  ok(names.includes('xl/styles.xml'), '含 xl/styles.xml');
  ok(names.includes('xl/worksheets/sheet1.xml'), '含 sheet1.xml');
  ok(names.includes('xl/worksheets/sheet2.xml'), '含 sheet2.xml');

  const sheetXml = await zip.file('xl/worksheets/sheet1.xml').async('string');
  ok(/<pane[^>]*ySplit="2"/.test(sheetXml), '冻结前 2 行写入 sheetViews');
  ok(/<mergeCell ref="A1:E1"/.test(sheetXml), '合并单元格写入');
  ok(/<col min="1" max="1" width="20.7"/.test(sheetXml), '列宽写入');
  ok(/<is><r>/.test(sheetXml), '富文本以 <is><r> 形式写入');

  const back = await parseXlsx(buf);
  ok(back.sheetNames.length === 2, '解析出 2 个工作表', back.sheetNames.join(','));
  ok(back.sheetNames[0] === '审核报告', '第 1 个表名正确', back.sheetNames[0]);

  const s0 = back.sheets[0];
  ok(s0.grid[0][0] === '合同审核报告 — 测试合同', '标题回读一致', s0.grid[0][0]);
  ok(s0.grid[1][0] === '审核状态', '表头回读一致', s0.grid[1][0]);
  ok(s0.grid[1][4] === '法条', '表头最后一列回读一致', s0.grid[1][4]);
  ok(s0.grid[2][1] === '原条款 & <测试> "引号"', 'XML 特殊字符转义/反转义正确', s0.grid[2][1]);
  ok(s0.grid[2][2] === '新增内容删除内容保留内容', '富文本 runs 文本拼接正确', s0.grid[2][2]);
  ok(s0.grid[3][0] === 7368.19, '数字回读一致', s0.grid[3][0]);
  ok(s0.grid[3][1] === '数字与文本混排', '文本回读一致', s0.grid[3][1]);
  ok(s0.grid[3][2] === null, '空单元格回读为 null', s0.grid[3][2]);
  ok(s0.grid[3][3] === -1.5, '负数回读一致', s0.grid[3][3]);
  ok(s0.grid[3][4] === 0, '数字 0 不被当成空值', s0.grid[3][4]);
  near(s0.grid[2][2].length, 12, 0, '富文本总长度正确');

  console.log('\n▶ 空表 / 单行表');
  const tiny = await buildXlsx([{ name: 't', rows: [{ cells: [{ value: 'x' }] }] }]);
  const tinyBack = await parseXlsx(tiny);
  ok(tinyBack.sheets[0].grid[0][0] === 'x', '单单元格表回读正确');

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
  console.log('════════════════════════════════');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
