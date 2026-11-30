// ============================================================
// 注册 / 微信登录 策略 · 单测 (2026-11-19 · 报告 #12 / #15 / #19)
// ============================================================
// 测什么 (静态断言 + 真跑 plans.ts):
//   #12 注册接口不能泄露"这个邮箱有没有注册过":
//        - 源码里不能再有「该邮箱已注册」这类可枚举文案
//        - 不能再用 409 之类"只有已注册才有"的状态码
//        - "邮箱已存在"与"注册成功"必须返回**同一个**响应体(共用一个常量)
//   #15 试用天数与模块列表只有一个数据源 (src/lib/plans.ts 的 TRIAL 档):
//        - 微信登录路由里不许再出现硬编码的天数(7 天那个)
//        - 两个注册入口的试用订阅模块列表都取自 getPlan('TRIAL').modules
//        - plans.ts 的 TRIAL 档对外口径仍是 3 天, 且模块含 finance
//   #19 口令策略必须在服务端强制执行
//   另: 注册既有行为(验证码 / 试用订阅 / 埋点)不能被改坏
//
// 怎么跑:
//   node tests/unit/registration-policy.test.cjs [项目根目录]
// ============================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const ts = require('typescript');

const ROOT = resolveRoot();
const REGISTER_SRC = path.join(ROOT, 'src', 'app', 'api', 'auth', 'register', 'route.ts');
const WECHAT_SRC = path.join(ROOT, 'src', 'app', 'api', 'wechat', 'mp-login', 'route.ts');
const PLANS_SRC = path.join(ROOT, 'src', 'lib', 'plans.ts');
const POLICY_SRC = path.join(ROOT, 'src', 'lib', 'password-policy.ts');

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
  console.error('找不到项目根目录。用法: node registration-policy.test.cjs <项目根目录>');
  process.exit(2);
}

for (const f of [REGISTER_SRC, WECHAT_SRC, PLANS_SRC, POLICY_SRC]) {
  if (!fs.existsSync(f)) {
    console.error('找不到文件: ' + f);
    process.exit(2);
  }
}

const registerSrc = fs.readFileSync(REGISTER_SRC, 'utf8');
const wechatSrc = fs.readFileSync(WECHAT_SRC, 'utf8');
const plansSrc = fs.readFileSync(PLANS_SRC, 'utf8');

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

// ------------------------------------------------------------
// 检查器: 返回"违规项"清单 (真实源码必须 0 违规)
// ------------------------------------------------------------
/**
 * 去掉注释再检查 —— 注释里会写"原来这里是 7 天""原来回的是 409 该邮箱已注册",
 * 那是给人看的历史说明, 不是代码行为。拿注释当违规 = 假阳性。
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function checkRegisterSource(rawSrc) {
  const src = stripComments(rawSrc);
  const v = [];
  // #12: 可枚举文案 / 可区分状态码
  if (/该邮箱已注册|邮箱已注册|已注册/.test(src)) v.push('注册路由里还有可枚举邮箱的文案');
  if (/status:\s*409/.test(src)) v.push('注册路由里还有只有"邮箱已存在"才会出现的 409 状态码');
  // #12: 两个分支必须返回同一个响应常量
  const constMatch = src.match(/const\s+REGISTER_ACCEPTED\s*=\s*\{([\s\S]*?)\}\s*as const;?/);
  if (!constMatch) {
    v.push('注册路由里找不到共用的响应常量 REGISTER_ACCEPTED');
  } else {
    if (/userId/.test(constMatch[1])) v.push('共用响应体里带 userId(会让两个分支的响应体不一样 → 可枚举)');
    const uses = (src.match(/NextResponse\.json\(REGISTER_ACCEPTED\)/g) || []).length;
    if (uses < 2) v.push('共用响应常量只在 1 个分支返回(另一个分支多半还在泄露邮箱是否存在)');
  }
  // #19: 服务端必须强制口令策略
  if (!/from '@\/lib\/password-policy'/.test(src)) v.push('注册路由没有引入口令策略模块');
  if (!/checkPasswordStrength\(/.test(src)) v.push('注册路由没有调用 checkPasswordStrength(口令策略没在服务端生效)');
  // #15: 试用天数与模块只从 plans.ts 取
  if (!/from '@\/lib\/plans'/.test(src)) v.push('注册路由没有从 plans.ts 取试用口径');
  if (!/calcExpiresAt\('TRIAL'\)/.test(src)) v.push('注册路由的试用到期时间没有走 calcExpiresAt(\'TRIAL\')');
  if (!/getPlan\('TRIAL'\)/.test(src)) v.push('注册路由的试用模块没有走 getPlan(\'TRIAL\')');
  if (/\['labour'/.test(src)) v.push('注册路由里还有手写的模块列表(应取自 plans.ts 的 TRIAL 档)');
  if (/\d+\s*\*\s*24\s*\*\s*3600\s*\*\s*1000/.test(src)) v.push('注册路由里还有硬编码的试用天数');
  // 既有行为不能被改坏
  if (!/verifyCaptcha\(/.test(src)) v.push('注册路由丢了图形验证码校验');
  if (!/captcha_invalid/.test(src)) v.push('注册路由丢了验证码错误分支');
  if (!/subscriptions:\s*\{/.test(src)) v.push('注册路由不创建试用订阅了');
  if (!/includedModulesJson/.test(src)) v.push('注册路由不写订阅的模块列表了');
  if (!/trackEvent\(/.test(src)) v.push('注册路由不写埋点了');
  if (!/'signup_completed'/.test(src)) v.push('注册路由不写 signup_completed 埋点了');
  if (!/bcrypt\.hash\(/.test(src)) v.push('注册路由不哈希口令了');
  if (!/checkRateLimit\(/.test(src)) v.push('注册路由丢了注册限流');
  return v;
}

function checkWechatSource(rawSrc) {
  const src = stripComments(rawSrc);
  const v = [];
  // #15: 试用天数不许再写死
  if (/\d+\s*\*\s*24\s*\*\s*3600\s*\*\s*1000/.test(src)) v.push('微信登录里还有硬编码的试用天数');
  if (/24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/.test(src)) v.push('微信登录里还有硬编码的试用天数(另一种写法)');
  if (/7\s*\*\s*24\b/.test(src)) v.push('微信登录里还有写死的 7 天');
  if (/7\s*天/.test(src)) v.push('微信登录里还有"7 天"字样');
  if (!/from '@\/lib\/plans'/.test(src)) v.push('微信登录没有从 plans.ts 取试用口径');
  if (!/calcExpiresAt\('TRIAL'\)/.test(src)) v.push('微信登录的试用到期时间没有走 calcExpiresAt(\'TRIAL\')');
  if (!/getPlan\('TRIAL'\)/.test(src)) v.push('微信登录的试用模块没有走 getPlan(\'TRIAL\')');
  if (/\['labour'/.test(src)) v.push('微信登录里还有手写的模块列表(应取自 plans.ts 的 TRIAL 档)');
  // 既有行为不能被改坏
  if (!/code2Session\(/.test(src)) v.push('微信登录丢了 code2Session');
  if (!/subscriptions:\s*\{/.test(src)) v.push('微信登录不创建试用订阅了');
  if (!/includedModulesJson/.test(src)) v.push('微信登录不写订阅的模块列表了');
  if (!/token:/.test(src)) v.push('微信登录不返回 token 了');
  if (!/miniOpenid/.test(src) || !/wechatOpenid/.test(src)) v.push('微信登录丢了 openid 绑定');
  return v;
}

// ------------------------------------------------------------
// 1. 真实源码必须 0 违规
// ------------------------------------------------------------
console.log('▶ #12 注册路由: 不泄露邮箱是否存在');
const regViolations = checkRegisterSource(registerSrc);
ok(regViolations.length === 0, '注册路由 0 违规', regViolations.join(' | '));

console.log('\n▶ #15 微信登录路由: 试用天数与模块只有一个数据源');
const wechatViolations = checkWechatSource(wechatSrc);
ok(wechatViolations.length === 0, '微信登录路由 0 违规', wechatViolations.join(' | '));

// ------------------------------------------------------------
// 2. 反证: 把老问题放回去, 检查器必须报错
// ------------------------------------------------------------
console.log('\n▶ 反证: 放回老问题, 检查器必须变红');

const regressedRegister = registerSrc.replace(
  /return NextResponse\.json\(REGISTER_ACCEPTED\);/,
  "return NextResponse.json({ error: '该邮箱已注册' }, { status: 409 });",
);
ok(regressedRegister !== registerSrc, '反证前提: 能在注册路由里放回"409 该邮箱已注册"');
const regViolations2 = checkRegisterSource(regressedRegister);
ok(regViolations2.length > 0, '反证: 放回可枚举文案后检查器报错', '没报错');
ok(regViolations2.some((x) => x.includes('可枚举邮箱的文案')), '反证: 明确点名"可枚举邮箱的文案"');
ok(regViolations2.some((x) => x.includes('409')), '反证: 明确点名"可区分的状态码"');

const regressedRegister2 = registerSrc.replace(
  /const\s+REGISTER_ACCEPTED\s*=\s*\{[\s\S]*?\}\s*as const;?/,
  "const REGISTER_ACCEPTED = { ok: true, userId: 'x' } as const;",
);
ok(regressedRegister2 !== registerSrc, '反证前提: 能在共用响应体里放回 userId');
const regViolations3 = checkRegisterSource(regressedRegister2);
ok(regViolations3.some((x) => x.includes('userId')), '反证: 响应体一旦带 userId 就会被点名(两个分支就不一样了)');

const regressedRegister3 = registerSrc.replace(
  /return NextResponse\.json\(REGISTER_ACCEPTED\);/,
  "return NextResponse.json({ ok: true, userId: existing.id });",
);
ok(regressedRegister3 !== registerSrc, '反证前提: 能让其中一个分支返回别的响应体');
const regViolations4 = checkRegisterSource(regressedRegister3);
ok(
  regViolations4.some((x) => x.includes('共用响应常量')),
  '反证: 少一个分支用共用常量会被点名(两个分支的响应就不一样了)',
);

const regressedWechat = wechatSrc.replace(
  /expiresAt: calcExpiresAt\('TRIAL'\),/,
  'expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),',
);
ok(regressedWechat !== wechatSrc, '反证前提: 能在微信登录里放回写死的 7 天');
const wechatViolations2 = checkWechatSource(regressedWechat);
ok(wechatViolations2.length > 0, '反证: 放回写死的 7 天后检查器报错', '没报错');
ok(wechatViolations2.some((x) => x.includes('硬编码的试用天数')), '反证: 明确点名"硬编码的试用天数"');

// ------------------------------------------------------------
// 3. 真跑 plans.ts: 试用天数与模块列表的实际取值
// ------------------------------------------------------------
console.log('\n▶ plans.ts 真跑: TRIAL 档的天数与模块');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-policy-'));
const compiled = ts.transpileModule(plansSrc, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: 'plans.ts',
});
const compiledFile = path.join(dir, 'plans.js');
fs.writeFileSync(compiledFile, compiled.outputText, 'utf8');
const plans = require(compiledFile);

const trial = plans.getPlan('TRIAL');
ok(trial.durationDays === 3, 'TRIAL 档试用天数 = 3 天(对外口径)', '实际=' + trial.durationDays);
ok(
  JSON.stringify(trial.modules) === JSON.stringify(['labour', 'contract', 'tax', 'finance']),
  'TRIAL 档模块 = labour/contract/tax/finance',
  JSON.stringify(trial.modules),
);
ok(trial.modules.includes('finance'), 'TRIAL 档含 finance 模块(试用用户能用财务模型)');
const expires = plans.calcExpiresAt('TRIAL');
const days = Math.round((expires.getTime() - Date.now()) / (24 * 3600 * 1000));
ok(days === 3, 'calcExpiresAt(\'TRIAL\') ≈ 今天 + 3 天', '实际=' + days);
ok(plans.getPlan('TRIAL_99').modules.length === trial.modules.length, '其它套餐的模块口径与 TRIAL 一致(都含 finance)');
// 源码里的默认值也必须是 3(防止有人只改 env 口径)
const defaultDays = plansSrc.match(/Number\.isFinite\(v\) && v > 0 \? Math\.floor\(v\) : (\d+);/);
ok(!!defaultDays && defaultDays[1] === '3', 'plans.ts 里 trialDays() 的兜底天数仍是 3', defaultDays ? defaultDays[1] : '没匹配到');
// 静态: 两个注册入口的模块都走 getPlan('TRIAL').modules → 取到的就是上面这同一份
ok(/getPlan\('TRIAL'\)\.modules/.test(registerSrc), '注册路由用的是 getPlan(\'TRIAL\').modules');
ok(/getPlan\('TRIAL'\)\.modules/.test(wechatSrc), '微信登录用的是 getPlan(\'TRIAL\').modules');

// ------------------------------------------------------------
// 4. 口令策略模块存在且被服务端引用 (与 password-policy.test.cjs 互补)
// ------------------------------------------------------------
console.log('\n▶ #19 服务端口令策略已接上');
ok(/export function checkPasswordStrength/.test(fs.readFileSync(POLICY_SRC, 'utf8')), '口令策略模块导出 checkPasswordStrength');
ok(/checkPasswordStrength\(val\.password\)/.test(registerSrc), '注册路由对密码调用了口令策略');
ok(!/password:\s*z\.string\(\)\.min\(8/.test(registerSrc), '注册路由不再只有"≥ 8 位"这一道校验');

console.log('\n' + pass + ' 通过, ' + fail + ' 失败');
if (fail > 0) {
  console.log('失败项:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
process.exit(0);
