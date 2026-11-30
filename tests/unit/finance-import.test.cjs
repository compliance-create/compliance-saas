// ============================================================
// 财务模型 · Excel 导入 单测
// ============================================================
// 用自造的宽表 xlsx(用本项目自己的写入器生成)模拟客户上传的报表,
// 验证: 表头行识别 / 年份列识别 / 科目匹配 / 负数费用归一 /
//       预测年份(带E)剔除 / 精确匹配优先 / 自动选表。
//
// 用法: node finance-import.test.cjs <项目根目录>
// ============================================================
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

const { buildXlsx } = load('xlsx/write.js');
const { parseXlsx } = load('xlsx/read.js');
const { importSheet, importWorkbook, toFinanceValues } = load('finance/import.js');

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

/** 造一张典型的小微企业利润表(宽表) */
function incomeSheet() {
  const rows = [
    {
      cells: [
        { value: '示例科技有限公司 - 利润表 (单位 : 万元)' },
      ],
    },
    {
      cells: [
        { value: '项目' }, { value: '2022' }, { value: '2023' }, { value: '2024' },
      ],
    },
    { cells: [{ value: '营业收入' }, { value: 1200 }, { value: 1500 }, { value: 1800 }] },
    { cells: [{ value: '营业成本' }, { value: -700 }, { value: -800 }, { value: -950 }] },
    { cells: [{ value: '税金及附加' }, { value: 12 }, { value: 15 }, { value: 18 }] },
    { cells: [{ value: '销售费用' }, { value: 80 }, { value: 100 }, { value: 120 }] },
    { cells: [{ value: '管理费用' }, { value: 60 }, { value: 70 }, { value: 80 }] },
    { cells: [{ value: '研发费用' }, { value: 20 }, { value: 30 }, { value: 40 }] },
    { cells: [{ value: '财务费用' }, { value: 5 }, { value: 4 }, { value: 3 }] },
    { cells: [{ value: '利润总额' }, { value: 253 }, { value: 377 }, { value: 479 }] },
    { cells: [{ value: '所得税' }, { value: 63.25 }, { value: 94.25 }, { value: 119.75 }] },
    { cells: [{ value: '净利润' }, { value: 189.75 }, { value: 282.75 }, { value: 359.25 }] },
  ];
  return { name: '利润表', rows };
}

/** 造一张含预测年(带 E)的表 */
function forecastSheet() {
  return {
    name: '预测表',
    rows: [
      { cells: [{ value: '项目' }, { value: '2022' }, { value: '2023' }, { value: '2024E' }] },
      { cells: [{ value: '营业收入' }, { value: 1200 }, { value: 1500 }, { value: 1900 }] },
      { cells: [{ value: '营业成本' }, { value: -700 }, { value: -800 }, { value: -1000 }] },
    ],
  };
}

(async () => {
  console.log('▶ 宽表导入');
  const buf = await buildXlsx([incomeSheet()]);
  const parsed = await parseXlsx(buf);
  const r = importSheet(parsed.sheets[0]);

  ok(r.headerRow === 2, '表头行定位正确', r.headerRow);
  ok(r.years.join(',') === '2022,2023,2024', '年份列识别正确', r.years.join(','));
  ok(r.unitHint === '万元', '单位提示识别正确', r.unitHint);
  ok(r.accounts.length >= 8, '识别出足够多的科目', r.accounts.length);

  const byKey = Object.fromEntries(r.accounts.map((a) => [a.key, a]));
  ok(!!byKey.revenue, '认出营业收入');
  near(byKey.revenue?.values['2023'], 1500, 1e-9, '营业收入 2023 值正确');
  near(byKey.cogs?.values['2023'], 800, 1e-9, '营业成本负数被折算成正数金额');
  near(byKey.selling_expense?.values['2022'], 80, 1e-9, '销售费用值正确');
  ok(!!byKey.pretax_profit, '认出利润总额');
  ok(!!byKey.net_profit, '认出净利润');
  ok(!!byKey.income_tax, '认出所得税');

  console.log('\n▶ 预测年份(带 E)被剔除');
  const fbuf = await buildXlsx([forecastSheet()]);
  const fparsed = await parseXlsx(fbuf);
  const fr = importSheet(fparsed.sheets[0]);
  ok(fr.years.join(',') === '2022,2023', '带 E 的年份不进历史数据', fr.years.join(','));
  ok(fr.forecastYearsInFile.join(',') === '2024E', '识别出文件里的预测年', fr.forecastYearsInFile.join(','));
  ok(fr.notes.some((n) => n.includes('预测年份')), '给出预测年忽略提示');

  console.log('\n▶ 精确匹配优先');
  const combo = {
    name: '组合行',
    rows: [
      { cells: [{ value: '项目' }, { value: '2022' }, { value: '2023' }] },
      { cells: [{ value: '应收票据及应收账款' }, { value: 300 }, { value: 400 }] },
      { cells: [{ value: '应收账款' }, { value: 280 }, { value: 390 }] },
      { cells: [{ value: '营业收入' }, { value: 1000 }, { value: 1200 }] },
      { cells: [{ value: '营业成本' }, { value: 600 }, { value: 700 }] },
    ],
  };
  const cbuf = await buildXlsx([combo]);
  const cparsed = await parseXlsx(cbuf);
  const cr = importSheet(cparsed.sheets[0]);
  const crByKey = Object.fromEntries(cr.accounts.map((a) => [a.key, a]));
  near(crByKey.accounts_receivable?.values['2023'], 390, 1e-9,
    '「应收账款」精确行覆盖「应收票据及应收账款」模糊行');

  console.log('\n▶ 自动选表优先利润表');
  const multi = await buildXlsx([
    { name: '现金流量表', rows: [
      { cells: [{ value: '项目' }, { value: '2022' }, { value: '2023' }] },
      { cells: [{ value: '经营活动产生的现金流量净额' }, { value: 100 }, { value: 200 }] },
      { cells: [{ value: '资本开支' }, { value: 30 }, { value: 40 }] },
    ] },
    incomeSheet(),
  ]);
  const mparsed = await parseXlsx(multi);
  const best = importWorkbook(mparsed);
  ok(best.sheetName === '利润表', '自动选中利润表而不是科目更多的表', best.sheetName);
  ok(best.accounts.some((a) => a.key === 'revenue'), '选中表含营业收入');

  console.log('\n▶ 转换到引擎输入结构');
  const values = toFinanceValues(best.accounts);
  ok(!!values.revenue && !!values.revenue['2023'], 'values.revenue[2023] 存在');
  near(values.revenue['2023'], 1500, 1e-9, '引擎输入值正确');

  console.log('\n▶ 无年份表头时给出提示');
  const junk = await buildXlsx([{ name: 'junk', rows: [{ cells: [{ value: '随便写点东西' }] }] }]);
  const jparsed = await parseXlsx(await buildXlsx([{ name: 'junk', rows: [{ cells: [{ value: '随便写点东西' }] }] }]));
  const jr = importSheet(jparsed.sheets[0]);
  ok(jr.accounts.length === 0, '认不出科目');
  ok(jr.notes.length > 0, '给出提示', jr.notes.join(' | '));

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
  console.log('════════════════════════════════');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
