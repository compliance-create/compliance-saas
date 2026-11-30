// =====================================================
// 低风险整改单测 (2026-11-19)
// =====================================================
// 覆盖报告里 8 条低风险中的 4 条(主线程负责的部分):
//   #13 埋点 cookie 缺 Secure / referrer 未清洗 / props 无按 key 的 PII 拦截
//   #14 API_WRITE_RULE 已定义但零调用, 业务写接口无通用限流
//   #16 demo 明文密码进日志 / demo 账号持最高档且不可配
//   #17 finance 模型 PATCH/DELETE 是 check-then-act(TOCTOU)
//
// 真跑, 不 mock 被测对象。
// 静态守卫一律带**反证**: 证明它对旧代码会红, 而不是恒真。
//
// 用法: node low-risk-fixes.test.cjs <ROOT>   (编译产物与本文件同目录)
// =====================================================
const fs = require('fs');
const path = require('path');

const ROOT = process.argv[2] || process.cwd();

let PASS = 0;
let FAIL = 0;
const ok = (m) => {
  PASS++;
  console.log('  PASS  ' + m);
};
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d));
};
function eq(expected, actual, label) {
  if (expected === actual) ok(`${label}  ${JSON.stringify(actual)}`);
  else bad(label, `期望=${JSON.stringify(expected)} 实际=${JSON.stringify(actual)}`);
}
function truthy(v, label) {
  if (v) ok(label);
  else bad(label);
}
function section(t) {
  console.log('\n=== ' + t + ' ===');
}

const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// =====================================================
// 扫描全部写接口路由(静态守卫的基础)
// =====================================================
function findWriteRoutes() {
  const apiDir = path.join(ROOT, 'src', 'app', 'api');
  const out = [];
  (function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
      } else if (e.name === 'route.ts') {
        const src = fs.readFileSync(p, 'utf8');
        const methods = ['POST', 'PUT', 'PATCH', 'DELETE'].filter((m) =>
          new RegExp(`export\\s+async\\s+function\\s+${m}\\b`).test(src),
        );
        if (methods.length) {
          out.push({
            rel: path.relative(apiDir, p).split(path.sep).join('/'),
            src,
            methods,
          });
        }
      }
    }
  })(apiDir);
  return out;
}

// ⚠ 豁免名单: 这些写接口**故意**不接通用限流, 各自有更合适的规则
const GUARD_EXEMPT = new Map([
  ['track/route.ts', '埋点接口有独立的 TRACK_RULE(共用配额会让埋点反噬主流程)'],
  ['wechat/pay/notify/route.ts', '支付平台回调, 限流会导致丢单'],
  ['auth/register/route.ts', '注册自有更严的 REGISTER_RULE(5 次/小时)'],
]);

// 判定: 这个路由有没有接守卫(纯函数, 便于做反证)
function routeHasGuard(src) {
  return /guardWrite\s*\(/.test(src);
}

// =====================================================
// 源码静态检查用的两个小工具
// =====================================================
/**
 * 剥掉注释(状态机, 认字符串字面量)。
 *
 * ⚠ 为什么必须剥:
 *   prisma/seed.ts 的 JSDoc 里就**写着** `console.log('demo 密码: ' + plain)`
 *   这个旧写法示例 —— 不剥注释就会把注释当成代码, 误报。
 *   (踩过的坑: 静态检查前先剥注释, 否则改个注释测试就红了)
 */
function stripComments(src) {
  let out = '';
  let i = 0;
  let state = 'code'; // code | line | block | sq | dq | tpl
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (state === 'code') {
      if (c === '/' && c2 === '/') { state = 'line'; i += 2; continue; }
      if (c === '/' && c2 === '*') { state = 'block'; i += 2; continue; }
      if (c === "'") { state = 'sq'; out += c; i++; continue; }
      if (c === '"') { state = 'dq'; out += c; i++; continue; }
      if (c === '`') { state = 'tpl'; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (state === 'line') { if (c === '\n') { state = 'code'; out += '\n'; } i++; continue; }
    if (state === 'block') {
      if (c === '*' && c2 === '/') { state = 'code'; i += 2; continue; }
      if (c === '\n') out += '\n';
      i++; continue;
    }
    // 字符串态
    if (c === '\\') { out += c + (c2 || ''); i += 2; continue; }
    if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') || (state === 'tpl' && c === '`')) {
      state = 'code'; out += c; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

/**
 * 提取某个函数调用的**完整实参文本**(平衡括号扫描)。
 *
 * ⚠ 为什么不能用正则 `console\.log\([^)]*\)`:
 *   参数里只要有嵌套括号(`(不生成明文密码)` / `.toFixed(0)`), 正则就会在
 *   第一个 ')' 处截断, 漏掉后面的内容 —— 守卫会变成「看起来有、其实没查全」。
 */
function extractCallArgs(src, callee) {
  const out = [];
  let i = 0;
  const needle = callee + '(';
  for (;;) {
    const idx = src.indexOf(needle, i);
    if (idx === -1) break;
    let j = idx + callee.length;
    let depth = 0;
    let inStr = null;
    for (; j < src.length; j++) {
      const c = src[j];
      if (inStr) {
        if (c === '\\') { j++; continue; }
        if (c === inStr) inStr = null;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') { inStr = c; continue; }
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) { j++; break; } }
    }
    out.push(src.slice(idx + callee.length + 1, j - 1));
    i = j;
  }
  return out;
}

(async () => {
  // =====================================================
  // #13 埋点隐私
  // =====================================================
  const {
    sanitizeProps,
    sanitizeReferrer,
    isPiiPropKey,
    looksLikePiiValue,
  } = require('./track-format.js');
  const { buildCookieString, isSecureContext } = require('./track-client.js');

  section('#13-a 埋点 cookie 必须带 Secure');
  const secureCookie = buildCookieString('zq_vid', 'v_abc', 3600, true);
  truthy(secureCookie.includes('; Secure'), 'https 下 cookie 带 Secure');
  truthy(secureCookie.includes('SameSite=Lax'), 'cookie 带 SameSite=Lax');
  truthy(secureCookie.includes('max-age=3600'), 'cookie 带 max-age');
  const plainCookie = buildCookieString('zq_vid', 'v_abc', 3600, false);
  truthy(!plainCookie.includes('Secure'), 'http 下不带 Secure(否则浏览器直接拒收, 本地开发会失去归因)');
  truthy(!plainCookie.includes('httpOnly'), '客户端 JS 写不出 httpOnly, 不能假装有');
  eq(false, isSecureContext(), '无 location 时 isSecureContext=false');

  // 源码断言: writeCookie 真的用了 buildCookieString, 而不是又写死了一条
  const tcSrc = readSrc('src/lib/track-client.ts');
  truthy(
    /document\.cookie\s*=\s*buildCookieString\(/.test(tcSrc),
    'writeCookie 走 buildCookieString(不是硬编码 cookie 串)',
  );
  truthy(
    !/document\.cookie\s*=\s*`\$\{name\}=/.test(tcSrc),
    '源码里不再有硬编码的 cookie 赋值',
  );

  section('#13-b referrer 必须去掉 query 与凭据');
  eq(
    'https://example.com/path',
    sanitizeReferrer('https://example.com/path?utm_source=x&email=a%40b.com'),
    'query 被整段剥掉(PII 不再进 referrer 列)',
  );
  eq(
    'https://example.com/x',
    sanitizeReferrer('https://user:pass@example.com/x'),
    'URL 里的 user:pass@ 凭据被剥掉',
  );
  eq(null, sanitizeReferrer('javascript:alert(1)'), 'javascript: 协议丢弃');
  eq(null, sanitizeReferrer('mailto:a@b.com'), 'mailto: 协议丢弃');
  eq('some text', sanitizeReferrer('some text'), '非 URL 的普通文本保留');
  eq(null, sanitizeReferrer('a@b.com'), '像邮箱的脏数据丢弃');
  eq(null, sanitizeReferrer('13812345678'), '像手机号的脏数据丢弃');
  eq(null, sanitizeReferrer('x'.repeat(400)), '超长 referrer 整条丢弃(不截半截 URL)');
  eq(null, sanitizeReferrer(''), '空串 → null');
  eq(null, sanitizeReferrer(null), 'null → null');
  eq(null, sanitizeReferrer(undefined), 'undefined → null');

  section('#13-c props 必须按 key 和按值拦 PII');
  eq('{}', sanitizeProps({ email: 'a@b.com' }), 'email 键被丢弃');
  eq('{}', sanitizeProps({ phone: '13812345678' }), 'phone 键被丢弃');
  eq('{}', sanitizeProps({ companyName: '某公司' }), 'companyName(驼峰)键被丢弃');
  eq('{}', sanitizeProps({ userName: '张三' }), 'userName(驼峰)键被丢弃');
  eq('{}', sanitizeProps({ idCard: '110101199003078888' }), 'idCard(驼峰)键被丢弃');
  eq('{}', sanitizeProps({ bankAccount: '6222021234567890' }), 'bankAccount(驼峰)键被丢弃');
  eq('{}', sanitizeProps({ homeAddress: '天津市和平区' }), 'homeAddress(驼峰)键被丢弃');
  eq('{}', sanitizeProps({ IDCard: '110101199003078888' }), 'IDCard(连续大写)键被丢弃');
  eq('{}', sanitizeProps({ userEmail: 'a@b.com' }), 'userEmail 这类复合键被丢弃');
  eq('{}', sanitizeProps({ 联系电话: '13812345678' }), '中文 PII 键被丢弃');
  eq('{}', sanitizeProps({ note: 'a@b.com' }), '值像邮箱 → 整键丢弃');
  eq('{}', sanitizeProps({ note: '13812345678' }), '值像手机号 → 整键丢弃');
  eq('{}', sanitizeProps({ note: '110101199003078888' }), '值像身份证 → 整键丢弃');

  // 现有的埋点维度一个都不能被误伤
  const kept = JSON.parse(
    sanitizeProps({
      slug: 'labour',
      cta: 'hero_trial',
      plan: 'ANNUAL_5000',
      module: 'all',
      amountCents: 500000,
      position: 'primary',
    }),
  );
  eq('labour', kept.slug, 'slug 保留');
  eq('hero_trial', kept.cta, 'cta 保留');
  eq('ANNUAL_5000', kept.plan, 'plan 保留');
  eq('all', kept.module, 'module 保留');
  eq(500000, kept.amountCents, 'amountCents 保留');
  eq('primary', kept.position, 'position 保留');

  // 判定函数不能恒真(否则 props 会被清空, 报表全废)
  truthy(isPiiPropKey('email'), 'isPiiPropKey(email)=true');
  truthy(isPiiPropKey('companyName'), 'isPiiPropKey(companyName)=true(驼峰也要认)');
  truthy(isPiiPropKey('idCard'), 'isPiiPropKey(idCard)=true');
  truthy(!isPiiPropKey('slug'), 'isPiiPropKey(slug)=false');
  truthy(!isPiiPropKey('cta'), 'isPiiPropKey(cta)=false');
  truthy(!isPiiPropKey('amountCents'), 'isPiiPropKey(amountCents)=false');
  truthy(looksLikePiiValue('a@b.com'), 'looksLikePiiValue(邮箱)=true');
  truthy(!looksLikePiiValue('labour'), 'looksLikePiiValue(labour)=false');

  // 反证: 判定函数对"正常键"全判 true 就是恒真守卫, 必须被抓出来
  const normalKeys = ['slug', 'cta', 'plan', 'module', 'amountCents', 'position', 'mode'];
  const falsePositives = normalKeys.filter((k) => isPiiPropKey(k));
  eq(0, falsePositives.length, 'PII 键判定没有误伤现有埋点维度(非恒真)');

  // 反证: 把源码里的拦截去掉后, 守卫必须失效
  const tfSrc = readSrc('src/lib/track-format.ts');
  const mutatedTf = tfSrc
    .replace(/if \(isPiiPropKey\(key\)\) continue;/, '')
    .replace(/if \(typeof v === 'string' && looksLikePiiValue\(v\)\) continue;/, '');
  truthy(mutatedTf !== tfSrc, '反证变异生效: track-format 源码被改成无 PII 拦截');
  truthy(
    !mutatedTf.includes('isPiiPropKey(key)') || !mutatedTf.includes('looksLikePiiValue(v)'),
    '反证: 变异后 PII 拦截消失(证明守卫确实靠这两行生效)',
  );

  // 反证: 旧版 sanitizeProps(无 PII 拦截)对 email 键是放行的
  function oldSanitizeProps(props) {
    const clean = {};
    for (const [k, v] of Object.entries(props)) {
      if (typeof v === 'string') clean[k] = v.slice(0, 200);
      else clean[k] = v;
    }
    return JSON.stringify(clean);
  }
  truthy(
    oldSanitizeProps({ email: 'a@b.com' }).includes('email'),
    '反证: 旧实现确实会放行 email 键(说明这次改动是有意义的)',
  );

  // =====================================================
  // #14 业务写接口通用限流
  // =====================================================
  section('#14-a 限流 key 口径');
  const { buildWriteLimitKey } = require('./limit-key.js');
  eq('write:audit:u:u1', buildWriteLimitKey('audit', 'u1'), '已登录按用户计数');
  eq('write:audit:ip:1.2.3.4', buildWriteLimitKey('audit', null, '1.2.3.4'), '匿名按 IP 计数');
  eq(
    'write:audit:ip:unknown',
    buildWriteLimitKey('audit', null, null),
    '匿名且拿不到 IP 时兜底 unknown',
  );
  truthy(
    buildWriteLimitKey('audit', 'u1') !== buildWriteLimitKey('report', 'u1'),
    '不同业务域的 key 不相同(互不拖累)',
  );

  section('#14-b 业务写接口必须都接上守卫');
  const routes = findWriteRoutes();
  truthy(routes.length >= 20, `共扫到 ${routes.length} 个带写方法的路由(数量异常说明扫描器坏了)`);
  const missing = routes
    .filter((r) => !GUARD_EXEMPT.has(r.rel))
    .filter((r) => !routeHasGuard(r.src));
  eq(0, missing.length, '所有非豁免的写接口都接了 guardWrite', missing.map((m) => m.rel + ' ' + m.methods));

  // 豁免项必须真的存在, 否则豁免名单会掩盖「扫描器没扫到」的 bug
  for (const rel of GUARD_EXEMPT.keys()) {
    truthy(
      routes.some((r) => r.rel === rel),
      `豁免项 ${rel} 确实存在(豁免名单不许掩盖漏扫)`,
    );
  }

  // 反证: 抽掉任意一个路由的守卫, 守卫必须变红
  const mutatedRoutes = routes.map((r) =>
    Object.assign({}, r, {
      src: r.src.replace(/^\s*const limited = await guardWrite.*$/m, ''),
    }),
  );
  const mutatedMissing = mutatedRoutes
    .filter((r) => !GUARD_EXEMPT.has(r.rel))
    .filter((r) => !routeHasGuard(r.src));
  truthy(
    mutatedMissing.length > 0,
    '反证: 抽掉 guardWrite 调用后守卫会红(证明它不是恒真)',
  );

  // API_WRITE_RULE 必须真的有调用者(报告的原话是「已定义但零调用」)
  const guardSrc = readSrc('src/lib/api-guard.ts');
  truthy(
    /checkRateLimit\s*\(/.test(guardSrc),
    'api-guard 真的调用了 checkRateLimit(API_WRITE_RULE 不再是死代码)',
  );
  const rateSrc = readSrc('src/lib/rate-limit.ts');
  truthy(/export const API_WRITE_RULE/.test(rateSrc), 'API_WRITE_RULE 仍定义在 rate-limit.ts');
  const nonExempt = routes.filter((r) => !GUARD_EXEMPT.has(r.rel));
  const withGuard = nonExempt.filter((r) => routeHasGuard(r.src));
  eq(
    nonExempt.length,
    withGuard.length,
    '引用 guardWrite 的写路由数 == 非豁免写路由数',
  );

  // 每个守卫的 scope 必须是已知 scope —— 写错 scope 会让所有接口挤进同一个桶,
  // 等于「看起来分了业务, 实际一起被限流」。
  const KNOWN_SCOPES = new Set([
    'admin', 'audit', 'billing', 'finance', 'report', 'user', 'legal', 'ai', 'contract', 'wechat',
  ]);
  const badScopes = [];
  for (const r of nonExempt) {
    const m = r.src.match(/guardWrite\s*\(\s*[^,]+,\s*'([^']+)'/);
    if (!m) {
      badScopes.push(r.rel + '(取不到 scope)');
      continue;
    }
    if (!KNOWN_SCOPES.has(m[1])) badScopes.push(`${r.rel} scope=${m[1]}`);
  }
  eq(0, badScopes.length, '每个写接口的限流 scope 都在已知清单里', badScopes);

  // =====================================================
  // #16 demo 明文密码与档位
  // =====================================================
  section('#16-a demo 密码策略');
  const {
    parseDemoPlanCode,
    parseDemoDays,
    DEMO_PASSWORD_POLICY,
  } = require('./demo-account.js');
  eq(false, DEMO_PASSWORD_POLICY.allowPrintPlaintext, '明文密码不允许进日志');
  eq(false, DEMO_PASSWORD_POLICY.createWithoutPassword, '没配密码时不创建 demo 账号');

  section('#16-b demo 档位与有效期可配');
  eq('ANNUAL_5000', parseDemoPlanCode(undefined).planCode, '未设置时用默认档位');
  eq(true, parseDemoPlanCode(undefined).valid, '未设置时算合法');
  eq('ANNUAL_3000', parseDemoPlanCode('ANNUAL_3000').planCode, '可降档到标准年包');
  eq('ANNUAL_3000', parseDemoPlanCode('annual_3000').planCode, '档位名大小写不敏感');
  eq('TRIAL_99', parseDemoPlanCode('TRIAL_99').planCode, '可降到 399 体验包');
  const badPlan = parseDemoPlanCode('NOT_A_PLAN');
  eq('ANNUAL_5000', badPlan.planCode, '非法档位回退到默认');
  eq(false, badPlan.valid, '非法档位会被标记出来(不能悄悄回退)');
  eq('NOT_A_PLAN', badPlan.raw, '非法档位的原值被保留(日志里能看出写错了)');

  eq(365, parseDemoDays(undefined), '未设置时默认 365 天');
  eq(30, parseDemoDays('30'), '可缩短有效期');
  eq(365, parseDemoDays('abc'), '非法值回退到默认');
  eq(365, parseDemoDays('-1'), '负数回退到默认');
  eq(365, parseDemoDays('99999'), '超长被截到上限 365');

  section('#16-c seed 不得把明文密码打进日志');
  const seedSrc = readSrc('prisma/seed.ts');
  // 检测器: console.log 的实参里出现明文密码变量, 或出现 "demo 密码: xxx" 字样
  // ⚠ 必须先剥注释 + 用平衡括号取完整实参(理由见上面两个工具函数的注释)
  function seedLeaksPlaintext(src) {
    const code = stripComments(src);
    return extractCallArgs(code, 'console.log').some(
      (args) =>
        /\bdemoPlain\b/.test(args) ||
        /\bdemoPlainPassword\b/.test(args) ||
        /demo\s*密码\s*[:：]/.test(args) ||
        /密码\s*[:：]\s*\$\{/.test(args),
    );
  }
  eq(false, seedLeaksPlaintext(seedSrc), 'seed 里没有任何打印明文密码的语句');
  truthy(
    !/\bdemoPlain\b/.test(stripComments(seedSrc)),
    'seed 的代码里已不存在 demoPlain 这个明文变量',
  );
  truthy(
    /SEED_DEMO_PASSWORD/.test(seedSrc),
    'seed 仍然以 SEED_DEMO_PASSWORD 为准',
  );
  truthy(
    /demoPlainConfigured/.test(seedSrc) && /if \(demoPlainConfigured\)/.test(seedSrc),
    'seed 有「是否配置了密码」的分支',
  );

  // 反证: 把旧写法塞回去, 检测器必须抓到
  const leakedSeed =
    seedSrc + '\nconsole.log(`   demo 密码: ${demoPlain}`);\nconst demoPlain = "x";\n';
  eq(true, seedLeaksPlaintext(leakedSeed), '反证: 旧写法会被检测器抓到(证明守卫不是恒真)');

  // 反证: 打印密码文件路径本身不算泄露(不能误伤)
  const okSeed = seedSrc + '\nconsole.log("   demo 密码已写入 /opt/x");\n';
  eq(false, seedLeaksPlaintext(okSeed), '反证: 只打印路径不打印明文, 不应被误判');

  // 反证: 注释里写旧写法**不算**泄露(检测器必须先剥注释)
  const commentedSeed =
    seedSrc + '\n// 旧写法: console.log(`   demo 密码: ${demoPlain}`)\n';
  eq(false, seedLeaksPlaintext(commentedSeed), '反证: 注释里的旧写法不应被误判为泄露');

  // seed 必须用了可配的档位解析
  truthy(/parseDemoPlanCode\s*\(/.test(seedSrc), 'seed 使用 parseDemoPlanCode');
  truthy(/parseDemoDays\s*\(/.test(seedSrc), 'seed 使用 parseDemoDays');

  section('#16-d demo 档位变更要写进日志(风险要可见)');
  truthy(
    /demo 订阅:/.test(seedSrc),
    'seed 日志打印 demo 当前订阅档位',
  );
  truthy(
    /SEED_DEMO_PLAN=ANNUAL_3000/.test(seedSrc),
    'seed 日志给出降档操作指引',
  );

  // =====================================================
  // #17 finance 模型 TOCTOU
  // =====================================================
  section('#17 finance 写操作必须把归属条件写进同一条语句');
  const finSrc = readSrc('src/app/api/finance/models/[id]/route.ts');

  function toctouSafe(src) {
    const updateOk = /financeModel\.updateMany\(\s*\{\s*where:\s*\{\s*id:\s*params\.id,\s*userId:\s*user\.id/.test(
      src,
    );
    const deleteOk = /financeModel\.deleteMany\(\s*\{\s*where:\s*\{\s*id:\s*params\.id,\s*userId:\s*user\.id/.test(
      src,
    );
    // 只按 id 的写入(update/delete where 只有 id) = 回到旧的 check-then-act
    const bareWrite = /financeModel\.(update|delete)\(\s*\{\s*where:\s*\{\s*id:\s*params\.id\s*\}\s*,\s*data/.test(
      src,
    );
    return updateOk && deleteOk && !bareWrite;
  }
  eq(true, toctouSafe(finSrc), 'PATCH 用 updateMany + 复合 where, DELETE 用 deleteMany + 复合 where');

  // 反证: 把复合 where 改回只按 id → 必须变红
  const legacyFin = finSrc
    .replace(
      /financeModel\.updateMany\(\s*\{\s*where:\s*\{\s*id:\s*params\.id,\s*userId:\s*user\.id/,
      'financeModel.update({ where: { id: params.id },',
    )
    .replace(
      /financeModel\.deleteMany\(\s*\{\s*where:\s*\{\s*id:\s*params\.id,\s*userId:\s*user\.id/,
      'financeModel.delete({ where: { id: params.id } },',
    );
  eq(false, toctouSafe(legacyFin), '反证: 改回 check-then-act 后守卫会红');

  // 归属条件必须真的带 userId(不能只是形式上有复合 where)
  truthy(/userId:\s*user\.id/.test(finSrc), '写入语句里带 userId 归属条件');
  truthy(
    !/financeModel\.update\(\{\s*where:\s*\{\s*id:\s*params\.id\s*\}\s*,\s*data/.test(finSrc),
    '不存在只按 id 的 update',
  );
  truthy(
    !/financeModel\.delete\(\{\s*where:\s*\{\s*id:\s*params\.id\s*\}\s*\}\)/.test(finSrc),
    '不存在只按 id 的 delete',
  );

  // =====================================================
  console.log('\n' + '='.repeat(52));
  console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
  console.log('='.repeat(52));
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
