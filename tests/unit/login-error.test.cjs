// ============================================================
// 登录限流提示 · 单测
// ============================================================
// 要解决的老问题 (2026-11-14):
//   登录失败限流(同 IP 15 分钟 10 次)命中时, authorize() 直接 return null,
//   Auth.js 只能给出笼统的 CredentialsSignin, 页面一律显示
//   「邮箱或密码错误」—— 用户不知道自己被限流, 只会反复重试, 越试越锁。
//
// 现在: 服务端抛 CredentialsSignin 子类, code 里带剩余秒数
//       (rate_limited_<秒>), 客户端据此显示准确文案。
//
// 用法: node login-error.test.cjs   (需与编译产物 login-error.js 同目录)
// ============================================================
const {
  buildRateLimitedCode,
  parseRateLimited,
  formatRetryAfter,
  describeLoginError,
} = require('./login-error.js');

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

console.log('▶ 构造限流 code');
ok(buildRateLimitedCode(300) === 'rate_limited_300', '300 秒 → rate_limited_300');
ok(buildRateLimitedCode(0) === 'rate_limited_1', '0 秒兜底成 1 秒');
ok(buildRateLimitedCode(-5) === 'rate_limited_1', '负数兜底成 1 秒');
ok(buildRateLimitedCode(NaN) === 'rate_limited_1', 'NaN 兜底成 1 秒');
ok(buildRateLimitedCode(89.6) === 'rate_limited_90', '小数向上取整');

console.log('\n▶ 解析限流 code');
ok(parseRateLimited('rate_limited_300') === 300, '正常解析出秒数');
ok(parseRateLimited('rate_limited_1') === 1, '1 秒能解析');
ok(parseRateLimited('credentials') === null, '普通 code 不是限流');
ok(parseRateLimited('') === null, '空串不是限流');
ok(parseRateLimited(null) === null, 'null 不是限流');
ok(parseRateLimited(undefined) === null, 'undefined 不是限流');
ok(parseRateLimited('rate_limited_abc') === null, '非数字不是限流');
ok(parseRateLimited('rate_limited_-5') === null, '负数不是限流');
ok(parseRateLimited('rate_limited_0') === null, '0 不是限流');
ok(parseRateLimited('rate_limited') === null, '只有前缀没有数字不是限流');
ok(parseRateLimited('xrate_limited_300') === null, '前缀必须在前');
ok(
  parseRateLimited(buildRateLimitedCode(742)) === 742,
  '构造 → 解析 能往返',
);

console.log('\n▶ 剩余时间文案');
ok(formatRetryAfter(45) === '45 秒', '45 秒 → "45 秒"');
ok(formatRetryAfter(59) === '59 秒', '59 秒 → "59 秒"');
ok(formatRetryAfter(60) === '1 分钟', '60 秒 → "1 分钟"');
ok(formatRetryAfter(90) === '2 分钟', '90 秒 → "2 分钟"(向上取整)');
ok(formatRetryAfter(900) === '15 分钟', '900 秒 → "15 分钟"');

console.log('\n▶ 错误文案');
const limited = describeLoginError('rate_limited_300');
ok(limited.includes('登录失败次数过多'), '限流文案点明了原因', limited);
ok(limited.includes('5 分钟'), '限流文案带剩余时间', limited);
ok(!limited.includes('密码错误'), '限流时不要误导成密码错', limited);
ok(
  describeLoginError('rate_limited_45').includes('45 秒'),
  '不足一分钟按秒提示',
);
ok(
  describeLoginError('credentials') === '登录失败: 账号或密码错误',
  '非限流时仍是密码错提示(措辞已从「邮箱」改成「账号」)',
);
ok(
  describeLoginError(null) === '登录失败: 账号或密码错误',
  '没有 code 时仍是密码错提示',
);
ok(
  describeLoginError(undefined) === '登录失败: 账号或密码错误',
  'code 是 undefined 时仍是密码错提示',
);
ok(
  !describeLoginError('credentials').includes('邮箱'),
  '错误文案不再说「邮箱」—— 登录标识已经包含手机号/身份证号/统一社会信用代码',
  describeLoginError('credentials'),
);
ok(
  describeLoginError('rate_limited_300').length > 0 &&
    describeLoginError('rate_limited_300') !== describeLoginError('credentials'),
  '限流文案与密码错文案不同',
);

console.log('\n════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
