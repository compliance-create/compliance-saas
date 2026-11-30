// ============================================================
// 财务模型 · 收入驱动线(量价拆解) 单测
// ============================================================
// 测的是这条链的每一环:
//   1. 引擎: 填了驱动线 → **预测年**的收入按「量 × 价 × 期间系数」算
//   2. 引擎: 历史年**不受影响**(历史年永远用用户录入的真实数)
//   3. 引擎: 基期量价**不绑年份** —— 改了历史年范围, 驱动线不会整个失效
//   4. 引擎: 驱动线没填全 → 回落到默认增长率, **不能**让整张表变成空白
//   5. 口径: 引擎如实报告用的是哪种口径(lines / mixed / growth)
//   6. 完整性: 驱动线**不能打破三表闭环**
//   7. 清洗: assumptionsJson 只放行白名单字段
//   8. 同源: 屏幕(录入面板)/导出(第 7 张表)用的是**同一个算式**
//   9. 勾稽: 导出表里「驱动线合计收入」必须等于「引擎预测营业收入」
//
// 用法: node finance-revenue-lines.test.cjs [编译输出目录]
// ============================================================
const path = require('path');
const fs = require('fs');

const OUT = process.argv[2] || __dirname;

function load(rel) {
  const base = path.basename(rel);
  const candidates = [
    path.join(OUT, rel),
    path.join(OUT, 'finance', base),
    path.join(OUT, base),
    path.join(OUT, 'lib', 'finance', base),
  ];
  let lastErr = null;
  for (const c of candidates) {
    try {
      if (!fs.existsSync(c)) continue;
      return require(c);
    } catch (e) { lastErr = e; }
  }
  throw new Error(
    '找不到编译产物: ' + rel + ' (试过 ' + candidates.join(', ') + '); 最后一次错误: ' +
    (lastErr && lastErr.message),
  );
}

const { runFinanceModel } = load('finance/engine.js');
const { sanitizeAssumptions, sanitizeRevenueLines } = load('finance/serialize.js');
const { revenueLineViews, revenueLineSummary } = load('finance/view.js');
const { buildFinanceExportSheets } = load('finance/export.js');

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}
function near(a, b, tol, msg) {
  ok(typeof a === 'number' && Math.abs(a - b) <= tol, msg,
    `got=${a} want=${b} diff=${typeof a === 'number' ? a - b : 'n/a'}`);
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), msg, `got=${JSON.stringify(a)} want=${JSON.stringify(b)}`);
}

// ------------------------------------------------------------
// 测试数据: 单位「万元」
// ⚠ 夹具必须是**配平**的(资产负债两边对得上) —— 否则测出来的勾稽差额
//   是夹具自己的问题, 会把「驱动线打破了闭环」这个真 bug 淹没掉。
//   other_liabilities / cfo 就是配平用的科目。
// ------------------------------------------------------------
const values = {
  revenue: { 2023: 3400, 2024: 3900 },
  cogs: { 2023: 1800, 2024: 2000 },
  selling_expense: { 2023: 400, 2024: 450 },
  admin_expense: { 2023: 300, 2024: 320 },
  cash: { 2023: 500, 2024: 600 },
  accounts_receivable: { 2023: 600, 2024: 700 },
  accounts_payable: { 2023: 400, 2024: 450 },
  fixed_assets: { 2023: 1000, 2024: 1000 },
  share_capital: { 2023: 500, 2024: 500 },
  retained_earnings: { 2023: 200, 2024: 250 },
  other_liabilities: { 2023: 1000, 2024: 1100 },
  cfo: { 2023: 700, 2024: 800 },
};

const fcRows = (r) => r.rows.filter((x) => x.forecast);
const fcRevenue = (r, i) => {
  const row = fcRows(r)[i];
  return row ? row.income.revenue : null;
};

console.log('▶ 没填驱动线: 预测收入按历史增长率外推');
const plain = runFinanceModel({ values }, { forecast_years: 3 });
eq(plain.revenueSource, 'growth', '口径 = growth(没启用驱动线)');
ok(plain.revenueByLines === undefined, '没有 revenueByLines(引擎没吐驱动线收入)');
ok(
  !plain.diagnostics.some((d) => d.code === 'REVENUE_FROM_LINES'),
  '没有「按量价拆解」的诊断',
);

console.log('');
console.log('▶ 填一条驱动线: 预测年收入 = 量 × 价 × 期间系数');
const line = { name: '主店堂食', baseQty: 1200, basePrice: 35, periodFactor: 1 };
const withLines = runFinanceModel(
  { values, revenueLines: [line] },
  { forecast_years: 3 },
);
eq(withLines.revenueSource, 'lines', '口径 = lines(全部驱动线都填全了)');
near(fcRevenue(withLines, 0), 1200 * 35, 1e-6, '第 1 个预测年收入 = 1200 × 35 = 42000');
near(fcRevenue(withLines, 1), 42000, 1e-6, '第 2 个预测年也是 42000(没有增长率)');
near(fcRevenue(withLines, 2), 42000, 1e-6, '第 3 个预测年也是 42000');
ok(
  withLines.rows.filter((r) => !r.forecast).every((r) => r.income.revenue === 3400 || r.income.revenue === 3900),
  '历史年收入不受驱动线影响(仍是录入的真实数)',
);
ok(
  withLines.diagnostics.some((d) => d.code === 'REVENUE_FROM_LINES'),
  '有「按量价拆解计算」的诊断',
);
const lineYear = fcRows(withLines)[0].year;
near(withLines.revenueByLines?.[lineYear], 42000, 1e-6, '引擎吐出了逐年的驱动线收入');

console.log('');
console.log('▶ 量价增长率: 从基期逐年外推');
const grown = runFinanceModel(
  { values, revenueLines: [{ ...line, qtyGrowth: 0.1, priceGrowth: 0 }] },
  { forecast_years: 3 },
);
// 引擎的循环是 for (t = 0; t <= fi; t++) → 第一个预测年也外推一次
near(fcRevenue(grown, 0), 1200 * 1.1 * 35, 1e-6, '第 1 个预测年 = 1200 × 1.1 × 35');
near(fcRevenue(grown, 1), 1200 * 1.1 * 1.1 * 35, 1e-6, '第 2 个预测年 = 再乘一次 1.1');
near(fcRevenue(grown, 2), 1200 * Math.pow(1.1, 3) * 35, 1e-6, '第 3 个预测年 = 再乘一次 1.1');

console.log('');
console.log('▶ 期间系数: 把「量 × 价」换算成年度');
const perMonth = runFinanceModel(
  { values, revenueLines: [{ name: '员工服务', baseQty: 10, basePrice: 20000, periodFactor: 12 }] },
  { forecast_years: 2 },
);
near(fcRevenue(perMonth, 0), 10 * 20000 * 12, 1e-6, '人数 × 人均月产值 × 12 = 年收入');

console.log('');
console.log('▶ 基期量价不绑年份: 改了历史年也不能整条失效');
/** 整个夹具的年份往后挪一年(配平关系不变) */
function shiftYears(src, delta) {
  const out = {};
  for (const [key, row] of Object.entries(src)) {
    const r = {};
    for (const [y, v] of Object.entries(row)) r[String(Number(y) + delta)] = v;
    out[key] = r;
  }
  return out;
}
const shiftedValues = shiftYears(values, 1);
const shifted = runFinanceModel(
  { values: shiftedValues, revenueLines: [line] },
  { forecast_years: 2 },
);
eq(shifted.revenueSource, 'lines', '改了历史年后仍然按量价拆解');
near(fcRevenue(shifted, 0), 42000, 1e-6, '改了历史年后预测年收入不变');
ok(
  fcRows(shifted).every((r) => typeof r.income.revenue === 'number'),
  '每一年的收入都有数(不是 null)',
);

console.log('');
console.log('▶ 旧结构(按年记量价)仍然能用');
const legacy = runFinanceModel(
  { values, revenueLines: [{ name: '旧结构', qty: { 2024: 1200 }, price: { 2024: 35 } }] },
  { forecast_years: 2 },
);
near(fcRevenue(legacy, 0), 42000, 1e-6, 'qty/price 按年记录也能算出 42000');
const legacyShifted = runFinanceModel(
  { values: shiftedValues, revenueLines: [{ name: '旧结构', qty: { 2024: 1200 }, price: { 2024: 35 } }] },
  { forecast_years: 2 },
);
near(fcRevenue(legacyShifted, 0), 42000, 1e-6, '历史年变了以后, 旧结构取最新有值的年份, 仍然算得出');

console.log('');
console.log('▶ 驱动线没填全: 回落到默认增长率, 不能让表变成空白');
const emptyLine = runFinanceModel(
  { values, revenueLines: [{ name: '只写了名字' }] },
  { forecast_years: 3 },
);
eq(emptyLine.revenueSource, 'growth', '口径 = growth(没一条填全量价)');
ok(
  fcRows(emptyLine).every((r) => typeof r.income.revenue === 'number' && Number.isFinite(r.income.revenue)),
  '每一年的收入都还是有效数字(没有变成 null)',
);
ok(
  emptyLine.diagnostics.some((d) => d.code === 'REVENUE_LINES_INCOMPLETE'),
  '有「驱动线没填全」的警告诊断',
);
near(fcRevenue(emptyLine, 0), fcRevenue(plain, 0), 1e-6, '回落后的收入与「完全没填驱动线」时一致');

console.log('');
console.log('▶ 填了一部分: 口径 = mixed(如实说, 不假装全用上了)');
const partial = runFinanceModel(
  {
    values,
    revenueLines: [
      { name: '填全的', baseQty: 1000, basePrice: 40, periodFactor: 1 },
      { name: '没填全的' },
    ],
  },
  { forecast_years: 2 },
);
eq(partial.revenueSource, 'mixed', '口径 = mixed(有跳过的线)');
near(fcRevenue(partial, 0), 1000 * 40, 1e-6, '只有填全的那条参与了计算');
const mixedDiag = partial.diagnostics.find((d) => d.code === 'REVENUE_FROM_LINES');
ok(mixedDiag != null, '有「部分按量价拆解」的诊断');
ok(
  mixedDiag && mixedDiag.detail.includes('1'),
  '诊断里说明了有几条被跳过',
  mixedDiag && mixedDiag.detail,
);

console.log('');
console.log('▶ 驱动线不能打破三表闭环');
const balanceBad = Object.entries(withLines.checks.balance).filter(([, v]) => Math.abs(v) > 0.01);
ok(balanceBad.length === 0, '资产 − 负债 − 所有者权益 全部为 0', JSON.stringify(balanceBad));
eq(
  withLines.checks.balance,
  plain.checks.balance,
  '有驱动线时的勾稽差额, 与没驱动线时**逐格相同**(驱动线没动闭环)',
);

console.log('');
console.log('▶ 清洗: 用户输入进入系统的唯一入口');
const cleaned = sanitizeRevenueLines([
  { name: 'x'.repeat(80), baseQty: -5, basePrice: 20, periodFactor: 0, qtyGrowth: 99, priceGrowth: 0.1 },
  { name: '  ', baseQty: 10, basePrice: 2 },
  'not-an-object',
  null,
]);
ok(cleaned.length === 2, '非对象 / null 的行被丢掉', cleaned.length);
eq(cleaned[0].name.length, 40, '超长名称被截断到 40 字');
ok(cleaned[0].baseQty === undefined, '负的基期量被丢掉');
near(cleaned[0].basePrice, 20, 1e-9, '合法的基期价保留');
near(cleaned[0].periodFactor, 1, 1e-9, '期间系数 0 被改成 1(0 会让整条线收入变 0)');
ok(cleaned[0].qtyGrowth === undefined, '越界的增长率(99)被丢掉');
near(cleaned[0].priceGrowth, 0.1, 1e-9, '合法增长率保留');
eq(cleaned[1].name, '驱动线 2', '空名称补成序号名(不丢用户正在填的行)');

const many = sanitizeRevenueLines(
  Array.from({ length: 80 }, (_, i) => ({ name: 'L' + i, baseQty: 1, basePrice: 1 })),
);
ok(many.length === 50, '最多留 50 条', many.length);
ok(sanitizeRevenueLines('not-array').length === 0, '不是数组 → 空');
ok(sanitizeRevenueLines(null).length === 0, 'null → 空');

const asm = sanitizeAssumptions({
  forecast_years: 3,
  revenue_lines: [{ name: '主店', baseQty: 100, basePrice: 10, periodFactor: 1 }],
  evil_key: 'x',
});
ok(Array.isArray(asm.revenue_lines) && asm.revenue_lines.length === 1, 'sanitizeAssumptions 放行 revenue_lines');
eq(asm.evil_key, undefined, '未知的键被丢掉');
ok(
  sanitizeAssumptions({ revenue_lines: [] }).revenue_lines === undefined,
  '空数组 → 不留 revenue_lines 键(清空驱动线能生效)',
);

console.log('');
console.log('▶ 同源: 屏幕与导出用同一个算式');
const views = revenueLineViews([{ name: '主店', baseQty: 1200, basePrice: 35, periodFactor: 1, qtyGrowth: 0.1 }]);
near(views[0].baseAmount, 42000, 1e-9, '基期年收入 = 量 × 价 × 期间系数');
near(views[0].firstForecastAmount, 42000 * 1.1, 1e-9, '第 1 个预测年收入 = 基期 × (1 + 量增长)');
const partialViews = revenueLineViews([
  { name: '缺价', baseQty: 100 },
  { name: '缺量', basePrice: 10 },
]);
ok(partialViews[0].baseAmount === null, '缺价的线算不出基期收入(null)');
ok(partialViews[1].baseAmount === null, '缺量的线算不出基期收入(null)');
const summary = revenueLineSummary([
  ...views,
  ...partialViews,
]);
eq(summary.count, 3, '汇总: 共 3 条');
eq(summary.complete, 1, '汇总: 填全 1 条');
near(summary.baseTotal, 42000, 1e-9, '汇总: 基期合计');

console.log('');
console.log('▶ 导出: 第 7 张表「收入驱动线」');
const model = {
  name: '测试商贸公司',
  unit: '万元',
  years: ['2023', '2024'],
  values,
  assumptions: { forecast_years: 2, revenue_lines: [{ name: '主店堂食', baseQty: 1200, basePrice: 35, periodFactor: 1 }] },
};
const exportResult = runFinanceModel(
  { values, revenueLines: model.assumptions.revenue_lines },
  model.assumptions,
);
const sheets = buildFinanceExportSheets({ model, result: exportResult });
const byName = {};
for (const s of sheets) byName[s.name] = s;
ok(sheets.length === 11, '一共 11 张工作表', sheets.length);
ok(
  sheets.map((s) => s.name).join(',') ===
    '经营看板,利润表,资产负债表,现金流量表,经营指标,预测假设,收入驱动线,合规敞口,风险诊断,录入数据,行业适配',
  '工作表名与顺序固定',
  sheets.map((s) => s.name).join(','),
);
ok(!!byName['收入驱动线'], '有「收入驱动线」这张表');

const rl = byName['收入驱动线'];
if (rl) {
  const allCells = rl.rows.flatMap((r) => r.cells || []);
  const textOf = (c) => (c && typeof c.value === 'string' ? c.value : '');
  ok(allCells.some((c) => textOf(c) === '主店堂食'), '表里有驱动线名称');
  ok(allCells.some((c) => textOf(c) === '基期量'), '有「基期量」列');
  ok(allCells.some((c) => textOf(c) === '期间系数'), '有「期间系数」列');
  ok(allCells.some((c) => textOf(c) === '基期年收入'), '有「基期年收入」列');
  const amountCells = allCells.filter((c) => typeof c.value === 'number' && c.value === 42000);
  ok(amountCells.length >= 1, '基期年收入 42000 是**数字**单元格', JSON.stringify(amountCells.length));

  // 勾稽: 驱动线合计收入 必须等于 引擎预测营业收入
  const fc = fcRows(exportResult);
  const rowOf = (label) => rl.rows.find((r) => textOf(r.cells[0]) === label);
  const byLinesRow = rowOf('驱动线合计收入');
  const engineRow = rowOf('引擎预测营业收入');
  const diffRow = rowOf('勾稽: 差额(应为 0)');
  ok(!!byLinesRow && !!engineRow && !!diffRow, '逐年对照的三行都在');
  if (byLinesRow && engineRow && diffRow) {
    near(byLinesRow.cells[1].value, 42000, 1e-6, '驱动线合计收入 = 42000');
    near(engineRow.cells[1].value, 42000, 1e-6, '引擎预测营业收入 = 42000(与驱动线一致)');
    near(diffRow.cells[1].value, 0, 1e-6, '勾稽差额 = 0');
  }
}

console.log('');
console.log('▶ 没有驱动线时, 这张表也要在(说明为什么是空的)');
const emptyModel = { ...model, assumptions: { forecast_years: 2 } };
const emptyResult = runFinanceModel({ values }, emptyModel.assumptions);
const emptySheets = buildFinanceExportSheets({ model: emptyModel, result: emptyResult });
const emptyRl = emptySheets.find((s) => s.name === '收入驱动线');
ok(!!emptyRl, '没填驱动线也有「收入驱动线」这张表');
ok(
  emptyRl && emptyRl.rows.flatMap((r) => r.cells || []).some((c) => typeof c.value === 'string' && c.value.includes('没有填收入驱动线')),
  '表里说明了原因',
);

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
console.log('════════════════════════════════');
if (fail) {
  console.log('失败项:');
  for (const f of failures) console.log('  - ' + f);
}
process.exit(fail ? 1 : 0);
