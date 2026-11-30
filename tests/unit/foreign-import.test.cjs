// ============================================================
// 手写 xlsx 的导入识别 (回归)
// ============================================================
// 为什么单独测: 自家 write.ts 产出的文件能被自家 read.ts 读懂, 天经地义 ——
// 但客户上传的是 Excel / WPS / 在线表格导出的文件, 格式跟自家写入器无关。
// 这里用 tests/e2e/lib/foreign-xlsx.cjs 按 OOXML 规范裸拼一份 xlsx,
// 验证解析器面对「外来文件」也能:
//   - 定位表头行
//   - 认年份列、剔除带 E 的预测年
//   - 匹配科目字典
//   - 成本费用负数折正、财务费用保留原符号
//
// 用法: node foreign-import.test.cjs <项目根目录>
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
    path.join(OUT, 'finance', base),
    path.join(OUT, base),
  ];
  let lastErr = null;
  for (const c of candidates) {
    try { return require(c); } catch (e) { lastErr = e; }
  }
  throw new Error('找不到编译产物: ' + rel + ' (试过 ' + candidates.join(', ') + '); 最后一次错误: ' + (lastErr && lastErr.message));
}

const { parseXlsx } = load('xlsx/read.js');
const { importSheet } = load('finance/import.js');
// 本文件会被复制到临时输出目录里跑, 所以共享模块要按 ROOT 定位, 不能用相对路径
const { buildForeignXlsx, SAMPLE_ROWS } = require(path.join(ROOT, 'tests', 'e2e', 'lib', 'foreign-xlsx.cjs'));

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

(async () => {
  console.log('▶ 手写 xlsx 能被解析器读懂');
  const buf = await buildForeignXlsx('利润表', SAMPLE_ROWS);
  ok(buf.length > 800, 'xlsx 生成成功', buf.length + ' 字节');
  const parsed = await parseXlsx(buf);
  ok(parsed.sheets.length === 1, '解析出 1 个工作表', parsed.sheets.length);
  ok(parsed.sheetNames[0] === '利润表', '工作表名正确', parsed.sheetNames[0]);
  ok(parsed.sheets[0].rowCount === 12, '行数正确', parsed.sheets[0].rowCount);
  ok(parsed.sheets[0].colCount === 5, '列数正确', parsed.sheets[0].colCount);

  console.log('\n▶ 导入识别');
  const r = importSheet(parsed.sheets[0]);
  ok(r.headerRow === 2, '表头行定位正确', r.headerRow);
  ok(r.years.join(',') === '2022,2023,2024', '年份列识别正确', r.years.join(','));
  ok(r.forecastYearsInFile.join(',') === '2025E', '识别出文件里的预测年', r.forecastYearsInFile.join(','));
  ok(r.unitHint === '万元', '单位提示识别正确', r.unitHint);

  const byKey = Object.fromEntries(r.accounts.map((a) => [a.key, a]));
  const WANT = ['revenue', 'cogs', 'tax_surcharge', 'selling_expense', 'admin_expense',
    'rd_expense', 'finance_expense', 'pretax_profit', 'income_tax', 'net_profit'];
  const missing = WANT.filter((k) => !byKey[k]);
  ok(missing.length === 0, '10 个利润表科目全部认出', '缺: ' + missing.join(',') + ' / 实得: ' + Object.keys(byKey).join(','));

  near(byKey.revenue?.values['2023'], 1500, 1e-9, '营业收入 2023 值正确');
  near(byKey.cogs?.values['2023'], 800, 1e-9, '营业成本负数折算成金额正数');
  near(byKey.finance_expense?.values['2023'], -4, 1e-9, '财务费用保留原符号(负数=净利息收入)');
  near(byKey.net_profit?.values['2024'], 359.25, 1e-9, '净利润 2024 值正确');
  near(byKey.income_tax?.values['2023'], 94.25, 1e-9, '所得税 2023 值正确');

  console.log('\n▶ 非 xlsx 内容要解析失败而不是硬扛');
  let threw = false;
  try {
    const bad = await parseXlsx(Buffer.from('not an excel at all'));
    // jszip 解析不了会抛; 如果没抛, 说明至少 sheet 列表为空
    ok(!bad.sheets.length, '垃圾输入解析不出工作表');
  } catch {
    threw = true;
    ok(threw, '垃圾输入被拒绝(抛异常)');
  }

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
  console.log('════════════════════════════════');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
