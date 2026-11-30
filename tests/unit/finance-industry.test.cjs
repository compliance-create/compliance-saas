// ============================================================
// 财务模型 · 六行业适配表 单测
// ============================================================
// 测的是这条链的每一环:
//   1. 数据层: 六个行业齐全, 金融业**不在**可选范围(方法论明确不适用)
//   2. 数据层: 行业引用的科目 key 都真实存在于科目字典(不能写个不存在的 key)
//   3. 清洗层: assumptionsJson 只放行白名单行业, 非法值静默丢弃
//   4. 引擎层: 选了行业 → 按该行业关键科目检查录入完整度(该报就报)
//   5. 引擎层: **行业不改变算法** —— 选与不选, 算出来的数必须一模一样
//   6. 视图层: 屏幕与导出同源; 通用口径下不给行业内容, 但四层清单照给
//   7. 导出层: 第 11 张表「行业适配」存在且内容正确
//   8. 防漂移: 「参与外推的科目名单」不能和引擎实际用到的科目脱节
//
// 用法: node finance-industry.test.cjs [编译输出目录] [项目根目录]
// ============================================================
const path = require('path');
const fs = require('fs');

const OUT = process.argv[2] || __dirname;
const ROOT = process.argv[3] || path.join(OUT, '..');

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

const industry = load('finance/industry.js');
const { runFinanceModel } = load('finance/engine.js');
const { sanitizeAssumptions } = load('finance/serialize.js');
const { industryAdaptationView, draftValues } = load('finance/view.js');
const { buildFinanceExportSheets } = load('finance/export.js');
const { ACCOUNT_MAP } = load('finance/accounts.js');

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

// ------------------------------------------------------------
// 夹具: 配平的三表数据(单位「万元」)
// 其他负债 other_liabilities 用来配平, 现金流量 cfo 用来兜住现金勾稽。
// ------------------------------------------------------------
const baseValues = {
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
  cfo: { 2023: 600, 2024: 700 },
};

function run(assumptions, values) {
  return runFinanceModel({ values: values || baseValues }, assumptions || {});
}
function codes(result) {
  return (result.diagnostics || []).map((d) => d.code);
}
function findDiag(result, code) {
  return (result.diagnostics || []).find((d) => d.code === code);
}

// ============================================================
console.log('▶ 行业数据层');
// ============================================================
eq(
  industry.FINANCE_INDUSTRY_SLUGS.slice(),
  ['telecom', 'retail', 'manufacturing', 'realestate', 'internet', 'utility'],
  '六个行业 slug 固定(方法论表 6-2 的六类可用行业)',
);
eq(industry.FINANCE_INDUSTRIES.length, 6, '行业条目正好 6 个');

ok(industry.getIndustry('retail') !== null, 'getIndustry 能取到零售');
ok(industry.getIndustry('generic') === null, 'generic 不是行业条目');
ok(
  industry.getIndustry('bank') === null && industry.getIndustry('finance') === null,
  '金融业不在可选范围(方法论明确「本模型不适用于金融业」)',
);
ok(
  industry.FINANCE_NOTES.some((n) => n.includes('金融业')),
  '金融业不适用这件事有如实告知',
);

let allKeyAccountsValid = true;
let allDriversValid = true;
let allCautionsValid = true;
let allTreesValid = true;
for (const ind of industry.FINANCE_INDUSTRIES) {
  if (!ind.revenueTree) allTreesValid = false;
  if (!ind.cautions.length) allCautionsValid = false;
  for (const ka of ind.keyAccounts) {
    if (!ACCOUNT_MAP.has(ka.key)) {
      allKeyAccountsValid = false;
      console.log('      ! 不存在的科目 key: ' + ind.slug + ' → ' + ka.key);
    }
  }
  const names = ind.drivers.map((d) => d.name);
  if (new Set(names).size !== names.length) allDriversValid = false;
  for (const d of ind.drivers) {
    if (!(d.periodFactor > 0) || !d.qtyHint || !d.priceHint) allDriversValid = false;
  }
}
ok(allTreesValid, '每个行业都有收入驱动树(方法论原文)');
ok(allCautionsValid, '每个行业都有「特别注意」');
ok(allKeyAccountsValid, '行业引用的科目 key 都存在于科目字典');
ok(allDriversValid, '驱动线建议: 名称不重复、系数>0、量价口径都写清楚了');

// 金融业不能出现在下拉选项里
ok(
  !industry.FINANCE_INDUSTRY_OPTIONS.some((o) => /银行|保险|金融/.test(o.label)),
  '下拉选项里没有金融业',
);

// ============================================================
console.log('▶ 清洗层');
// ============================================================
eq(sanitizeAssumptions({ industry: 'retail' }).industry, 'retail', '合法行业放行');
eq(sanitizeAssumptions({ industry: 'bank' }).industry, undefined, '非法行业被丢弃');
eq(sanitizeAssumptions({ industry: 123 }).industry, undefined, '非字符串行业被丢弃');
eq(sanitizeAssumptions({ industry: 'generic' }).industry, 'generic', 'generic 是合法选项');
eq(sanitizeAssumptions({ revenue_growth: 0.1 }).industry, undefined, '没传行业时不凭空造');

// ============================================================
console.log('▶ 引擎: 行业检查');
// ============================================================
const noIndustry = run({});
ok(
  !codes(noIndustry).some((c) => c.startsWith('INDUSTRY_')),
  '不选行业 → 一条行业诊断都不报',
  codes(noIndustry).join(','),
);

// 零售: 缺存货(参与外推) + 缺预付账款(只影响勾稽)
const retail = run({ industry: 'retail' });
const missFore = findDiag(retail, 'INDUSTRY_ACCOUNT_MISSING');
const missBal = findDiag(retail, 'INDUSTRY_ACCOUNT_MISSING_INFO');
ok(missFore !== undefined, '缺「存货」→ 报 INDUSTRY_ACCOUNT_MISSING');
ok(missFore && missFore.level === 'warn', '影响外推的缺失是 warn 级');
ok(
  missFore && missFore.detail.includes('存货'),
  '缺失项点名了存货',
  missFore && missFore.detail,
);
ok(missBal !== undefined, '缺「预付账款」→ 报 INFO 级缺失');
ok(missBal && missBal.level === 'info', '只影响勾稽的缺失是 info 级');
ok(
  missBal && !missBal.detail.includes('存货'),
  'info 级那条里不该重复提存货',
  missBal && missBal.detail,
);

const caution = findDiag(retail, 'INDUSTRY_CAUTION');
ok(caution !== undefined, '选了行业 → 有口径提醒');
ok(
  caution && caution.detail.includes('营业成本'),
  '零售的提醒点名了「存货周转率必须以营业成本为分母」',
  caution && caution.detail,
);

// 关键科目都录了 → 不报缺失
const retailFull = run({ industry: 'retail' }, {
  ...baseValues,
  inventory: { 2023: 500, 2024: 520 },
  prepaid: { 2023: 100, 2024: 110 },
});
ok(
  !codes(retailFull).includes('INDUSTRY_ACCOUNT_MISSING'),
  '关键科目录全了 → 不报缺失',
  codes(retailFull).join(','),
);

// 房地产: 合同负债只影响勾稽, 不该报成 warn
const re = run({ industry: 'realestate' });
ok(
  findDiag(re, 'INDUSTRY_ACCOUNT_MISSING_INFO') !== undefined,
  '房地产缺合同负债 → info 级缺失',
);
ok(
  findDiag(re, 'INDUSTRY_ACCOUNT_MISSING') === undefined ||
    !findDiag(re, 'INDUSTRY_ACCOUNT_MISSING').detail.includes('合同负债'),
  '合同负债不参与外推 → 不该报成影响预测',
);

// ============================================================
console.log('▶ 引擎: 行业不改变算法');
// ============================================================
const plain = run({});
const withInd = run({ industry: 'telecom' });
eq(
  withInd.rows.map((r) => [r.year, r.income.revenue, r.income.net_profit, r.balance.cash]),
  plain.rows.map((r) => [r.year, r.income.revenue, r.income.net_profit, r.balance.cash]),
  '选不选行业, 逐年三表算出来的数一模一样',
);
eq(
  withInd.checks.balance,
  plain.checks.balance,
  '资产负债勾稽结果一致',
);
eq(withInd.checks.cashTie, plain.checks.cashTie, '现金勾稽结果一致');
ok(
  withInd.assumptionsUsed.industry === '电信 / 通信',
  'assumptionsUsed 记下了行业名',
  withInd.assumptionsUsed.industry,
);
ok(
  plain.assumptionsUsed.industry === undefined,
  '没选行业时 assumptionsUsed 里不出现 industry',
);

// ============================================================
console.log('▶ 视图层(屏幕与导出同源)');
// ============================================================
const vRetail = industryAdaptationView('retail', baseValues);
eq(vRetail.name, '零售 / 快消', '视图给出行业名');
eq(vRetail.keyAccounts.length, 3, '零售有 3 个关键科目');
ok(
  vRetail.keyAccounts.find((k) => k.key === 'inventory').filled === false,
  '没录的存货 marked 为未录',
);
ok(
  vRetail.keyAccounts.find((k) => k.key === 'inventory').forecastInput === true,
  '存货被标为参与预测外推',
);
ok(
  vRetail.keyAccounts.find((k) => k.key === 'prepaid').forecastInput === false,
  '预付账款被标为不影响预测外推',
);
// ⚠ 夹具里已经有 accounts_payable(零售的关键科目之一), 所以零售只缺 2 个
ok(vRetail.missingCount === 2, '缺 2 个关键科目(应付账款夹具里有)', vRetail.missingCount);
ok(vRetail.missingForecastCount === 1, '其中 1 个影响预测(存货)', vRetail.missingForecastCount);

const vRetailFull = industryAdaptationView('retail', {
  ...baseValues,
  inventory: { 2023: 500, 2024: 520 },
  prepaid: { 2023: 100, 2024: 110 },
});
ok(
  vRetailFull.keyAccounts.find((k) => k.key === 'inventory').filled === true,
  '录了存货 → 标为已录',
);
ok(vRetailFull.missingCount === 0, '关键科目录全了 → 0 个缺失', vRetailFull.missingCount);

const vGeneric = industryAdaptationView('generic', baseValues);
eq(vGeneric.name, '通用(不指定行业)', '通用口径的名称');
eq(vGeneric.keyAccounts.length, 0, '通用口径不给关键科目');
eq(vGeneric.drivers.length, 0, '通用口径不给驱动线建议');
ok(vGeneric.layers.length === 5, '通用口径照样给四层输入清单(5 行, 含骨架)');
ok(vGeneric.portingNotes.length === 5, '通用口径照样给移植细节(5 条)');
ok(vGeneric.notes.length > 0, '通用口径给说明(含金融业不适用)');

const vBad = industryAdaptationView('不存在的行业', baseValues);
eq(vBad.slug, 'generic', '非法行业回落通用口径');
const vUndef = industryAdaptationView(undefined, baseValues);
eq(vUndef.slug, 'generic', '没传行业 → 通用口径');

// 草稿换算: 面板说「已录」与保存时算成没录, 就是两处口径漂移
const dv = draftValues({
  inventory: { '2023': '500', '2024': '' },
  revenue: { '2023': '3400' },
});
eq(dv.inventory, { '2023': 500 }, '草稿空串被丢弃, 其余转数字');
eq(dv.revenue, { '2023': 3400 }, '数字文本正常转换');
eq(dv.notExist, undefined, '没录的科目不在结果里');

// ============================================================
console.log('▶ 模板: 平台不编数');
// ============================================================
const tmpl = industry.buildTemplateLines(
  industry.getIndustry('retail').drivers,
  [],
);
eq(tmpl.length, 2, '零售给出 2 条驱动线建议');
ok(
  tmpl.every((t) => Object.keys(t).sort().join(',') === 'name,periodFactor'),
  '模板行只有名称与期间系数 —— 没有量价',
  JSON.stringify(tmpl),
);
const tmpl2 = industry.buildTemplateLines(
  industry.getIndustry('retail').drivers,
  ['门店数 × 坪效'],
);
eq(tmpl2.length, 1, '同名的不重复加');
eq(tmpl2[0].name, '订单数 × 客单价', '剩下的是没加过的那条');

// ============================================================
console.log('▶ 导出: 第 11 张表「行业适配」');
// ============================================================
const result = run({ industry: 'retail' });
const model = {
  name: '测试模型',
  unit: '万元',
  years: ['2023', '2024'],
  values: baseValues,
  assumptions: { industry: 'retail' },
};
const sheets = buildFinanceExportSheets({ model, result });
eq(sheets.length, 11, '一共 11 张工作表');
const indSheet = sheets.find((s) => s.name === '行业适配');
ok(indSheet !== undefined, '存在「行业适配」表');
const indText = JSON.stringify(indSheet);
ok(indText.includes('零售 / 快消'), '表里有行业名');
ok(indText.includes('门店数 × 坪效'), '表里有建议驱动线');
ok(indText.includes('存货'), '表里有关键科目');
ok(indText.includes('营业成本'), '表里有「特别注意」原文');
ok(indText.includes('未录'), '关键科目标出了录入状态');
ok(indText.includes('四层输入清单'), '表里有换行业要替换的四层输入');

// 通用口径下的导出
const genericSheets = buildFinanceExportSheets({
  model: { ...model, assumptions: {} },
  result: run({}),
});
const genericInd = genericSheets.find((s) => s.name === '行业适配');
ok(
  genericInd && JSON.stringify(genericInd).includes('未指定行业(通用口径)'),
  '没选行业时表里如实写「未指定行业(通用口径)」',
);

// 预测假设表里也要能看到行业名(而不是 slug)
const asumSheet = sheets.find((s) => s.name === '预测假设');
ok(
  asumSheet && JSON.stringify(asumSheet).includes('零售 / 快消'),
  '预测假设表里显示行业名',
);

// ============================================================
console.log('▶ 防漂移: 参与外推的科目名单');
// ============================================================
const engineSrc = fs.readFileSync(
  path.join(ROOT, 'src', 'lib', 'finance', 'engine.ts'),
  'utf8',
);
let drift = [];
for (const key of industry.INDUSTRY_FORECAST_INPUT_KEYS) {
  const used = engineSrc.includes(`'${key}'`);
  if (!used) drift.push(key);
}
eq(drift, [], '名单里的每个科目引擎真的用到了(改了引擎不同步改名单 → 这里会红)');

// 名单里的科目必须真实存在
let badKeys = [];
for (const key of industry.INDUSTRY_FORECAST_INPUT_KEYS) {
  if (!ACCOUNT_MAP.has(key)) badKeys.push(key);
}
eq(badKeys, [], '名单里的科目都存在于科目字典');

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
