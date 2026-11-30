// 参考案例脱敏兜底 单测 (2026-11-13)
const { sanitizeDocNumber, sanitizeCourt } = require('./legal-engine.js');

let PASS = 0, FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS  ' + m); };
const bad = (m, d) => { FAIL++; console.log('  FAIL  ' + m); if (d !== undefined) console.log('        ' + String(d)); };
function eq(expected, actual, label) {
  if (expected === actual) ok(`${label}  ${JSON.stringify(actual)}`);
  else bad(label, `期望=${JSON.stringify(expected)} 实际=${JSON.stringify(actual)}`);
}

console.log('\n=== 文书号脱敏 ===');
// 线上实测 LLM 返回的半角形式
eq('（20XX）某民初某号', sanitizeDocNumber('(2023)某民初某号'), '半角+真实年份 → 全角占位');
eq('（20XX）某民初某号', sanitizeDocNumber('（2023）某民初某号'), '全角+真实年份 → 占位');
eq('（20XX）某民初某号', sanitizeDocNumber('（20XX）某民初某号'), '已是占位形式 → 原样');
// 真正能检索的案号 → 必须挡掉
eq('（20XX）某民初某号', sanitizeDocNumber('(2023)京0105民初12345号'), '真实案号(带法院代字+序号) → 占位');
eq('（20XX）某民初某号', sanitizeDocNumber('（2021）沪0115民终9876号'), '真实案号(民终) → 占位');
eq('（20XX）某民初某号', sanitizeDocNumber('京0105民初12345号'), '无括号真实案号 → 占位');
eq('（20XX）某民初某号', sanitizeDocNumber('（2023）某民初12345号'), '含序号的占位 → 占位');
eq('', sanitizeDocNumber(''), '空文书号 → 空');
eq('', sanitizeDocNumber(undefined), 'undefined → 空');
eq('某民初某号', sanitizeDocNumber('某民初某号'), '无数字无年份 → 原样');

console.log('\n=== 法院脱敏 ===');
eq('某市某区人民法院', sanitizeCourt('某市某区人民法院'), '已脱敏 → 原样');
eq('某市某区人民法院', sanitizeCourt('北京市朝阳区人民法院'), '具体区法院 → 脱敏');
eq('某市某区人民法院', sanitizeCourt('北京市第三中级人民法院'), '具体中院 → 脱敏');
eq('某市某区人民法院', sanitizeCourt('最高人民法院'), '最高法院 → 脱敏');
eq('某市某区人民法院', sanitizeCourt(''), '空 → 占位');
eq('某市某区人民法院', sanitizeCourt(undefined), 'undefined → 占位');

console.log('\n=== 回归: 真实案号绝不能漏出去 ===');
const real = ['(2023)京0105民初12345号', '（2020）沪01民终8888号', '(2019)粤0303民初666号'];
let leaked = 0;
for (const r of real) {
  const out = sanitizeDocNumber(r);
  if (/[京沪粤苏浙津渝][0-9]{4}/.test(out) || /民初\d|民终\d|行初\d|行终\d/.test(out)) {
    leaked++;
    bad('真实案号泄漏: ' + r, '→ ' + out);
  }
}
if (!leaked) ok('3 个真实案号全部被挡住');

console.log('\n════════════════════════════════');
console.log(`  通过 ${PASS} / 失败 ${FAIL} / 共 ${PASS + FAIL}`);
console.log('════════════════════════════════');
process.exit(FAIL === 0 ? 0 : 1);
