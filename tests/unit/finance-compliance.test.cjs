// ============================================================
// 财务模型 · 合规敞口 → 金额 → 现金流缺口 闭环 单测
// ============================================================
// 测的是「风险 → 金额 → 现金流缺口」这条链的每一环:
//   1. 引擎: 不填敞口 → 不给结论; 填了 → 跑不整改 / 整改后两个情景
//   2. 口径: 敞口走**税前费用**(享税盾), 且对每个预测年一致
//   3. 完整性: 敞口**不能打破三表闭环**(资产 − 负债 − 权益 仍是 0)
//   4. 回本: 一次性整改投入多久被敞口抵回来
//   5. 缺口: 现金转负的年份、缺口金额、以及对应的风险诊断
//   6. 清洗: assumptionsJson 只放行白名单字段(用户输入进入系统的唯一入口)
//   7. 单位: 审核报告的「分」→ 模型单位, 只有一处换算
//
// 用法: node finance-compliance.test.cjs [编译输出目录]
// ============================================================
const path = require('path');

const OUT = process.argv[2] || __dirname;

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
  throw new Error(
    '找不到编译产物: ' + rel + ' (试过 ' + candidates.join(', ') + '); 最后一次错误: ' +
    (lastErr && lastErr.message),
  );
}

const { runFinanceModel } = load('finance/engine.js');
const { sanitizeAssumptions, sanitizeCompliance } = load('finance/serialize.js');
const { centsToModelUnit } = load('finance/units.js');
const { COMPLIANCE_TABLE_ROWS, complianceRows } = load('finance/view.js');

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
// 测试数据: 单位「万元」, 没有有息负债(保证敞口的现金影响可精确验算)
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

const base = runFinanceModel({ values }, { forecast_years: 3 });

console.log('▶ 基准: 没填敞口就不给结论');
ok(base.compliance === undefined, '没有合规推演结果', JSON.stringify(base.compliance));
ok(
  !base.diagnostics.some((d) => String(d.code).startsWith('COMPLIANCE_')),
  '没有合规相关诊断',
);
ok(
  base.rows.every((r) => r.compliance === undefined),
  '每一行都没有合规对照块',
);

console.log('');
console.log('▶ 填了敞口: 两个情景都跑出来');
const EXPOSURE = 300;
const unm = runFinanceModel(
  { values },
  { forecast_years: 3, compliance: { annual_exposure: EXPOSURE, label: '劳动用工合规 · 2026-03' } },
);
ok(!!unm.compliance, '有合规推演结果');
eq(unm.compliance.annualExposure, EXPOSURE, '年化敞口原样保留');
eq(unm.compliance.label, '劳动用工合规 · 2026-03', '来源标签保留');
ok(
  unm.diagnostics.some((d) => d.code === 'COMPLIANCE_APPLIED'),
  '有「已计入敞口」的诊断',
);
const unmRows = complianceRows(unm.rows);
eq(unmRows.length, 3, '三个预测年都有合规对照');
ok(
  unm.rows.filter((r) => !r.forecast).every((r) => r.compliance === undefined),
  '历史年不带合规对照(历史是真实数据, 不能篡改)',
);

console.log('');
console.log('▶ 口径: 敞口走税前费用, 现金影响 = 敞口 × (1 − 税率)');
// 没有所得税历史 → 兜底 25%, 且兜底对每个预测年一致(2026-11-15 修)
// 所以第一年的现金影响 = 300 × 0.75 = 225
const y1 = unm.compliance.unmitigated.deltaByYear[unm.forecastYears[0]];
near(y1, -EXPOSURE * 0.75, 1e-6, '第一年现金影响 = 225(享税盾)');
const y2 = unm.compliance.unmitigated.deltaByYear[unm.forecastYears[1]];
near(y2, -EXPOSURE * 0.75 * 2, 1e-6, '第二年累计侵蚀 = 450(跨年累积)');
const y3 = unm.compliance.unmitigated.deltaByYear[unm.forecastYears[2]];
near(y3, -EXPOSURE * 0.75 * 3, 1e-6, '第三年累计侵蚀 = 675');
ok(
  unm.compliance.unmitigated.cashByYear[unm.forecastYears[0]] <
    base.rows.find((r) => r.year === unm.forecastYears[0]).indicators.cash_balance,
  '不整改情景的现金低于基准',
);

console.log('');
console.log('▶ 完整性: 敞口不能打破三表闭环');
const baseBalance = base.checks.balance;
for (const y of unm.forecastYears) {
  near(
    unm.compliance.unmitigated.balanceCheck[y],
    baseBalance[y],
    1e-9,
    `${y} 情景下的资产负债差额与基准一致(${baseBalance[y]})`,
  );
}
ok(
  Object.values(baseBalance).every((v) => Math.abs(v) < 0.01),
  '基准模型本身是闭合的(否则这条断言没有意义)',
  JSON.stringify(baseBalance),
);

console.log('');
console.log('▶ 整改投入: 只扣第一年');
const mit = runFinanceModel(
  { values },
  { forecast_years: 3, compliance: { annual_exposure: EXPOSURE, remediation: 500 } },
);
eq(mit.compliance.remediation, 500, '整改投入原样保留');
const mitRows = complianceRows(mit.rows);
eq(mitRows[0].compliance.remediationCost, 500, '第一年扣一次性整改投入');
eq(mitRows[1].compliance.remediationCost, 0, '第二年不再扣整改投入');
eq(mitRows[0].compliance.exposureCost, EXPOSURE, '敞口金额逐年相同');
ok(
  mit.compliance.mitigated.cashByYear[mit.forecastYears[1]] >
    mit.compliance.unmitigated.cashByYear[mit.forecastYears[1]],
  '整改后第二年现金高于不整改',
);

console.log('');
console.log('▶ 回本: 整改投入多久被敞口抵回来');
// 整改 500 / 敞口 300 → 税前口径下第 2 个预测年追平
eq(mit.compliance.paybackYears, 2, '回本 = 第 2 个预测年');
ok(mit.compliance.cumulativeSaving > 0, '预测期末累计省下的现金为正');
const noRem = runFinanceModel(
  { values },
  { forecast_years: 3, compliance: { annual_exposure: EXPOSURE } },
);
eq(noRem.compliance.remediation, null, '没填整改投入时 remediation 为 null');
eq(noRem.compliance.paybackYears, null, '没填整改投入就不给回本年数');
const hugeRem = runFinanceModel(
  { values },
  { forecast_years: 3, compliance: { annual_exposure: EXPOSURE, remediation: 5000 } },
);
eq(hugeRem.compliance.paybackYears, null, '预测期内回不了本 → paybackYears 为 null');
ok(
  hugeRem.compliance.cumulativeSaving < 0,
  '回不了本时累计差额为负',
);
ok(
  hugeRem.diagnostics.some((d) => d.code === 'COMPLIANCE_PAYBACK_GAP'),
  '回不了本有专门诊断',
);

console.log('');
console.log('▶ 现金缺口: 敞口大到现金撑不住');
const broken = runFinanceModel(
  { values },
  { forecast_years: 3, compliance: { annual_exposure: 5000 } },
);
ok(
  broken.compliance.unmitigated.firstGapYear !== null,
  '出现首个现金缺口年份',
  JSON.stringify(broken.compliance.unmitigated.gapByYear),
);
const gapYear = broken.compliance.unmitigated.firstGapYear;
ok(
  broken.compliance.unmitigated.gapByYear[gapYear] > 0,
  '缺口金额为正',
);
ok(
  broken.compliance.unmitigated.maxGap >= broken.compliance.unmitigated.gapByYear[gapYear],
  '最大缺口不小于首个缺口',
);
ok(
  broken.diagnostics.some((d) => d.code === 'COMPLIANCE_CASH_GAP'),
  '有 COMPLIANCE_CASH_GAP 诊断',
);
const gapDiag = broken.diagnostics.find((d) => d.code === 'COMPLIANCE_CASH_GAP');
ok(gapDiag.level === 'error' || gapDiag.level === 'warn', '缺口诊断是 error/warn 级别', gapDiag.level);
ok(
  String(gapDiag.title).includes(gapYear),
  '诊断标题带出缺口年份',
  gapDiag.title,
);
const fixed = runFinanceModel(
  { values },
  { forecast_years: 3, compliance: { annual_exposure: 5000, remediation: 100 } },
);
ok(
  fixed.compliance.mitigated.firstGapYear === null,
  '整改后不再有现金缺口',
  JSON.stringify(fixed.compliance.mitigated.gapByYear),
);
ok(
  fixed.diagnostics.find((d) => d.code === 'COMPLIANCE_CASH_GAP').level === 'warn',
  '整改能化解时降级为 warn',
);

console.log('');
console.log('▶ 清洗层: assumptionsJson 只放行白名单');
const cleaned = sanitizeAssumptions({
  forecast_years: 3,
  compliance: {
    annual_exposure: 300,
    remediation: 500,
    label: '劳动用工合规 · 2026-03',
    source_report_id: 'rep_123',
    evil: 'x',
  },
});
eq(cleaned.compliance.annual_exposure, 300, '敞口保留');
eq(cleaned.compliance.remediation, 500, '整改投入保留');
eq(cleaned.compliance.source_report_id, 'rep_123', '来源报告 id 保留');
eq(Object.keys(cleaned.compliance).sort(), ['annual_exposure', 'label', 'remediation', 'source_report_id'],
  '多余字段被丢掉');
ok(sanitizeAssumptions({ compliance: { annual_exposure: 0 } }).compliance === undefined,
  '敞口为 0 → 整个对象丢弃');
ok(sanitizeAssumptions({ compliance: { annual_exposure: -5 } }).compliance === undefined,
  '敞口为负 → 整个对象丢弃');
ok(sanitizeAssumptions({ compliance: { annual_exposure: NaN } }).compliance === undefined,
  '敞口为 NaN → 整个对象丢弃');
ok(sanitizeAssumptions({ compliance: { annual_exposure: 'x' } }).compliance === undefined,
  '敞口不是数字 → 整个对象丢弃');
ok(sanitizeAssumptions({ compliance: 'not-an-object' }).compliance === undefined,
  'compliance 不是对象 → 丢弃');
ok(sanitizeAssumptions({ compliance: null }).compliance === undefined,
  'compliance 为 null → 丢弃');
eq(sanitizeCompliance({ annual_exposure: 300, remediation: 0 }).remediation, 0,
  '整改投入 0 是合法值(整改不花钱)');
ok(sanitizeCompliance({ annual_exposure: 300, remediation: -1 }).remediation === undefined,
  '负的整改投入被丢掉');
ok(sanitizeCompliance({ annual_exposure: 300, label: 'x'.repeat(200) }).label.length <= 80,
  '超长标签被截断');
const roundTrip = sanitizeAssumptions(sanitizeAssumptions({ compliance: { annual_exposure: 300, remediation: 500 } }));
eq(roundTrip.compliance.annual_exposure, 300, '清洗后还能再清洗(存取往返不丢)');
eq(roundTrip.compliance.remediation, 500, '整改投入往返不丢');

console.log('');
console.log('▶ 单位: 审核报告的「分」→ 模型单位');
near(centsToModelUnit(1000000, '元'), 10000, 1e-9, '10000 元 = 1000000 分');
near(centsToModelUnit(1000000, '万元'), 1, 1e-9, '10000 元 = 1 万元(模型单位)');
near(centsToModelUnit(100000000, '亿元'), 0.01, 1e-9, '1000000 元 = 0.01 亿元(模型单位)');
near(centsToModelUnit(0, '万元'), 0, 1e-9, '0 分 = 0');

console.log('');
console.log('▶ 取数口径: 屏幕与导出同源');
eq(COMPLIANCE_TABLE_ROWS.length, 6, '逐年对照 6 行');
const cmpRow = complianceRows(unm.rows)[0];
const pickedGap = COMPLIANCE_TABLE_ROWS.find((r) => r.label === '不整改 · 现金缺口').pick(cmpRow);
near(pickedGap, cmpRow.compliance.unmitigated.gap, 1e-12, '取数口径取到引擎的缺口值');
const pickedCash = COMPLIANCE_TABLE_ROWS.find((r) => r.label === '不整改 · 期末现金').pick(cmpRow);
near(pickedCash, cmpRow.compliance.unmitigated.cash, 1e-12, '取数口径取到引擎的不整改现金');
ok(
  COMPLIANCE_TABLE_ROWS.find((r) => r.label === '不整改 · 现金缺口').negative(cmpRow) === false,
  '没有缺口时不标红',
);
const gapRow = complianceRows(broken.rows).find(
  (r) => r.compliance.unmitigated.gap > 0,
);
ok(
  COMPLIANCE_TABLE_ROWS.find((r) => r.label === '不整改 · 现金缺口').negative(gapRow) === true,
  '有缺口时标红',
);

// ------------------------------------------------------------
console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) {
  console.log('  失败项:');
  for (const f of failures) console.log('   - ' + f);
}
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
