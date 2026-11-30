// ============================================================
// 演示模型夹具守卫 (2026-11-18)
// ============================================================
// 背景(这组断言都是被一次真实事故逼出来的):
//   11-18 部署后跑线上验收, 现金循环/行业/收入驱动线三组同时 FAIL 在
//   「拿不到演示模型」上, 而合规组 28/28 全过 —— 因为只有它自己会建模型。
//   根因: 演示模型**不是 seed 产物**, 是验收脚本临时建的, 清理脚本一删就没了。
//   于是「演示账号随时能上手演示」和「验收跑批能拿到模型」都不可靠。
//
// 这个测试守的是**根因**:
//   1. 夹具只有一个数据源(src/lib/finance/demo-fixture.json),
//      seed 和线上验收脚本读的是同一份 —— 不再各抄一份然后慢慢漂移。
//   2. 夹具本身必须是**好夹具**: 资产负债配平、勾稽全通、零 error 级诊断、
//      预测收入 = 量价(不编数)。
//   3. seed 必须真的写这个模型, 且**包在 try/catch 里** ——
//      seed 这段一旦抛错, 会连带影响 demo 密码同步那几行日志。
//
// 用法: node demo-fixture.test.cjs [编译输出目录] [项目根]
// ============================================================
const fs = require('fs');
const path = require('path');

const OUT = process.argv[2] || __dirname;
const ROOT = process.argv[3] || path.join(__dirname, '..', '..');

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

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else {
    fail++;
    failures.push(msg);
    console.log('  ✗ ' + msg);
    if (extra !== undefined) console.log('      ' + String(extra).slice(0, 300));
  }
}

const FIXTURE_PATH = path.join(ROOT, 'src', 'lib', 'finance', 'demo-fixture.json');

console.log('');
console.log('▶ 1. 夹具文件本身');
ok(fs.existsSync(FIXTURE_PATH), '夹具文件存在: src/lib/finance/demo-fixture.json', FIXTURE_PATH);
let fx = null;
try {
  fx = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
  ok(true, '夹具是合法 JSON');
} catch (e) {
  ok(false, '夹具是合法 JSON', String(e && e.message));
}
if (!fx) {
  console.log('  (夹具都读不出来, 后面的检查没法做)');
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  process.exit(1);
}

ok(typeof fx.name === 'string' && fx.name.length > 0, '夹具有模型名', fx.name);
ok(fx.unit === '万元', '夹具单位是万元', fx.unit);
ok(Array.isArray(fx.years) && fx.years.length === 2, '夹具有 2 个历史年份', JSON.stringify(fx.years));

console.log('');
console.log('▶ 2. 科目与配平(独立算, 不依赖引擎)');
const ACCOUNTS = [
  'revenue', 'cogs', 'selling_expense', 'admin_expense',
  'cash', 'accounts_receivable', 'accounts_payable', 'inventory',
  'fixed_assets', 'share_capital', 'retained_earnings', 'other_liabilities',
];
const values = fx.values || {};
ok(Object.keys(values).length === 12, '夹具有 12 个科目', Object.keys(values).length);
for (const a of ACCOUNTS) {
  ok(values[a] && typeof values[a] === 'object', '科目在: ' + a);
}
for (const y of fx.years || []) {
  const missing = ACCOUNTS.filter((a) => !(values[a] && values[a][y] !== undefined));
  ok(missing.length === 0, y + ' 年所有科目都有值', missing.join(','));
}

// 资产 = 负债 + 权益(每个历史年份都必须为 0)
function balanceOf(v, y) {
  const g = (k) => Number((v[k] && v[k][y]) || 0);
  const assets = g('cash') + g('accounts_receivable') + g('inventory') + g('fixed_assets');
  const liabilities = g('accounts_payable') + g('other_liabilities');
  const equity = g('share_capital') + g('retained_earnings');
  return assets - liabilities - equity;
}
for (const y of fx.years || []) {
  ok(balanceOf(values, y) === 0, y + ' 年 资产 = 负债 + 权益 (差额 0)', balanceOf(values, y));
}
ok(!('cfo' in values), '夹具不给 cfo(引擎自己从利润表倒推经营现金流, 给了容易 cashTie 对不上)');

console.log('');
console.log('▶ 3. 假设');
const asm = fx.assumptions || {};
ok(asm.forecast_years === 2, '预测 2 年', asm.forecast_years);
ok(asm.industry === 'manufacturing', '行业 = manufacturing(第 4 块的演示)', asm.industry);
ok(asm.compliance && asm.compliance.annual_exposure === 300, '合规敞口 = 300', JSON.stringify(asm.compliance));
ok(asm.compliance && asm.compliance.remediation === 500, '整改投入 = 500');
ok(
  asm.compliance && typeof asm.compliance.label === 'string' && asm.compliance.label.indexOf('非真实') >= 0,
  '敞口标签写明了「非真实」(平台不编数)',
  asm.compliance && asm.compliance.label,
);
ok(Array.isArray(asm.revenue_lines) && asm.revenue_lines.length === 1, '有 1 条收入驱动线');
const line = (asm.revenue_lines || [])[0] || {};
ok(line.baseQty === 120 && line.basePrice === 35 && line.periodFactor === 1, '驱动线量价 = 120 × 35 × 1');
ok(
  typeof line.name === 'string' && line.name.indexOf('非真实') >= 0,
  '驱动线名称写明了「非真实」',
  line.name,
);
ok(line.baseQty * line.basePrice * line.periodFactor === 4200, '基期年收入 = 4,200');

console.log('');
console.log('▶ 4. 真跑引擎(夹具必须是好夹具)');
let engine = null;
let serialize = null;
try {
  engine = load('finance/engine.js');
  ok(true, '引擎编译产物可用');
} catch (e) {
  ok(false, '引擎编译产物可用', String(e && e.message));
}
try {
  serialize = load('finance/serialize.js');
  ok(true, '清洗层编译产物可用');
} catch (e) {
  ok(false, '清洗层编译产物可用', String(e && e.message));
}

/** 语义深比较(忽略 key 顺序) */
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  if (!ka.every((k, i) => k === kb[i])) return false;
  return ka.every((k) => deepEqual(a[k], b[k]));
}

if (engine && serialize) {
  const { runFinanceModel } = engine;
  const { sanitizeAssumptions } = serialize;

  // ★ 生产同款路径:
  //   seed 直接写 JSON → 生产读回来先过清洗层(sanitizeAssumptions)
  //   → 引擎再从 assumptions.revenue_lines 拿到驱动线(见 finance/store.ts 的 compute())
  //   这里必须**一模一样**地走一遍, 否则测的就不是线上那条路了。
  const clean = sanitizeAssumptions(fx.assumptions);
  ok(
    deepEqual(clean, fx.assumptions),
    '★ 清洗层原样保留夹具假设(seed 写进去 = 生产读出来)',
    JSON.stringify(clean),
  );

  function runFixture(values, assumptions) {
    const c = sanitizeAssumptions(assumptions);
    const input = { values };
    if (c && c.revenue_lines && c.revenue_lines.length) input.revenueLines = c.revenue_lines;
    return runFinanceModel(input, c);
  }

  const r = runFixture(fx.values, fx.assumptions);
  const codes = (r.diagnostics || []).map((d) => d.code);
  const errors = (r.diagnostics || []).filter((d) => d.level === 'error');
  ok(errors.length === 0, '夹具跑引擎没有 error 级诊断', JSON.stringify(errors.map((d) => d.code)));
  ok(codes.indexOf('BALANCE_MISMATCH') < 0, '没有「资产负债未完全平衡」诊断', codes.join(','));
  ok(codes.indexOf('CASH_TIE_MISMATCH') < 0, '没有「现金流与资产负债对不上」诊断', codes.join(','));

  const bal = r.checks && r.checks.balance ? r.checks.balance : {};
  const balBad = Object.keys(bal).filter((y) => Math.abs(Number(bal[y])) > 0.001);
  ok(balBad.length === 0, '三表闭环: 每个年份差额都是 0', JSON.stringify(bal));

  const tie = r.checks && r.checks.cashTie ? r.checks.cashTie : {};
  const tieBad = Object.keys(tie).filter((y) => Math.abs(Number(tie[y])) > 0.001);
  ok(tieBad.length === 0, '现金勾稽: 每个年份差额都是 0', JSON.stringify(tie));

  ok(r.revenueSource === 'lines', '预测收入口径 = 量价拆解(lines)', r.revenueSource);
  const fc = (r.rows || []).filter((x) => x.forecast);
  ok(fc.length === 2, '预测出 2 年', fc.length);
  ok(fc.length > 0 && fc[0].income.revenue === 4200, '第 1 个预测年收入 = 4,200(120 × 35 × 1)',
    fc.length ? fc[0].income.revenue : '(无)');

  // ---- 反证 1: 把夹具改坏, 引擎必须报出来(证明上面那些检查不是恒真) ----
  // ⚠ 断言的是**数值**(checks.balance), 不是诊断码:
  //   引擎的 BALANCE_MISMATCH 诊断只查**预测年**的勾稽,
  //   历史年录错只体现在 checks.balance 上(这是引擎现在的行为, 如实记录)。
  const broken = JSON.parse(JSON.stringify(fx));
  broken.values.cash['2023'] = Number(broken.values.cash['2023']) + 100;
  const rb = runFixture(broken.values, fx.assumptions);
  const balBroken = rb.checks && rb.checks.balance ? rb.checks.balance : {};
  const brokenBad = Object.keys(balBroken).filter((y) => Math.abs(Number(balBroken[y])) > 0.001);
  ok(brokenBad.length > 0, '★ 反证: 资产少 100 → 引擎立刻算出配平差额', JSON.stringify(balBroken));

  // ---- 反证 2: 去掉存货 → 制造业会提示关键科目缺失(证明夹具里的存货是必需的) ----
  const noInv = JSON.parse(JSON.stringify(fx));
  delete noInv.values.inventory;
  const ri = runFixture(noInv.values, fx.assumptions);
  const codesNoInv = (ri.diagnostics || []).map((d) => d.code);
  ok(
    codesNoInv.indexOf('INDUSTRY_ACCOUNT_MISSING') >= 0 ||
      codesNoInv.indexOf('INDUSTRY_ACCOUNT_MISSING_INFO') >= 0,
    '★ 反证: 去掉存货 → 行业适配提示关键科目缺失',
    codesNoInv.join(','),
  );

  // ---- 反证 3: 驱动线少填一项 → 不再用量价口径(平台不编数) ----
  const noPrice = JSON.parse(JSON.stringify(fx));
  delete noPrice.assumptions.revenue_lines[0].basePrice;
  const rp = runFixture(noPrice.values, noPrice.assumptions);
  ok(rp.revenueSource !== 'lines', '★ 反证: 驱动线没填全 → 不再按量价算(不编数)', rp.revenueSource);
}

console.log('');
console.log('▶ 5. seed 必须真的用这份夹具(单一数据源)');
const seedPath = path.join(ROOT, 'prisma', 'seed.ts');
const seedText = fs.existsSync(seedPath) ? fs.readFileSync(seedPath, 'utf8') : '';

/** seed 里是否同时满足「引用夹具」+「包在 try/catch 里」 */
function seedUsesFixture(text) {
  if (!text) return false;
  const importsFixture = /demo-fixture\.json/.test(text);
  const usesName = /demoFixture\.name/.test(text);
  const writesModel = /financeModel\.(create|update)/.test(text);
  const guarded = /演示示例模型未写入\(跳过\)/.test(text);
  return importsFixture && usesName && writesModel && guarded;
}
ok(seedUsesFixture(seedText), 'prisma/seed.ts 引用夹具 + 写模型 + try/catch 兜底');
// 反证: 守卫本身不能是恒真
ok(seedUsesFixture('// 一个没引用夹具、也没兜底的 seed') === false,
  '★ 反证: 去掉夹具引用/兜底后, 守卫会红');

console.log('');
console.log('▶ 6. 夹具里不能混进真实敏感信息');
const raw = fs.readFileSync(FIXTURE_PATH, 'utf8');
ok(!/\d{11}/.test(raw), '夹具里没有 11 位连续数字(手机号)', (raw.match(/\d{11}/) || [])[0]);
ok(raw.indexOf('zqzxfsbd') < 0, '夹具里没有品牌/账号标识');
ok(raw.indexOf('身份证') < 0 && raw.indexOf('统一社会信用代码') < 0, '夹具里没有证件号字段');

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) {
  console.log('  失败项:');
  for (const f of failures) console.log('   - ' + f);
}
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
