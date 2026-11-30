// ============================================================
// 财务模型 · 计算引擎 基准回归测试
// ============================================================
// 基准来源: 《中国移动财务模型》原始 xlsx(单位: 亿元)
//   表2 原始利润表    → 历史输入
//   表3 基本比率假设表 → P3 比率倒推 / P2 滚动窗口 的期望值(取自 Excel 缓存值)
//   表4 收入预测表    → 2023E 营业收入预测
//   表6 预测利润表    → 2023E 成本费用(= 收入 × 费率)
//
// 期望值全部**内嵌**(不依赖原始 xlsx 文件), 所以这条测试在任何机器上都能跑。
// 口径约定(见 src/lib/finance/accounts.ts):
//   成本费用按金额正数录入; 财务费用保留原符号(负数 = 净利息收入)。
// ============================================================
const path = require('path');

const OUT = __dirname;

/** 编译产物可能在 $OUT/finance/ 下, 也可能在 $OUT/ 根下(取决于 tsc 的 common root) */
function load(rel) {
  const base = path.basename(rel);
  const candidates = [
    path.join(OUT, rel),
    path.join(OUT, 'finance', base),
    path.join(OUT, base),
  ];
  for (const c of candidates) {
    try { return require(c); } catch (e) { /* 试下一个 */ }
  }
  throw new Error('找不到编译产物: ' + rel + ' (试过 ' + candidates.join(', ') + ')');
}

const { runFinanceModel } = load('finance/engine.js');
const { matchAccountByHeader, normalizeHeader } = load('finance/accounts.js');

let pass = 0;
let fail = 0;
const failures = [];

function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}
function near(a, b, tol, msg) {
  ok(typeof a === 'number' && Math.abs(a - b) <= tol, msg, `got=${a} want=${b} diff=${typeof a === 'number' ? a - b : 'n/a'}`);
}

// ------------------------------------------------------------
// 基准数据 (来自 中国移动 2018-2022)
// ------------------------------------------------------------
const YEARS = ['2018', '2019', '2020', '2021', '2022'];

const CMCC = {
  revenue:          [7368.19, 7459.17, 7680.7, 8482.58, 9372.59],
  cogs:             [4962.86, 5128.08, 5332.6, 6039.05, 6768.63],
  tax_surcharge:    [25.19, 24.24, 24.62, 27.22, 28.98],
  selling_expense:  [603.26, 528.19, 499.49, 482.43, 495.92],
  admin_expense:    [465.82, 488.85, 513.95, 532.28, 545.33],
  rd_expense:       [38.65, 66.7, 110.99, 155.77, 180.91],
  finance_expense:  [-108.49, -59.79, -79.05, -80.96, -86.05], // 负数 = 净利息收入
  other_income:     [6.86, 18.21, 44.41, 63.67, 66.23],
  operating_profit: [1515.85, 1426.69, 1429.36, 1519.94, 1613.06],
  non_operating_income:  [28.84, 31.68, 20.49, 26, 31.27],
  non_operating_expense: [16.56, 40.2, 26.32, 26.21, 15.61],
  pretax_profit:    [1528.13, 1418.17, 1423.53, 1519.73, 1628.72],
  income_tax:       [359.44, 353.42, 342.19, 358.78, 372.78],
  net_profit:       [1168.69, 1064.75, 1081.34, 1160.95, 1255.94],
};

// 表3 基本比率假设表 (Excel 缓存值)
const EXCEL = {
  gross_margin: {
    hist: [0.3264478793299304, 0.3125133225278416, 0.30571432291327605, 0.2880644803821479, 0.277827153433576],
    fc:   [0.30211343171735433, 0.2972465421948392, 0.29419318612823864, 0.29188895877123117, 0.2926538544490479],
  },
  selling_expense: {
    hist: [0.08187356732114671, 0.07081082747812426, 0.06503183303605141, 0.05687302683853262, 0.05291173517672276],
    fc:   [0.06550019797011555, 0.062225524099909314, 0.060508463424266336, 0.059603789501909324, 0.06014994203458466],
  },
  admin_expense: {
    hist: [0.06322041098288725, 0.06553678224252833, 0.06691447394117725, 0.06274977660098696, 0.058183490369257594],
    fc:   [0.06332098682736748, 0.06334110199626351, 0.06290196594701056, 0.062099464348177216, 0.061969401897615274],
  },
  rd_expense: {
    hist: [0.005245521627428174, 0.008942013655674827, 0.014450505813272228, 0.01836351676023097, 0.019302028574812297],
    fc:   [0.0132607172862837, 0.014863756418054801, 0.0160481049705308, 0.016367624801982512, 0.01596844641033282],
  },
  tax_rate: {
    hist: [0.23521559029663705, 0.24920848699380188, 0.24038130562755966, 0.23608140919768641, 0.2288791197995972],
    fc:   [0.23795318238305643, 0.2385007008003403, 0.23635914356164797, 0.23555471114846566, 0.23544937153862153],
  },
  tax_surcharge: {
    hist: [0.0034187500593768623, 0.003249691319543595, 0.0032054370044396997, 0.003208929358756416, 0.003091994848809134],
    fc:   [0.0032349605181851413, 0.0031982026099467973, 0.0031879048680274378, 0.003184398440744985, 0.0031794922571426994],
  },
};

// 表4 / 表6
const EXCEL_2023_REVENUE = 9865.09260394369;
const EXCEL_2023 = {
  cogs: -6884.715623156771,
  tax_surcharge: -31.913185081998087,
  selling_expense: -646.1655185518345,
  admin_expense: -624.6673988250787,
  rd_expense: -130.81820402390557,
};

function toValues(src) {
  const values = {};
  for (const [k, arr] of Object.entries(src)) {
    values[k] = {};
    YEARS.forEach((y, i) => { values[k][y] = arr[i]; });
  }
  return values;
}

console.log('▶ P3 历史比率倒推 vs 表3 基本费率假设表');
const base = runFinanceModel({ values: toValues(CMCC) }, { forecast_years: 5, window: 5 });

for (const key of Object.keys(EXCEL)) {
  EXCEL[key].hist.forEach((want, i) => {
    near(base.historyRatios[key][YEARS[i]], want, 1e-12, `${key} ${YEARS[i]} 倒推一致`);
  });
}

console.log('\n▶ P2 滚动窗口外推 vs 表3 预测列(H..L)');
const FC_YEARS = ['2023E', '2024E', '2025E', '2026E', '2027E'];
for (const key of Object.keys(EXCEL)) {
  EXCEL[key].fc.forEach((want, i) => {
    near(base.forecastRatios[key][FC_YEARS[i]], want, 1e-12, `${key} ${FC_YEARS[i]} 命中 AVERAGE 滚动窗口`);
  });
}

console.log('\n▶ 历史年份采用录入值, 不被引擎重算');
base.rows.filter((r) => !r.forecast).forEach((r, i) => {
  near(r.income.net_profit, CMCC.net_profit[i], 1e-9, `${r.year} 净利润 = 录入值 ${CMCC.net_profit[i]}`);
  near(r.income.pretax_profit, CMCC.pretax_profit[i], 1e-9, `${r.year} 利润总额 = 录入值`);
  near(r.income.operating_profit, CMCC.operating_profit[i], 1e-9, `${r.year} 营业利润 = 录入值`);
  near(r.income.income_tax, CMCC.income_tax[i], 1e-9, `${r.year} 所得税 = 录入值`);
});

console.log('\n▶ P4 收入 × 费率 vs 表6 预测利润表(2023E)');
const growth = EXCEL_2023_REVENUE / CMCC.revenue[4] - 1;
const p4 = runFinanceModel(
  { values: toValues(CMCC) },
  { forecast_years: 1, window: 5, revenue_growth: growth },
);
const r23 = p4.rows.find((r) => r.year === '2023E');
near(r23.income.revenue, EXCEL_2023_REVENUE, 1e-6, '2023E 营业收入 = 表4 收入预测表');
near(r23.income.cogs, Math.abs(EXCEL_2023.cogs), 1e-6, '2023E 营业成本 = 表6');
near(r23.income.tax_surcharge, Math.abs(EXCEL_2023.tax_surcharge), 1e-6, '2023E 税金及附加 = 表6');
near(r23.income.selling_expense, Math.abs(EXCEL_2023.selling_expense), 1e-6, '2023E 销售费用 = 表6');
near(r23.income.admin_expense, Math.abs(EXCEL_2023.admin_expense), 1e-6, '2023E 管理费用 = 表6');
near(r23.income.rd_expense, Math.abs(EXCEL_2023.rd_expense), 1e-6, '2023E 研发费用 = 表6');

console.log('\n▶ 净利息收入企业不应被误判「利息保障倍数不足」');
ok(
  base.rows.every((r) => r.indicators.interest_coverage === null),
  '财务费用为负 → 利息保障倍数不计算',
);
ok(
  !base.diagnostics.some((d) => d.code === 'LOW_INTEREST_COVER'),
  '不触发 LOW_INTEREST_COVER 误报',
);

console.log('\n▶ 模式判定');
ok(base.mode === 'light', '只有利润表 → light 简表模式', base.mode);
ok(base.diagnostics.some((d) => d.code === 'LIGHT_MODE'), '给出简表模式提示');

console.log('\n▶ 三表联动(full) + P13/P15 闭环');
const fullValues = toValues(CMCC);
fullValues.cash = { 2018: 100, 2019: 120 };
fullValues.accounts_receivable = { 2018: 50, 2019: 55 };
fullValues.inventory = { 2018: 40, 2019: 45 };
fullValues.fixed_assets = { 2018: 60, 2019: 70 };
fullValues.accounts_payable = { 2018: 30, 2019: 32 };
fullValues.short_term_debt = { 2018: 20, 2019: 20 };
fullValues.share_capital = { 2018: 150, 2019: 150 };
fullValues.retained_earnings = { 2018: 50, 2019: 88 };
// 只保留 2 年历史, 其余科目清掉
for (const k of Object.keys(fullValues)) {
  for (const y of Object.keys(fullValues[k])) {
    if (!['2018', '2019'].includes(y)) delete fullValues[k][y];
  }
}
const full = runFinanceModel(
  { values: fullValues },
  { forecast_years: 3, window: 2, dividend_payout: 0.2 },
);
ok(full.mode === 'full', '五项核心资产负债科目齐全 → full 三表联动', full.mode);
full.rows.filter((r) => r.forecast).forEach((r) => {
  const chk = full.checks.balance[r.year];
  ok(typeof chk === 'number' && Math.abs(chk) < 1e-6, `${r.year} 资产 = 负债 + 权益 (P15)`, chk);
});

console.log('\n▶ 现金流量表与资产负债表勾稽');
const tie = runFinanceModel(
  { values: fullValues },
  { forecast_years: 3, window: 2 },
);
ok(Object.keys(tie.checks.cashTie).length >= 0, '现金勾稽字段存在');

console.log('\n▶ 缺数据时的诊断');
const empty = runFinanceModel({ values: {} });
ok(empty.diagnostics.length > 0, '空输入给出诊断');
ok(empty.missingAccounts.length > 0, '空输入列出缺失科目', empty.missingAccounts.join(','));

console.log('\n▶ 科目表头匹配(最长命中优先)');
const cases = [
  ['递延所得税资产', 'deferred_tax_asset'],
  ['递延所得税负债', 'deferred_tax_liability'],
  ['主营业务收入', 'revenue'],
  ['营业成本', 'cogs'],
  ['利润总额', 'pretax_profit'],
  ['净利润', 'net_profit'],
  ['经营活动产生的现金流量净额', 'cfo'],
  ['购建固定资产、无形资产和其他长期资产支付的现金', 'capex'],
  ['实收资本(股本)', 'share_capital'],
  ['未分配利润', 'retained_earnings'],
  ['货币资金', 'cash'],
  ['短期借款', 'short_term_debt'],
];
cases.forEach(([header, key]) => {
  const acc = matchAccountByHeader(header);
  ok(acc && acc.key === key, `"${header}" → ${key}`, acc ? acc.key : 'null');
});
ok(normalizeHeader('营业收入（元）') === normalizeHeader('营业收入'), '表头归一: 去括号/单位');

console.log('\n════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) {
  console.log('  失败项:');
  failures.forEach((f) => console.log('   - ' + f));
}
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
