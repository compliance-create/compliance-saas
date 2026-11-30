// ============================================================
// 注册口令强度策略 · 单测 (2026-11-19 · 报告 #19)
// ============================================================
// 测什么:
//   1. 常见弱口令(password123 / 12345678 / admin2026 ...)必须被拒
//   2. 易猜模式: 连续序列 / 键盘序列 / 连续重复字符 / 重复片段 / 纯数字 必须被拒
//   3. 长度上下限
//   4. **不误杀**: 几个正常的口令必须能过 (含线上 E2E 在用的 Abcd1234!xyz)
//   5. 提示文案如实、不是含糊话
//   6. 反证: 把某条规则改回宽松(开关置 false / 阈值调大)后,
//      同一个弱口令**必须**变成放行 —— 证明上面的"必须拒"断言是真的被这条规则卡住的,
//      而不是恒真的假阳性。
//
// 怎么跑 (会自己把 src/lib/password-policy.ts 编译到临时目录再 require, 不 mock 被测对象):
//   node tests/unit/password-policy.test.cjs [项目根目录]
//   (从项目内直接跑时根目录可以省略; 集成进 tests/run-all.sh 时请传 "$ROOT")
// ============================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const ts = require('typescript');

const ROOT = resolveRoot();
const SRC = path.join(ROOT, 'src', 'lib', 'password-policy.ts');

function resolveRoot() {
  const fromArg = process.argv[2];
  if (fromArg && fs.existsSync(path.join(fromArg, 'package.json'))) {
    return path.resolve(fromArg);
  }
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  console.error('找不到项目根目录 (src/lib/password-policy.ts)。用法: node password-policy.test.cjs <项目根目录>');
  process.exit(2);
}

if (!fs.existsSync(SRC)) {
  console.error('找不到被测源码: ' + SRC);
  process.exit(2);
}

const SOURCE = fs.readFileSync(SRC, 'utf8');

/** 把 TS 源码编译成临时 JS 再 require —— 跑的是真源码, 不 mock 被测对象 */
function compileSource(source, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-policy-'));
  const file = path.join(dir, 'password-policy-' + label + '.js');
  const out = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: 'password-policy.ts',
  });
  fs.writeFileSync(file, out.outputText, 'utf8');
  return file;
}

const policy = require(compileSource(SOURCE, 'main'));
const {
  checkPasswordStrength,
  describePasswordPolicy,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_RULE_MESSAGES,
  PASSWORD_RULE_FLAGS,
} = policy;

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

// ------------------------------------------------------------
// 0. 前提: 策略模块不能引入任何外部依赖 (硬约束: 不加新 npm 依赖)
// ------------------------------------------------------------
console.log('▶ 前提: 策略模块零依赖');
ok(!/^\s*import\s/m.test(SOURCE), 'password-policy.ts 里没有 import (没引入新依赖)');
ok(!/require\(/.test(SOURCE), 'password-policy.ts 里没有 require (没引入新依赖)');

// ------------------------------------------------------------
// 1. 常见弱口令
// ------------------------------------------------------------
console.log('\n▶ 常见弱口令必须被拒');
const WEAK_COMMON = [
  'password123', 'Password123', 'password1', 'admin123', 'admin2026',
  '12345678', '123456789', 'qwertyui', 'Passw0rd', 'P@ssw0rd',
  'letmein123', 'welcome1', 'iloveyou', 'admin', 'test1234', 'woaini1314',
];
for (const pw of WEAK_COMMON) {
  const r = checkPasswordStrength(pw);
  ok(r.ok === false, `弱口令「${pw}」被拒`, r.ok ? '被放行了' : '');
}
ok(checkPasswordStrength('password123').code === 'weak_common', 'password123 → 规则码 weak_common');
ok(checkPasswordStrength('12345678').code === 'weak_common', '12345678 → 规则码 weak_common');

// ------------------------------------------------------------
// 2. 易猜模式
// ------------------------------------------------------------
console.log('\n▶ 易猜模式必须被拒');
const WEAK_PATTERNS = [
  ['abcd1234', 'sequential'],   // 字母 + 数字连续序列
  ['12345678', 'weak_common'],
  ['dcba9876', 'sequential'],  // 降序连续(字母+数字, 不是纯数字)
  ['qwertyui', 'keyboard'],     // 键盘行
  ['asdfghjk', 'keyboard'],
  ['zxcvbnmA1', 'keyboard'],
  ['1qaz2wsx', 'keyboard'],     // 键盘斜向
  ['1q2w3e4r', 'keyboard'],
  ['aaaaXk9mP2q', 'repeat_char'], // 连续重复字符
  ['abcabcXYZ123', 'repeat_block'], // 重复片段
  ['9081726354', 'numeric_only'],   // 纯数字
  ['1234567890123', 'numeric_only'],
];
for (const [pw, code] of WEAK_PATTERNS) {
  const r = checkPasswordStrength(pw);
  ok(r.ok === false && r.code === code, `「${pw}」被拒且规则码 = ${code}`, r.ok ? '被放行了' : '实际=' + r.code);
}

// ------------------------------------------------------------
// 3. 长度上下限
// ------------------------------------------------------------
console.log('\n▶ 长度上下限');
ok(PASSWORD_MIN_LENGTH === 8, '最短长度 = 8 (与注册页「密码(≥ 8 位)」一致)');
ok(PASSWORD_MAX_BYTES === 72, '最长 = 72 字节 (bcrypt 上限)');
ok(checkPasswordStrength('Ab1').code === 'too_short', '太短 → too_short');
ok(checkPasswordStrength('').code === 'too_short', '空串 → too_short');
ok(checkPasswordStrength('Ab1').message.includes('8'), '太短的提示里写了位数: ' + checkPasswordStrength('Ab1').message);

// 超长口令: 字母与数字交错(每个 2 位片段互不相同), 目的是它**只**撞长度上限,
// 不撞任何易猜模式规则 —— 反证才说得清
function buildLongPassword() {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const digits = '0123456789';
  let out = '';
  for (let i = 0; i < 52; i++) out += letters[i % 26] + digits[i % 10];
  return out;
}
const LONG_PW = buildLongPassword();
ok(checkPasswordStrength(LONG_PW).code === 'too_long', '超长口令 → too_long', checkPasswordStrength(LONG_PW).code);
// 逐条确认: 它没被别的规则拦 (否则下面的反证说明不了问题)
ok(policy.isCommonPassword(LONG_PW) === false, '超长口令没被"弱口令表"拦');
ok(policy.isNumericOnly(LONG_PW) === false, '超长口令没被"纯数字"拦');
ok(policy.hasSequentialPattern(LONG_PW) === false, '超长口令没被"连续序列"拦');
ok(policy.hasRepeatedChars(LONG_PW) === false, '超长口令没被"连续重复字符"拦');
ok(policy.hasRepeatedBlock(LONG_PW) === false, '超长口令没被"重复片段"拦');
ok(policy.hasKeyboardSequence(LONG_PW) === false, '超长口令没被"键盘序列"拦');

// ------------------------------------------------------------
// 4. 不误杀: 正常口令必须能过 (这条最要紧 —— 规则太严会把客户挡在门外)
// ------------------------------------------------------------
console.log('\n▶ 正常口令必须放行 (不误杀)');
const GOOD = [
  'Abcd1234!xyz',        // 线上 E2E 注册用例在用的口令
  'ZhongQuan-2026',
  'LaborLaw2026!',
  'WuXi-Mao#88',
  'JiuDian2026@Home',
  'Gm_9xK2#pL8z',
  'TianFu2026@Mao',
  'correcthorsebatterystaple', // 强度够的长口令(不该被复杂度规则毙掉)
  'WuXi2026Maoyim123',
  'Qingdao-Hr2026#Lv',
];
for (const pw of GOOD) {
  const r = checkPasswordStrength(pw);
  ok(r.ok === true, `正常口令「${pw}」放行`, r.ok ? '' : '被拒了: ' + r.code + ' / ' + r.message);
}
// 名字里带 test 的正常口令不能因为 "test" 被误杀
ok(checkPasswordStrength('contest2026').ok === true, 'contest2026 放行 (不因含 test 被误杀)');
ok(checkPasswordStrength('testimonial2026').ok === true, 'testimonial2026 放行 (不因含 test 被误杀)');

// ------------------------------------------------------------
// 5. 提示文案
// ------------------------------------------------------------
console.log('\n▶ 提示文案如实');
const VAGUE = ['评估失败', '未知', 'undefined', 'null', '错误'];
for (const [code, msg] of Object.entries(PASSWORD_RULE_MESSAGES)) {
  ok(typeof msg === 'string' && msg.length > 0, `规则 ${code} 有提示文案`);
  ok(!VAGUE.some((v) => msg.includes(v)), `规则 ${code} 的文案不含含糊话`, msg);
}
ok(PASSWORD_RULE_MESSAGES.weak_common.includes('常见'), '弱口令文案点明了原因: ' + PASSWORD_RULE_MESSAGES.weak_common);
const desc = describePasswordPolicy();
ok(desc.minLength === 8 && desc.maxBytes === 72, 'describePasswordPolicy 返回长度口径');
ok(Array.isArray(desc.rules) && desc.rules.length > 1, 'describePasswordPolicy 返回规则清单 (前端提示用同一份)');

// ------------------------------------------------------------
// 6. 反证: 规则改回宽松 → 同一个弱口令必须变成放行
//    (证明上面的"必须拒"是真的被这条规则卡住的, 不是恒真断言)
// ------------------------------------------------------------
console.log('\n▶ 反证: 把规则改回宽松, 必须让上面的断言变红');

function weakenFlag(source, flag) {
  const re = new RegExp('(' + flag + ':\\s*)true');
  if (!re.test(source)) throw new Error('反证失败: 源码里找不到规则开关 ' + flag);
  return source.replace(re, '$1false');
}
function weakenConst(source, name, from, to) {
  const re = new RegExp('(export const ' + name + ' = )' + from + ';');
  if (!re.test(source)) throw new Error('反证失败: 源码里找不到 ' + name + ' = ' + from + ';');
  return source.replace(re, '$1' + to + ';');
}

const COUNTER_PROOFS = [
  { flag: 'common', pw: 'password123', code: 'weak_common' },
  { flag: 'numericOnly', pw: '9081726354', code: 'numeric_only' },
  { flag: 'sequential', pw: 'abcd1234', code: 'sequential' },
  { flag: 'repeatChar', pw: 'aaaaXk9mP2q', code: 'repeat_char' },
  { flag: 'repeatBlock', pw: 'abcabcXYZ123', code: 'repeat_block' },
  { flag: 'keyboard', pw: 'zxcvbnmA1', code: 'keyboard' },
];

for (const cp of COUNTER_PROOFS) {
  const strict = checkPasswordStrength(cp.pw);
  ok(strict.ok === false && strict.code === cp.code, `反证前提: 「${cp.pw}」在严格策略下被拒(${cp.code})`);
  // 把这条规则的开关关掉 = 改回宽松
  const weak = require(compileSource(weakenFlag(SOURCE, cp.flag), 'weak-' + cp.flag));
  const r = weak.checkPasswordStrength(cp.pw);
  ok(r.ok === true, `反证: 关掉 ${cp.flag} 后「${cp.pw}」变成放行(说明拒它靠的就是这条规则)`, '仍然被拒: ' + r.code);
}

// 长度规则的反证
{
  const weak = require(compileSource(weakenConst(SOURCE, 'PASSWORD_MIN_LENGTH', '8', '2'), 'weak-min'));
  ok(weak.checkPasswordStrength('Ab1').ok === true, '反证: 最短长度改成 2 后「Ab1」放行');
}
{
  const weak = require(compileSource(weakenConst(SOURCE, 'PASSWORD_MAX_BYTES', '72', '200'), 'weak-max'));
  ok(weak.checkPasswordStrength(LONG_PW).ok === true, '反证: 最长字节改成 200 后超长口令放行');
}
// 整体放宽(所有开关全关)必须让弱口令大面积放行 —— 防止"某条规则其实没接上"
{
  let weakened = SOURCE;
  for (const f of Object.keys(PASSWORD_RULE_FLAGS)) weakened = weakenFlag(weakened, f);
  const weak = require(compileSource(weakened, 'weak-all'));
  let accepted = 0;
  for (const pw of ['password123', 'abcd1234', 'zxcvbnmA1', 'aaaaXk9mP2q', 'abcabcXYZ123', '9081726354']) {
    if (weak.checkPasswordStrength(pw).ok) accepted++;
  }
  ok(accepted === 6, '反证: 全部规则关掉后 6 个弱口令全部放行(规则确实各自生效)', '实际放行 ' + accepted + '/6');
}

// ------------------------------------------------------------
console.log('\n' + pass + ' 通过, ' + fail + ' 失败');
if (fail > 0) {
  console.log('失败项:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
process.exit(0);
