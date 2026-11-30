// ============================================================
// 财务模型 · 共享取数口径(现金循环天数) 单测
// ============================================================
// 背景(2026-11-16 线上发现):
//   客户没录存货时, 经营看板的「现金循环天数」显示 **-17 天**。
//   看着像"回款极快、现金周期极短", 实际是**根本没这个数** ——
//   DIO(存货周转天数)因为没录存货是 null, 展示层以前拿 0 顶上:
//       DSO(64.4) + DIO(0) − DPO(81.1) = **-16.7 天**
//   引擎自己是对的(engine.ts: 三项都成立才算 cash_cycle), 错的是展示层的兜底。
//
// 这个文件守住三件事:
//   1. 缺任一项 → 返回 null(不再有假天数)
//   2. 反证: 旧算法在同一份数据上确实会算出那个负数(说明为什么必须改)
//   3. 屏幕与导出**同源**: 导出「经营指标」表的这一行 == 看板指标卡
//
// 用法: node finance-view.test.cjs [编译输出目录]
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
const { cashCycleOf, DASHBOARD_METRICS } = load('finance/view.js');
const { buildFinanceExportSheets } = load('finance/export.js');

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

/** 造一行只有指定指标的结果 */
function rowWith(ind) {
  return { year: '2024', forecast: true, income: {}, balance: {}, cashflow: {}, indicators: ind };
}

// ============================================================
console.log('▶ cashCycleOf: 三项齐全才算');
// ============================================================
const full = rowWith({ dso: 30, dio: 20, dpo: 40 });
eq(cashCycleOf(full), 10, 'DSO 30 + DIO 20 − DPO 40 = 10 天');

eq(cashCycleOf(rowWith({ dso: 30, dio: null, dpo: 40 })), null, '缺 DIO(没录存货) → null');
eq(cashCycleOf(rowWith({ dso: null, dio: 20, dpo: 40 })), null, '缺 DSO → null');
eq(cashCycleOf(rowWith({ dso: 30, dio: 20, dpo: null })), null, '缺 DPO → null');
eq(cashCycleOf(rowWith({ dso: null, dio: null, dpo: null })), null, '三项全缺 → null');
eq(cashCycleOf(rowWith({})), null, '一个指标都没有 → null');
eq(cashCycleOf(null), null, '没有这一行 → null');

// 引擎给了 cash_cycle 就直接用(引擎的口径已经要求三项齐全)
eq(cashCycleOf(rowWith({ cash_cycle: 12.5 })), 12.5, '引擎给了 cash_cycle 就用它');

// ============================================================
// ★ 真实场景: 真跑引擎, 看「没录存货」时到底会不会出假天数
// ============================================================
console.log('\n▶ 真实场景: 引擎跑一个没录存货的模型');
const noInventory = {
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
};
const r = runFinanceModel({ values: noInventory }, {});
const row2024 = (r.rows || []).find((x) => x.year === '2024');
ok(!!row2024, '引擎跑出了 2024 年这一行');
ok(row2024.indicators.dso != null, 'DSO 有值(有应收有收入)', row2024.indicators.dso);
ok(row2024.indicators.dpo != null, 'DPO 有值(有应付有成本)', row2024.indicators.dpo);
eq(row2024.indicators.dio, null, 'DIO 是 null(没录存货)');
eq(row2024.indicators.cash_cycle, null, '引擎自己不给 cash_cycle(口径是对的)');

// 反证: 旧算法(缺的按 0 顶)在同一份数据上会算出那个负数
const oldWay =
  (row2024.indicators.dso ?? 0) +
  (row2024.indicators.dio ?? 0) -
  (row2024.indicators.dpo ?? 0);
ok(
  oldWay < 0 && oldWay > -30,
  '反证: 旧算法会算出约 -17 天的假值(实际 ' + oldWay.toFixed(1) + ')',
  oldWay,
);
eq(cashCycleOf(row2024), null, '★ 新口径: 同一行返回 null —— 不显示假天数');

// ============================================================
console.log('\n▶ 看板指标卡: 不显示假数, 并说清为什么');
// ============================================================
const card = DASHBOARD_METRICS.find((m) => m.label === '现金循环天数');
ok(!!card, '看板有「现金循环天数」这张卡');
eq(card.pick(row2024), null, '卡片取到的值是 null(不是 -17)');
ok(
  card.sub(row2024).includes('不显示'),
  '副标题说明了算不出时不显示',
  card.sub(row2024),
);
const fullCardSub = card.sub(full);
ok(
  fullCardSub.includes('DSO'),
  '数据齐全时副标题给出算式',
  fullCardSub,
);

// ============================================================
console.log('\n▶ 屏幕与导出同源');
// ============================================================
const model = {
  name: '测试模型',
  unit: '万元',
  years: ['2023', '2024'],
  values: noInventory,
  assumptions: {},
};
const sheets = buildFinanceExportSheets({ model, result: r });
const indSheet = sheets.find((s) => s.name === '经营指标');
ok(!!indSheet, '有「经营指标」表');
// 找到「现金循环天数」那一行, 看它的单元格是不是空的
let ccRow = null;
for (const row of indSheet.rows) {
  const first = row.cells && row.cells[0];
  if (first && first.value === '现金循环天数') { ccRow = row; break; }
}
ok(!!ccRow, '表里有「现金循环天数」这一行');
if (ccRow) {
  const firstVal = ccRow.cells[1] && ccRow.cells[1].value;
  ok(
    firstVal == null,
    '★ 导出里这一行是空的(不是 -17)',
    'value=' + JSON.stringify(firstVal),
  );
  // DSO / DIO / DPO 三行仍然要有真实值(它们各自成立)
  const dioRow = indSheet.rows.find(
    (row) => row.cells && row.cells[0] && row.cells[0].value === '存货周转天数 DIO',
  );
  ok(
    dioRow && dioRow.cells[1] && dioRow.cells[1].value == null,
    'DIO 那行也是空的(没录存货就没有存货周转天数)',
    dioRow ? JSON.stringify(dioRow.cells[1].value) : 'no row',
  );
}

// 导出表里必须写清楚「缺项留空」的规则 —— 否则看表的人会以为那行是漏填了
const allText = indSheet.rows
  .map((row) =>
    (row.cells || [])
      .map((c) => (c && c.value != null ? String(c.value) : ''))
      .join(' '),
  )
  .join('\n');
ok(
  /现金循环天数/.test(allText) && /留空/.test(allText),
  '★ 导出里有一句说明: 缺哪一项那一行就留空',
  allText.slice(-400),
);
ok(
  /周转率分母口径/.test(allText) && /营业成本/.test(allText),
  '导出里写明了周转率分母口径(DIO 用营业成本)',
  allText.slice(-400),
);

// 有存货时: 三行都有数, 现金循环天数也要有
const withInventory = {
  ...noInventory,
  inventory: { 2023: 500, 2024: 520 },
  other_liabilities: { 2023: 1500, 2024: 1620 },
};
const r2 = runFinanceModel({ values: withInventory }, {});
const row2024b = (r2.rows || []).find((x) => x.year === '2024');
ok(row2024b.indicators.dio != null, '有存货时 DIO 有值', row2024b.indicators.dio);
ok(row2024b.indicators.cash_cycle != null, '有存货时引擎给出 cash_cycle');
eq(cashCycleOf(row2024b), row2024b.indicators.cash_cycle, '展示层与引擎给的是同一个数');

// ============================================================
console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
console.log('════════════════════════════════');
if (failures.length) {
  console.log('失败项:');
  for (const f of failures) console.log('  - ' + f);
}
process.exit(fail > 0 ? 1 : 0);
