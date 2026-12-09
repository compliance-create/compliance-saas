// ============================================================
// 注册 / 微信登录 策略 · 单测 (2026-11-19 · 报告 #12 / #15 / #19)
// ============================================================
// 测什么 (静态断言 + 真跑 plans.ts):
//   #12 注册接口不能泄露"这个邮箱有没有注册过":
//        - 源码里不能再有「该邮箱已注册」这类可枚举文案
//        - 不能再用 409 之类"只有已注册才有"的状态码
//        - "邮箱已存在"与"注册成功"必须返回**同一个**响应体(共用一个常量)
//   #15 试用天数与开放范围只有一个数据源 (src/lib/plans.ts 的 TRIAL 档):
//        - 微信登录路由里不许再出现硬编码的天数(7 天那个)
//        - 两个注册入口的试用订阅开放范围都取自 getPlan('TRIAL').access
//        - ⚠ 2026-12-09 第三十八版: 对外口径改为 **7 天**; TRIAL 档只开 labour
//          (旧口径是 3 天 + labour/contract/tax/finance 全开), 字段名 .modules → .access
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
const SCHEMA_SRC = path.join(ROOT, 'src', 'lib', 'register-schema.ts');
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

for (const f of [REGISTER_SRC, SCHEMA_SRC, WECHAT_SRC, PLANS_SRC, POLICY_SRC]) {
  if (!fs.existsSync(f)) {
    console.error('找不到文件: ' + f);
    process.exit(2);
  }
}

const registerSrc = fs.readFileSync(REGISTER_SRC, 'utf8');
// ⚠ 2026-12-08 · 第三十六版: 参数校验规则抽到了 src/lib/register-schema.ts
//   (为了让「空串 = 没填」这类规则**能被真跑**, 而不是靠正则去猜 zod 的行为)。
//   所以下面的检查要同时看这两个文件 —— 但**强度不许降**:
//   路由必须真的引用 schema 模块, schema 模块必须真的引用口令策略模块。
const schemaSrc = fs.readFileSync(SCHEMA_SRC, 'utf8');
const registerAndSchema = registerSrc + '\n' + schemaSrc;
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

function checkRegisterSource(rawSrc, rawSchema) {
  const src = stripComments(rawSrc);
  const schema = stripComments(rawSchema);
  const both = src + '\n' + schema;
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
  // ⚠ 2026-12-08: 路由必须真的引用抽出来的 schema 模块 ——
  //   抽出来不是为了"看起来整齐", 是为了让规则能被真跑。
  //   路由自己另写一份 schema → 守卫下面那些针对 schema 的检查就全在查一份没人用的文件。
  if (!/from '@\/lib\/register-schema'/.test(src)) {
    v.push('注册路由没有引用 register-schema.ts(参数校验规则抽出去了却不用)');
  }
  if (!/registerSchema\.safeParse\(/.test(src)) {
    v.push('注册路由没有用 registerSchema.safeParse 校验参数');
  }
  // #19: 服务端必须强制口令策略
  // ⚠ 第三十六版: 校验规则抽到了 register-schema.ts, 那里用相对路径 import
  //   ('./password-policy'), 路由里没有这行 —— 所以两种写法都认。
  if (!/from '@\/lib\/password-policy'/.test(both) && !/from '\.\/password-policy'/.test(both)) {
    v.push('注册路由/校验 schema 没有引入口令策略模块');
  }
  if (!/checkPasswordStrength\(/.test(both)) v.push('注册路由/校验 schema 没有调用 checkPasswordStrength(口令策略没在服务端生效)');
  if (!/checkPasswordStrength\(val\.password\)/.test(both)) v.push('口令策略没有作用在请求体的 password 上');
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
const regViolations = checkRegisterSource(registerSrc, schemaSrc);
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
const regViolations2 = checkRegisterSource(regressedRegister, schemaSrc);
ok(regViolations2.length > 0, '反证: 放回可枚举文案后检查器报错', '没报错');
ok(regViolations2.some((x) => x.includes('可枚举邮箱的文案')), '反证: 明确点名"可枚举邮箱的文案"');
ok(regViolations2.some((x) => x.includes('409')), '反证: 明确点名"可区分的状态码"');

const regressedRegister2 = registerSrc.replace(
  /const\s+REGISTER_ACCEPTED\s*=\s*\{[\s\S]*?\}\s*as const;?/,
  "const REGISTER_ACCEPTED = { ok: true, userId: 'x' } as const;",
);
ok(regressedRegister2 !== registerSrc, '反证前提: 能在共用响应体里放回 userId');
const regViolations3 = checkRegisterSource(regressedRegister2, schemaSrc);
ok(regViolations3.some((x) => x.includes('userId')), '反证: 响应体一旦带 userId 就会被点名(两个分支就不一样了)');

const regressedRegister3 = registerSrc.replace(
  /return NextResponse\.json\(REGISTER_ACCEPTED\);/,
  "return NextResponse.json({ ok: true, userId: existing.id });",
);
ok(regressedRegister3 !== registerSrc, '反证前提: 能让其中一个分支返回别的响应体');
const regViolations4 = checkRegisterSource(regressedRegister3, schemaSrc);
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
// 3. 真跑 plans.ts: 试用天数与开放范围的实际取值
// ------------------------------------------------------------
// ⚠ 2026-12-09 第三十八版(分档重设计): 这里原来是
//   「TRIAL 3 天 + 模块 = labour/contract/tax/finance + 其它套餐与 TRIAL 一致」。
//   新档位下试用只开 labour(7 天), 399 档开 labour+contract+tax ——
//   「其它套餐口径与 TRIAL 一致」这条断言**不再成立**, 必须改成逐档断言。
//   字段名也从 .modules 改成 .access(语义含文书中心 legal)。
console.log('\n▶ plans.ts 真跑: TRIAL 档的天数与开放范围');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-policy-'));
const compiled = ts.transpileModule(plansSrc, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: 'plans.ts',
});
const compiledFile = path.join(dir, 'plans.js');
fs.writeFileSync(compiledFile, compiled.outputText, 'utf8');
const plans = require(compiledFile);

const trial = plans.getPlan('TRIAL');
ok(trial.durationDays === 7, 'TRIAL 档试用天数 = 7 天(对外口径)', '实际=' + trial.durationDays);
ok(
  JSON.stringify(trial.access) === JSON.stringify(['labour']),
  'TRIAL 档开放范围 = labour(劳动审核 + 实务库问答)',
  JSON.stringify(trial.access),
);
ok(!trial.access.includes('finance'), 'TRIAL 档**不含** finance(试用只开劳动, 别再按旧口径断言含财务模型)');
ok(!trial.access.includes('legal'), 'TRIAL 档**不含** legal(要素式诉状在 2980 档起)');
const expires = plans.calcExpiresAt('TRIAL');
const days = Math.round((expires.getTime() - Date.now()) / (24 * 3600 * 1000));
ok(days === 7, 'calcExpiresAt(\'TRIAL\') ≈ 今天 + 7 天', '实际=' + days);
const t99 = plans.getPlan('TRIAL_99');
ok(
  JSON.stringify(t99.access) === JSON.stringify(['labour', 'contract', 'tax']),
  'TRIAL_99 档开放范围 = labour/contract/tax(与试用连续, 能力不倒退)',
  JSON.stringify(t99.access),
);
ok(!t99.access.includes('finance'), 'TRIAL_99 档也不含 finance');
// 源码里的默认值也必须是 7(防止有人只改 env 口径)
const defaultDays = plansSrc.match(/Number\.isFinite\(v\) && v > 0 \? Math\.floor\(v\) : (\d+);/);
ok(!!defaultDays && defaultDays[1] === '7', 'plans.ts 里 trialDays() 的兜底天数仍是 7', defaultDays ? defaultDays[1] : '没匹配到');
// 静态: 两个注册入口的开放范围都走 getPlan('TRIAL').access → 取到的就是上面这同一份
ok(/getPlan\('TRIAL'\)\.access/.test(registerSrc), '注册路由用的是 getPlan(\'TRIAL\').access');
ok(/getPlan\('TRIAL'\)\.access/.test(wechatSrc), '微信登录用的是 getPlan(\'TRIAL\').access');

// ------------------------------------------------------------
// 4. 口令策略模块存在且被服务端引用 (与 password-policy.test.cjs 互补)
// ------------------------------------------------------------
console.log('\n▶ #19 服务端口令策略已接上');
ok(/export function checkPasswordStrength/.test(fs.readFileSync(POLICY_SRC, 'utf8')), '口令策略模块导出 checkPasswordStrength');
ok(
  /checkPasswordStrength\(val\.password\)/.test(registerAndSchema),
  '注册校验对密码调用了口令策略(第三十六版起在 register-schema.ts 里)',
);
ok(
  !/password:\s*z\.string\(\)\.min\(8/.test(registerAndSchema),
  '注册不再只有"≥ 8 位"这一道校验',
);
ok(
  /password:\s*z\.string\(\{\s*required_error/.test(registerAndSchema),
  '密码字段有中文的 required/invalid_type 提示(不能出现英文 "Required")',
);

// ------------------------------------------------------------
// 4b. 第三十六版新增: 注册参数 schema 的**行为**断言 (真跑)
// ------------------------------------------------------------
// ⚠ 为什么必须真跑: 「空串 = 没填」这种规则, 用正则查源码是查不出来的 ——
//   zod 的 optional 只放过 undefined, 空串照样判失败。
//   之前就踩过这个坑: 姓名收进「补充信息(选填)」折叠区后, 不填的人
//   前端发的是空串, 而 schema 写着 min(1) → 不填补充信息就 400。
//   这次把它做成**行为断言**: 不填姓名必须能过校验。
console.log('\n▶ 第三十六版: 注册参数校验行为 (真跑 zod schema)');
{
  // ⚠ 编译目录必须放在**仓库里**(node_modules/.cache/…):
  //   临时目录里没有 node_modules, `require('zod')` 直接 MODULE_NOT_FOUND。
  const dir = path.join(ROOT, 'node_modules', '.cache', 'reg-schema-' + process.pid);
  fs.mkdirSync(dir, { recursive: true });
  const schemaFile = path.join(dir, 'register-schema.js');
  const compiledSchema = ts.transpileModule(schemaSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: 'register-schema.ts',
  }).outputText;
  // schema 模块 import 了 password-policy 与 account-identifier ——
  // 这两个也要一起转译, 否则 require 不到。
  for (const [name, src] of [
    ['password-policy', fs.readFileSync(POLICY_SRC, 'utf8')],
    ['account-identifier', fs.readFileSync(path.join(ROOT, 'src', 'lib', 'account-identifier.ts'), 'utf8')],
  ]) {
    const c = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      fileName: name + '.ts',
    }).outputText;
    fs.writeFileSync(path.join(dir, name + '.js'), c, 'utf8');
  }
  fs.writeFileSync(schemaFile, compiledSchema, 'utf8');
  const S = require(schemaFile);

  const base = {
    accountType: 'personal',
    identifier: '13812345678',
    password: 'Abcd1234!xyz',
    captchaId: 'x',
    captchaAnswer: '1234',
  };

  const noExtra = S.registerSchema.safeParse(base);
  ok(noExtra.success, '不填姓名/公司 → 校验通过(补充信息是选填的)');
  ok(
    noExtra.success && noExtra.data.name === undefined,
    '不填姓名时 name 归一成 undefined(不是空串)',
    noExtra.success ? JSON.stringify(noExtra.data.name) : '解析失败',
  );
  const emptyExtra = S.registerSchema.safeParse({ ...base, name: '', companyName: '' });
  ok(emptyExtra.success, '姓名/公司传空串 → 校验通过(空串 = 没填)');
  const withExtra = S.registerSchema.safeParse({ ...base, name: '张三', companyName: '某公司' });
  ok(
    withExtra.success && withExtra.data.name === '张三' && withExtra.data.companyName === '某公司',
    '填了姓名/公司 → 原样保留',
  );
  const badType = S.registerSchema.safeParse({ ...base, accountType: 'root' });
  ok(!badType.success, '非法账号类型被拒');
  const badId = S.registerSchema.safeParse({ ...base, identifier: '123' });
  ok(!badId.success, '个人档传非法标识被拒');
  const corpWithPhone = S.registerSchema.safeParse({
    ...base,
    accountType: 'corporate',
    identifier: '13812345678',
  });
  ok(!corpWithPhone.success, '法人档传手机号被拒');
  const corpOk = S.registerSchema.safeParse({
    ...base,
    accountType: 'corporate',
    identifier: '91350100M000100Y43',
  });
  ok(corpOk.success, '法人档传统一社会信用代码通过');
  const minor = S.registerSchema.safeParse({
    ...base,
    identifier: '110105200912010025',
  });
  ok(!minor.success, '未成年人身份证号注册被拒(政策页说面向成年人, 代码就得拦)');
  const weak = S.registerSchema.safeParse({ ...base, password: '123456' });
  ok(!weak.success, '弱口令被拒');
  const noCaptcha = S.registerSchema.safeParse({
    accountType: 'personal',
    identifier: '13812345678',
    password: 'Abcd1234!xyz',
  });
  ok(
    !noCaptcha.success &&
      JSON.stringify(noCaptcha.error.flatten().fieldErrors).includes('请输入验证码'),
    '缺验证码时给的是中文提示(不是英文 "Required")',
    noCaptcha.success ? '竟然通过了' : JSON.stringify(noCaptcha.error.flatten().fieldErrors),
  );
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('\n' + pass + ' 通过, ' + fail + ' 失败');
if (fail > 0) {
  console.log('失败项:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
process.exit(0);
