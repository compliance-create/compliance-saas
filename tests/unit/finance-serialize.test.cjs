// ============================================================
// 财务模型 · 输入清洗 / 摘要 单测 (脱离数据库)
// ============================================================
// 为什么单独测: 清洗层是**用户输入进入系统的唯一入口**。
// NaN 进了引擎会污染整条预测链还不报错, 所以这一层必须挡住。
//
// 用法: node finance-serialize.test.cjs
// ============================================================
const path = require('path');

const OUT = __dirname;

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

const {
  parseJson,
  sanitizeValues,
  sanitizeYears,
  sanitizeAssumptions,
  summarize,
} = load('finance/serialize.js');
const { runFinanceModel } = load('finance/engine.js');

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), msg, `got=${JSON.stringify(a)} want=${JSON.stringify(b)}`);
}

console.log('▶ sanitizeValues');
eq(sanitizeValues({ revenue: { 2023: 1200, 2024: '1500' } }), { revenue: { 2023: 1200, 2024: 1500 } },
  '数字字符串转成数字');
eq(sanitizeValues({ revenue: { 2023: NaN, 2024: Infinity } }), {},
  'NaN / Infinity 被丢掉(整行因空被移除)');
eq(sanitizeValues({ revenue: { 2023: null } }), {}, 'null 值被丢掉');
eq(sanitizeValues({ revenue: { 2023: undefined } }), {}, 'undefined 值被丢掉');
eq(sanitizeValues({ revenue: 'not-an-object' }), {}, '非对象行被丢掉');
eq(sanitizeValues([1, 2, 3]), {}, '数组输入被拒绝');
eq(sanitizeValues(null), {}, 'null 输入返回空');
eq(sanitizeValues('x'), {}, '字符串输入返回空');
eq(sanitizeValues({ '': { 2023: 1 } }), {}, '空科目名被丢掉');
eq(sanitizeValues({ revenue: { 2023: -500 } }), { revenue: { 2023: -500 } }, '负数金额保留(财务费用可能是负)');
eq(sanitizeValues({ revenue: { 2023: 0 } }), { revenue: { 2023: 0 } }, '0 保留(不是空值)');

console.log('\n▶ sanitizeYears');
eq(sanitizeYears(['2022', '2023', '2023']), ['2022', '2023'], '去重并排序');
eq(sanitizeYears(['2023E', '2024']), ['2023E', '2024'], '允许 E 后缀');
eq(sanitizeYears(['abc', '20', '20233']), [], '非法年份被丢掉');
eq(sanitizeYears('2023'), [], '非数组返回空');
eq(sanitizeYears([2023, 2024]), ['2023', '2024'], '数字年份转字符串');

console.log('\n▶ sanitizeAssumptions');
eq(sanitizeAssumptions({ forecast_years: 3, window: 5 }), { forecast_years: 3, window: 5 }, '正常数值保留');
eq(sanitizeAssumptions({ revenue_growth: 'auto' }), { revenue_growth: 'auto' }, "'auto' 只对白名单键放行");
eq(sanitizeAssumptions({ forecast_years: 'auto' }), {}, "'auto' 不适用于 forecast_years");
eq(sanitizeAssumptions({ unknown_key: 1 }), {}, '未知键被丢掉');
eq(sanitizeAssumptions({ forecast_years: NaN }), {}, 'NaN 被丢掉');
eq(sanitizeAssumptions({ forecast_years: Infinity }), {}, 'Infinity 被丢掉');
eq(sanitizeAssumptions({ forecast_years: '3' }), { forecast_years: 3 }, '数字字符串转成数字');
eq(sanitizeAssumptions({ gross_margin: 0.3, tax_rate: 'auto' }), { gross_margin: 0.3, tax_rate: 'auto' }, '混合输入');
eq(sanitizeAssumptions(null), {}, 'null 输入返回空');
eq(sanitizeAssumptions([]), {}, '数组输入返回空');

console.log('\n▶ parseJson');
eq(parseJson('{"a":1}', {}), { a: 1 }, '正常解析');
eq(parseJson('坏 JSON', { d: 1 }), { d: 1 }, '坏 JSON 返回默认值');
eq(parseJson(null, { d: 1 }), { d: 1 }, 'null 返回默认值');
eq(parseJson('null', { d: 1 }), { d: 1 }, 'JSON null 返回默认值');

console.log('\n▶ summarize');
const res = runFinanceModel(
  { values: { revenue: { 2022: 1000, 2023: 1200 }, cogs: { 2022: 600, 2023: 700 } } },
  { forecast_years: 1, window: 2 },
);
const s = summarize(res);
ok(s.latestYear === '2023', '最后历史年取到 2023', s.latestYear);
ok(s.latestForecastYear === '2024E', '最后预测年取到 2024E', s.latestForecastYear);
ok(typeof s.revenue === 'number' && s.revenue > 0, '收入取到数字', s.revenue);
ok(typeof s.grossMargin === 'number', '毛利率取到数字', s.grossMargin);
ok(s.history.revenue === 1200, '历史年指标单独给出', s.history.revenue);
ok(s.errorCount + s.warnCount + s.infoCount === res.diagnostics.length, '诊断计数与诊断总数一致');
ok(s.balanceOk === true, '简表模式没有资产负债校验 → 视为平衡');

console.log('\n▶ 空结果');
const empty = summarize({ rows: [], diagnostics: [], checks: { balance: {}, cashTie: {} } });
ok(empty.latestYear === null, '空结果的年份为 null');
ok(empty.revenue === null, '空结果的收入为 null');
ok(empty.history.revenue === null, '空结果的历史指标为 null');
ok(empty.balanceOk === true, '空结果视为平衡');

console.log('\n════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
