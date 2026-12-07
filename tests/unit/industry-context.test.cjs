#!/usr/bin/env node
// =====================================================
// 行业上下文(跨登录跳转不丢)守卫 (2026-11-27 · 第十四版)
// =====================================================
// 守什么:
//   2026-11-27 行业风险类型化上线后, 用户反馈「6 个行业落地页点进去清单完全一样」。
//   根因**不是**数据库没写数据, 而是**未登录跳转把 query 吃掉了**:
//     落地页 CTA → /dashboard/modules/labour?industry=catering
//     → 未登录 → requireUser() → `redirect('/login')` → 原始 URL 连同 query **全丢**
//     → 登录后落回 /dashboard → 用户从**侧边栏**进模块 → URL 里没有 ?industry=
//     → 回落 user.industryCode(多半 general) → 79 项通用清单 → 6 个行业一模一样。
//
//   修法: 行业上下文按 **query → cookie → 用户资料** 三级回落。
//     cookie 记「最近看过的行业」, 不依赖登录状态、不依赖跳转链路。
//
// 四组检查:
//   1. 载入       —— 编译并载入**真实**的 TS 模块(不是复制文本, 不是打桩)
//   2. 行为守卫   —— resolveIndustryCode 的回落顺序(含「非法值不许顶掉正确值」)
//   3. 反证组     —— 证明「旧写法(只读 URL)」「朴素写法(第一个非空值)」**确实会丢行业**
//   4. 接线守卫   —— 三个消费点真的读了/写了 cookie; 且 cookie 工具**不许** import
//                     'next/headers'(server-only, 打进 client bundle 会直接构建失败)
//
// ⚠⚠⚠ 第 3 组是这个守卫的核心, 也是最容易被写错的地方:
//   一条「纯逻辑写对了」的守卫, 如果旧实现也能过, 那它就是恒绿的假守卫。
//   所以这里**显式构造两种旧实现**, 断言它们在新场景下**必须失败**。
//   (沿用第 97 条那条教训: 反证没配 = 这条守卫是恒绿的。)
//
// ⚠ 第 4 组沿用第 93/95 条那条「纯逻辑 ≠ 有人调用」的纪律:
//   这次上一轮就栽在这上面 —— 行业项、筛选、分区全都写对了,
//   但**行业上下文根本没传到**, 于是功能等于没上线。
//
// 用法: node tests/unit/industry-context.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-industry-context-test-' + process.pid);

let passed = 0;
let failed = 0;
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------
// 静态检查前必须剥注释 —— 否则注释里提到的函数名会被当成「真的调用了」
// ⚠ 剥块注释的正则不能用在 shell 脚本上(shell 没有块注释, /* 是路径通配符)
//   这里只处理 .ts/.tsx, 安全。
// ------------------------------------------------------------
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

function readSrc(rel) {
  return stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

// ============================================================
// 1. 编译 + 载入真实模块
// ============================================================
console.log('▶ 1 载入: 编译真实的 TS 模块并 require');
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const OUT = path.join(WORK, 'out');
const FILES = ['src/lib/industry-codes.ts', 'src/lib/industry-cookie.ts'];

let M = null;
try {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir',
      OUT,
      '--rootDir',
      path.join(ROOT, 'src'),
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--lib',
      'es2020,dom',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
      ...FILES.map((f) => path.join(ROOT, f)),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  M = {
    codes: require(path.join(OUT, 'lib/industry-codes.js')),
    cookie: require(path.join(OUT, 'lib/industry-cookie.js')),
  };
  ok('编译并载入 2 个模块', FILES.length + ' 个文件');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}

if (!M) {
  console.log('');
  console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
  process.exit(1);
}

const resolve = M.codes.resolveIndustryCode;

// ============================================================
// 2. 行为守卫: 回落顺序
// ============================================================
console.log('');
console.log('▶ 2 行为守卫: resolveIndustryCode 的回落顺序');

const BEHAVIOR_CASES = [
  {
    name: 'query 优先(query=retail, cookie=catering, profile=tech)',
    input: { query: 'retail', cookie: 'catering', profile: 'tech' },
    expect: 'retail',
    why: 'URL 上写着的行业是最明确的意图, 必须压过 cookie 与资料',
  },
  {
    name: 'query 缺失时用 cookie(query=null, cookie=catering)',
    input: { query: null, cookie: 'catering', profile: 'tech' },
    expect: 'catering',
    why: '★ 这条就是本次线上故障的场景: 未登录跳转丢了 query, cookie 把它接住',
  },
  {
    name: 'query 与 cookie 都缺时用用户资料(profile=tech)',
    input: { query: null, cookie: null, profile: 'tech' },
    expect: 'tech',
    why: '用户资料里的行业是最后一道兜底',
  },
  {
    name: '三处都没有 → general',
    input: { query: null, cookie: null, profile: null },
    expect: 'general',
    why: '确实不知道行业时才走通用清单',
  },
  {
    name: '非法 query 不许顶掉正确的 cookie(query=abc, cookie=catering)',
    input: { query: 'abc', cookie: 'catering', profile: 'tech' },
    expect: 'catering',
    why: '手改 URL 传个乱码值, 不能把用户正在看的行业顶掉',
  },
  {
    name: '非法 query + 非法 cookie → 用资料(query=xyz, cookie=!!!, profile=tech)',
    input: { query: 'xyz', cookie: '!!!', profile: 'tech' },
    expect: 'tech',
    why: '前两处都认不出来才轮到资料',
  },
  {
    name: "query='general' 视为「未指定」→ 用 cookie(query=general, cookie=retail)",
    input: { query: 'general', cookie: 'retail', profile: 'tech' },
    expect: 'retail',
    why: "'general' 的语义是未指定行业, 不是「用户明确选了通用」",
  },
  {
    name: '历史值 food → catering(query=food)',
    input: { query: 'food', cookie: null, profile: null },
    expect: 'catering',
    why: '存量库里存的是旧名 food, 读取时统一映射, 不刷库',
  },
  {
    name: '历史值 professional → service(query=professional)',
    input: { query: 'professional', cookie: null, profile: null },
    expect: 'service',
    why: '同上, 旧名 professional 映射到 service',
  },
  {
    name: '大小写不敏感(query=CATERING)',
    input: { query: 'CATERING', cookie: null, profile: null },
    expect: 'catering',
    why: '手输的 URL 参数可能带大写',
  },
  {
    name: '空字符串等同于没有(query="")',
    input: { query: '', cookie: 'retail', profile: null },
    expect: 'retail',
    why: '空串不是有效行业, 应当继续往后找',
  },
];

for (const c of BEHAVIOR_CASES) {
  let got;
  try {
    got = resolve(c.input);
    assert.strictEqual(got, c.expect);
    ok(c.name, '→ ' + got + '｜' + c.why);
  } catch (e) {
    bad(c.name, '期望 ' + c.expect + ' 实际 ' + got + '｜' + c.why);
  }
}

// ============================================================
// 3. 反证组: 旧写法确实会丢行业 (否则上面那组守卫是恒绿的假守卫)
// ============================================================
console.log('');
console.log('▶ 3 反证组: 旧实现必须在新场景下失败');

/**
 * 旧实现①: 只读 URL + 资料(就是这次线上跑的那版)
 * ⚠ 没有 cookie 这一级 → 未登录跳转一丢, 行业就没了
 */
function oldResolveNoCookie(input) {
  return M.codes.normalizeIndustryCode(input.query ?? input.profile ?? null);
}

/**
 * 旧实现②: 朴素的「第一个非空值」
 * ⚠ 非法值会把后面正确的值顶掉
 */
function naiveResolveFirstNonEmpty(input) {
  for (const raw of [input.query, input.cookie, input.profile]) {
    if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
      return M.codes.normalizeIndustryCode(raw);
    }
  }
  return 'general';
}

const FALSIFY = [
  {
    name: '反证① 旧实现(无 cookie 回落)在「query 缺失 + cookie 有值」时必须失败',
    impl: oldResolveNoCookie,
    input: { query: null, cookie: 'catering', profile: 'tech' },
    expect: 'catering',
  },
  {
    name: '反证② 朴素实现(第一个非空值)在「query 是乱码」时必须失败',
    impl: naiveResolveFirstNonEmpty,
    input: { query: 'abc', cookie: 'catering', profile: 'tech' },
    expect: 'catering',
  },
  {
    name: '反证③ 旧实现(无 cookie 回落)在「只有 cookie」时必须失败',
    impl: oldResolveNoCookie,
    input: { query: null, cookie: 'retail', profile: null },
    expect: 'retail',
  },
];

for (const c of FALSIFY) {
  let caught = false;
  let detail = '';
  try {
    const got = c.impl(c.input);
    assert.strictEqual(got, c.expect);
  } catch (e) {
    caught = true;
    detail = String(e && e.message ? e.message : e).slice(0, 120);
  }
  if (caught) ok(c.name, '旧实现确实失败 → ' + detail.replace(/\s+/g, ' ').slice(0, 90));
  else bad(c.name, '旧实现竟然通过了 → 这条守卫恒绿, 白写');
}

// ============================================================
// 4. cookie 工具行为
// ============================================================
console.log('');
console.log('▶ 4 cookie 工具行为(读写往返)');

function withDocument(fake, fn) {
  const had = 'document' in globalThis;
  const prev = globalThis.document;
  globalThis.document = fake;
  try {
    return fn();
  } finally {
    if (had) globalThis.document = prev;
    else delete globalThis.document;
  }
}

try {
  const roundTrip = withDocument({ cookie: '' }, () => {
    M.cookie.writeIndustryCookie('catering');
    return M.cookie.readIndustryCookie();
  });
  assert.strictEqual(roundTrip, 'catering');
  ok('写进去再读出来一致', '→ ' + roundTrip);
} catch (e) {
  bad('cookie 读写往返', (e && e.message ? e.message : String(e)).slice(0, 160));
}

try {
  const missing = withDocument({ cookie: '' }, () => M.cookie.readIndustryCookie());
  assert.strictEqual(missing, null);
  ok('没有 cookie 时返回 null(而不是 undefined/空串)');
} catch (e) {
  bad('空 cookie 返回 null', (e && e.message ? e.message : String(e)).slice(0, 160));
}

try {
  const other = withDocument({ cookie: 'foo=bar; zq_industry=retail; baz=1' }, () =>
    M.cookie.readIndustryCookie(),
  );
  assert.strictEqual(other, 'retail');
  ok('多个 cookie 时能挑出自己那一个');
} catch (e) {
  bad('多 cookie 场景', (e && e.message ? e.message : String(e)).slice(0, 160));
}

try {
  const ssr = withDocument(undefined, () => M.cookie.readIndustryCookie());
  assert.strictEqual(ssr, null);
  ok('服务端没有 document 时返回 null(不抛异常)');
} catch (e) {
  bad('SSR 无 document', (e && e.message ? e.message : String(e)).slice(0, 160));
}

try {
  const empty = withDocument({ cookie: '' }, () => {
    M.cookie.writeIndustryCookie('   ');
    return M.cookie.readIndustryCookie();
  });
  assert.strictEqual(empty, null);
  ok('写入空白值等于不写(不产生脏 cookie)');
} catch (e) {
  bad('空白值不写', (e && e.message ? e.message : String(e)).slice(0, 160));
}

// ============================================================
// 5. 接线守卫: 三个消费点真的读了/写了 cookie
// ============================================================
console.log('');
console.log('▶ 5 接线守卫: 消费点真的接上了');

const FILES_SRC = {
  modulesPage: 'src/app/(dashboard)/dashboard/modules/[slug]/page.tsx',
  form: 'src/components/modules/NewAuditForm.tsx',
  console: 'src/components/modules/IndustryConsole.tsx',
  cta: 'src/components/marketing/IndustryModuleCta.tsx',
  landing: 'src/app/(marketing)/industries/[slug]/page.tsx',
  cookieLib: 'src/lib/industry-cookie.ts',
};

/**
 * 接线检查 —— 返回问题清单(空 = 全部接上)
 * ⚠ 抽成函数, 是为了能做反证: 对「改坏的副本」必须能报出问题。
 *
 * ⚠⚠⚠ 2026-12-07 第三十五版: 「读 cookie / 解析行业」的责任点搬了家。
 *   以前是**审核表单**自己在 useEffect 里读 cookie + 解析行业,
 *   现在改成: **模块页(服务端)** 统一解析(query → cookie → 资料)后下发,
 *   客户端容器(IndustryConsole)持有 state, 表单是**受控**的。
 *   → 原因: 表单自己解析 = 「模块页」与「表单」两个行业真相各说各话,
 *     线上就是这么出了「选不同行业、专属审核点数字不变」的故障。
 *   ⚠ 所以这里的判据也必须跟着搬 —— 但**判据的强度不许降低**:
 *     仍然要求「行业从 query/cookie 一路传到底」这件事被机械地钉住。
 */
function wiringProblems(src) {
  const problems = [];
  const need = [
    ['modulesPage', 'resolveIndustryCode', '模块页要用统一的回落函数'],
    ['modulesPage', 'INDUSTRY_COOKIE_NAME', '模块页要读行业 cookie'],
    ['modulesPage', 'cookies(', '模块页要从 next/headers 取 cookie'],
    // ⚠ 行业上下文的传递链: 服务端算好 → 客户端容器持有 → 表单受控
    ['modulesPage', 'initialIndustryCode', '服务端算出的行业要下发到客户端容器'],
    ['console', 'initialIndustryCode', '客户端容器要接住服务端下发的行业'],
    ['console', 'writeIndustryCookie', '换行业时要写行业 cookie(下次进来还记得)'],
    ['form', 'onIndustryChange', '表单要把行业变更上报父组件(行业只有一份真相)'],
    ['cta', 'writeIndustryCookie', '落地页 CTA 点击时要写行业 cookie'],
    ['landing', 'IndustryModuleCta', '落地页要用会写 cookie 的 CTA 组件'],
  ];
  for (const [file, token, why] of need) {
    if (!src[file]) {
      problems.push(file + ' 文件读不到');
      continue;
    }
    if (!src[file].includes(token)) {
      problems.push(file + ' 缺 ' + token + '(' + why + ')');
    }
  }
  // ⚠ cookie 工具是**客户端**用的, 一旦 import 'next/headers' 就会把
  //   server-only 模块打进 client bundle → next build 直接失败。
  if (src.cookieLib && /next\/headers/.test(src.cookieLib)) {
    problems.push('industry-cookie.ts 不得 import next/headers(server-only, 会打爆 client bundle)');
  }
  // ⚠ 落地页的 href 仍然必须带 ?industry= —— cookie 只是兜底, 正路不能拆
  if (src.landing && !/industry=\$\{|industry=\$/.test(src.landing)) {
    problems.push('落地页的 moduleHref 必须继续带 ?industry=(cookie 只是兜底, 正路不能拆)');
  }
  // ⚠⚠⚠ 2026-12-07 第三十五版: 表单**不许**自己再解析一次行业。
  //   表单自己读 cookie/URL = 模块页与表单两个「行业」真相 →
  //   线上「选不同行业、专属审核点数字不变」的故障就是这么来的。
  //   → 这里钉死: 解析只能发生在服务端模块页一处。
  if (src.form && /(readIndustryCookie|resolveIndustryCode)/.test(src.form)) {
    problems.push('审核表单不得自己解析行业(必须由父组件下发, 否则出现两个真相)');
  }
  return problems;
}

let realSrc = {};
let readErr = null;
try {
  for (const [key, rel] of Object.entries(FILES_SRC)) {
    realSrc[key] = readSrc(rel);
  }
  ok('读取 6 个消费点源码');
} catch (e) {
  readErr = e;
  bad('读取源码失败', (e && e.message ? e.message : String(e)).slice(0, 200));
}

if (!readErr) {
  const problems = wiringProblems(realSrc);
  if (problems.length === 0) {
    ok('6 个消费点全部接上(模块页/客户端容器/表单/CTA/落地页/cookie 工具)');
  } else {
    bad('接线有问题', problems.join('; '));
  }

  // 反证④: 把接线改坏, 检查必须报出问题
  // ⚠⚠⚠ 2026-12-07 第三十五版: 变异锚点跟着新的责任点改了。
  //   原来改的是表单里的 readIndustryCookie —— 现在表单不再自己解析行业,
  //   那个 token 已经不在表单里, 变异会变成空操作(反证会假绿)。
  //   → 现在改三处真实存在的连线:
  //     · 服务端不下发行业(initialIndustryCode)
  //     · 客户端容器不写 cookie(writeIndustryCookie)
  //     · 表单不再上报变更(onIndustryChange)
  const broken = { ...realSrc };
  broken.modulesPage = realSrc.modulesPage
    .replace(/INDUSTRY_COOKIE_NAME/g, 'SOME_OTHER_NAME')
    .replace(/cookies\(/g, 'nothing(')
    .replace(/initialIndustryCode/g, 'noIndustryAtAll');
  broken.console = realSrc.console
    .replace(/writeIndustryCookie/g, 'nothingAtAll')
    .replace(/initialIndustryCode/g, 'noIndustryAtAll');
  broken.form = realSrc.form.replace(/onIndustryChange/g, 'nothingAtAll');
  const brokenProblems = wiringProblems(broken);
  if (brokenProblems.length >= 3 && brokenProblems.some((p) => p.includes('onIndustryChange'))) {
    ok('反证④ 改坏接线后必须报出问题', brokenProblems.length + ' 条: ' + brokenProblems[0]);
  } else {
    bad('反证④ 改坏接线居然没报红', '只报了 ' + brokenProblems.length + ' 条 → 这条接线守卫是恒绿的');
  }

  // 反证④b: 表单又自己解析行业 → 必须被拦下(两个真相的根源)
  {
    const twoTruths = { ...realSrc };
    twoTruths.form = realSrc.form + '\nconst _again = readIndustryCookie();\n';
    const p = wiringProblems(twoTruths);
    if (p.some((x) => x.includes('表单不得自己解析行业'))) {
      ok('反证④b 表单自己再解析行业 → 必须被拦下');
    } else {
      bad('反证④b 失效', '表单另存一份行业后没被拦下 → 这条守卫恒绿');
    }
  }

  // 反证⑤: cookie 工具 import next/headers 必须被拦下
  const serverOnly = { ...realSrc };
  serverOnly.cookieLib = realSrc.cookieLib + "\nimport { cookies } from 'next/headers';\n";
  const serverOnlyProblems = wiringProblems(serverOnly);
  if (serverOnlyProblems.some((p) => p.includes('next/headers'))) {
    ok('反证⑤ cookie 工具 import next/headers 必须被拦下');
  } else {
    bad('反证⑤ import next/headers 没被拦下', '这条守卫恒绿');
  }

  // 反证⑥: 落地页 href 去掉 ?industry= 必须被拦下
  const noQuery = { ...realSrc };
  noQuery.landing = realSrc.landing.replace(/industry=\$\{[^}]*\}/g, '');
  const noQueryProblems = wiringProblems(noQuery);
  if (noQueryProblems.some((p) => p.includes('?industry='))) {
    ok('反证⑥ 落地页 href 去掉 ?industry= 必须被拦下');
  } else {
    bad('反证⑥ 去掉 ?industry= 没被拦下', '这条守卫恒绿');
  }
}

// ============================================================
console.log('');
console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
if (failed > 0) {
  console.log('❌ 行业上下文守卫未通过');
  process.exit(1);
}
console.log('✅ 行业上下文守卫全部通过');
process.exit(0);
