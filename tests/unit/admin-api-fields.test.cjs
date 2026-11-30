// ============================================================
// 后台接口字段最小化 · 守卫单测 (报告 #6 / #11)
// ============================================================
// 测什么:
//   #6 /api/admin/users —— 必须用 Prisma `select` 显式白名单, 且 password / phone /
//      wechatOpenid / wechatUnionid / miniOpenid 都不在白名单里。
//      (旧实现是 include 全量返回, 一次就把 bcrypt 哈希和三个 openid 送出去了)
//   #11 /api/admin/ai-stats —— 返回体里不含任何用户提问原文。
//      (旧实现是 groupBy(content) + content.slice(0, 50))
//      同时后台统计不能因此瘫掉: totals / daily / questionFeatures 都还得在。
//
// 真跑, 不 mock 被测对象:
//   - 静态断言直接读仓库里的真实源码
//   - 行为断言用 TypeScript 编译器 API 把纯函数模块编译成 CJS 后**真的调用**它,
//     喂进带「商业秘密」的假提问, 再检查结果里一个字的原文都找不到
//
// 反证(守卫不能是恒真的):
//   把源码改回旧写法(include 全量 / 截前 50 字 / 直接渲染 q.content)时,
//   同一套守卫必须失败 —— 见文末「反证」段。
//
// 用法: node tests/unit/admin-api-fields.test.cjs [项目根目录]
// ============================================================
const fs = require('fs');
const path = require('path');

const ROOT = process.argv[2] || path.resolve(__dirname, '../..');

const P_USERS_API = path.join(ROOT, 'src', 'app', 'api', 'admin', 'users', 'route.ts');
const P_AISTATS_API = path.join(ROOT, 'src', 'app', 'api', 'admin', 'ai-stats', 'route.ts');
const P_USERS_PAGE = path.join(ROOT, 'src', 'app', '(admin)', 'admin', 'users', 'page.tsx');
const P_AISTATS_PAGE = path.join(ROOT, 'src', 'app', '(admin)', 'admin', 'ai-stats', 'page.tsx');
const P_FEATURES = path.join(ROOT, 'src', 'app', '(admin)', 'admin', 'ai-stats', 'question-features.ts');

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) {
    pass++;
    console.log('  ✓ ' + msg);
  } else {
    fail++;
    failures.push(msg);
    console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : ''));
  }
}
function section(t) {
  console.log('\n▶ ' + t);
}
function readOrFail(p) {
  if (!fs.existsSync(p)) {
    console.error('找不到文件: ' + p);
    process.exit(1);
  }
  return fs.readFileSync(p, 'utf8');
}

// ------------------------------------------------------------
// 源码解析小工具
// ------------------------------------------------------------
function skipString(src, i) {
  const quote = src[i];
  let j = i + 1;
  while (j < src.length) {
    if (src[j] === '\\') {
      j += 2;
      continue;
    }
    if (src[j] === quote) return j + 1;
    j++;
  }
  return j;
}

/** 去掉注释(字符串里的 // 不算注释), 免得注释里提到 password 就误报 */
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = skipString(src, i);
      out += src.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** 从 openIdx 处的 '{'/'['/'(' 开始取一段配平的字面量 */
function extractBalanced(src, openIdx) {
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(src, i);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
      if (depth === 0) return src.slice(openIdx, i + 1);
      i++;
      continue;
    }
    i++;
  }
  return null;
}

/** 对象字面量的顶层字段(嵌套对象里的字段不算) */
function topLevelEntries(literal) {
  const entries = [];
  if (!literal) return entries;
  let depth = 0;
  let i = 1; // 跳过最外层 '{'
  while (i < literal.length - 1) {
    const ch = literal[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(literal, i);
      continue;
    }
    if (ch === '/' && literal[i + 1] === '/') {
      const nl = literal.indexOf('\n', i);
      i = nl === -1 ? literal.length : nl;
      continue;
    }
    if (ch === '/' && literal[i + 1] === '*') {
      const end = literal.indexOf('*/', i + 2);
      i = end === -1 ? literal.length : end + 2;
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
      i++;
      continue;
    }
    if (depth === 0) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(literal.slice(i));
      if (m) {
        const key = m[0];
        let j = i + key.length;
        while (j < literal.length && /\s/.test(literal[j])) j++;
        if (literal[j] === ':') {
          entries.push({ key, pos: j + 1 });
          i = j + 1;
          continue;
        }
        i += key.length;
        continue;
      }
    }
    i++;
  }
  return entries;
}

function topLevelKeys(literal) {
  return topLevelEntries(literal).map((e) => e.key);
}

/** 找到 xxx({...}) 的实参对象字面量 */
function findCallArgs(src, callee) {
  const idx = src.indexOf(callee + '(');
  if (idx === -1) return null;
  const braceIdx = src.indexOf('{', idx);
  if (braceIdx === -1) return null;
  return extractBalanced(src, braceIdx);
}

/** 找到 xxx({...}) 实参字面量在源码中的位置(用于按位置做精确改写) */
function findCallArgsRange(src, callee) {
  const idx = src.indexOf(callee + '(');
  if (idx === -1) return null;
  const braceIdx = src.indexOf('{', idx);
  if (braceIdx === -1) return null;
  const lit = extractBalanced(src, braceIdx);
  if (!lit) return null;
  return { lit, start: braceIdx };
}

/** 把 xxx({...}) 的实参整体换成新的 */
function replaceCallArgs(src, callee, newArgs) {
  const r = findCallArgsRange(src, callee);
  if (!r) return src;
  return src.slice(0, r.start) + newArgs + src.slice(r.start + r.lit.length);
}

/** 往 select 白名单里塞一个字段(模拟「顺手把 password 也返回出去」) */
function addKeyToSelect(src, key) {
  const r = findCallArgsRange(src, 'findMany');
  if (!r) return src;
  const entries = topLevelEntries(r.lit);
  const sel = entries.filter((e) => e.key === 'select')[0];
  let braceIdx = -1;
  if (sel) {
    braceIdx = r.start + r.lit.indexOf('{', sel.pos);
  } else {
    const m = /select\s*:\s*\{/.exec(src);
    if (m) braceIdx = m.index + m[0].length - 1;
  }
  if (braceIdx === -1) return src;
  return src.slice(0, braceIdx + 1) + '\n      ' + key + ': true,' + src.slice(braceIdx + 1);
}

// ------------------------------------------------------------
// 守卫 A: /api/admin/users 必须用 select 白名单
// ------------------------------------------------------------
const FORBIDDEN_USER_FIELDS = ['password', 'phone', 'wechatOpenid', 'wechatUnionid', 'miniOpenid'];
const REQUIRED_USER_FIELDS = ['id', 'email', 'name', 'companyName', 'role', 'createdAt'];

function analyzeUsersRoute(src) {
  const problems = [];
  const code = stripComments(src);
  const args = findCallArgs(code, 'findMany');
  if (!args) {
    problems.push('找不到 prisma.user.findMany({...}) 调用');
    return { pass: false, problems, selectKeys: [] };
  }
  const entries = topLevelEntries(args);
  const topKeys = entries.map((e) => e.key);

  if (topKeys.indexOf('include') !== -1) {
    problems.push('findMany 仍在用 include(include 会把 User 表全部标量字段带出来)');
  }
  if (topKeys.indexOf('select') === -1) {
    problems.push('findMany 没有 select 白名单(等效于全量返回)');
  }

  const selEntry = entries.filter((e) => e.key === 'select')[0];
  let selectKeys = [];
  if (selEntry) {
    const braceIdx = args.indexOf('{', selEntry.pos);
    const lit = braceIdx === -1 ? null : extractBalanced(args, braceIdx);
    selectKeys = topLevelKeys(lit);
  }

  for (const f of FORBIDDEN_USER_FIELDS) {
    if (selectKeys.indexOf(f) !== -1) problems.push('select 白名单里含敏感字段 ' + f);
    if (topKeys.indexOf(f) !== -1) problems.push('findMany 顶层参数含敏感字段 ' + f);
  }
  for (const f of REQUIRED_USER_FIELDS) {
    if (selectKeys.indexOf(f) === -1) {
      problems.push('select 白名单缺字段 ' + f + '(后台用户管理界面要用)');
    }
  }
  if (selectKeys.indexOf('_count') === -1) {
    problems.push('select 白名单缺 _count(界面要显示订阅数/审核数)');
  }

  return { pass: problems.length === 0, problems, selectKeys };
}

// ------------------------------------------------------------
// 守卫 B: /api/admin/ai-stats 不得回传用户提问原文
// ------------------------------------------------------------
const CONTENTY = /content|question|text|prompt|snippet|excerpt|preview/i;
const OUTPUT_CONTENT_KEYS = [
  'question',
  'questions',
  'content',
  'contents',
  'text',
  'raw',
  'snippet',
  'preview',
  'excerpt',
];

function analyzeNoRawQuestion(src) {
  const problems = [];
  const code = stripComments(src);

  // (1) 对内容做截断(旧实现: q.content.slice(0, 50))
  const truncRe = /([A-Za-z_$][A-Za-z0-9_$]*(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)*(?:\s*\[[^\]]*\])*)\s*\.\s*(slice|substring|substr)\s*\(/g;
  let m;
  while ((m = truncRe.exec(code)) !== null) {
    if (CONTENTY.test(m[1])) {
      problems.push('把内容截断后回传: ' + m[1] + '.' + m[2] + '(...)');
    }
  }

  // (2) groupBy 按原文分组(旧实现: by: ['content'])
  const byRe = /by\s*:\s*\[([^\]]*)\]/g;
  while ((m = byRe.exec(code)) !== null) {
    if (/content|question|text/i.test(m[1])) {
      problems.push('groupBy 仍按原文分组: by: [' + m[1].trim() + ']');
    }
  }

  // (3) 输出里出现内容类字段名(Prisma 的 `content: true` 是选字段, 不算)
  const keyRe = new RegExp(
    '(^|[{,\\s])(' + OUTPUT_CONTENT_KEYS.join('|') + ')\\s*:\\s*([^\\n,}]*)',
    'gm',
  );
  while ((m = keyRe.exec(code)) !== null) {
    const value = (m[3] || '').trim();
    if (/^true\b/.test(value)) continue;
    problems.push('输出里出现内容类字段: ' + m[2] + ': ' + value);
  }

  // (4) 直接读原文 .content —— 只允许作为 summarizeQuestionFeatures 的实参
  const callRanges = [];
  let searchFrom = 0;
  for (;;) {
    const idx = code.indexOf('summarizeQuestionFeatures', searchFrom);
    if (idx === -1) break;
    const parenIdx = code.indexOf('(', idx);
    const lit = parenIdx === -1 ? null : extractBalanced(code, parenIdx);
    if (!lit) {
      searchFrom = idx + 1;
      continue;
    }
    callRanges.push([parenIdx, parenIdx + lit.length]);
    searchFrom = parenIdx + lit.length;
  }
  const contentRe = /\.content\b/g;
  while ((m = contentRe.exec(code)) !== null) {
    const inside = callRanges.some((r) => m.index >= r[0] && m.index < r[1]);
    if (!inside) {
      problems.push('直接读取了原文 .content(只允许作为 summarizeQuestionFeatures 的实参)');
    }
  }

  return { pass: problems.length === 0, problems };
}

// ------------------------------------------------------------
// 行为断言: 真跑纯函数模块
// ------------------------------------------------------------
function loadTsModule(file) {
  const ts = require('typescript');
  const src = fs.readFileSync(file, 'utf8');
  const out = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: file,
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', out);
  fn(mod.exports, require, mod, file, path.dirname(file));
  return mod.exports;
}

/** 结果里只要能拼回原文的片段, 就算泄漏 */
function detectRawLeak(result, samples, fragLen) {
  const json = JSON.stringify(result);
  const hits = [];
  for (const s of samples) {
    for (let i = 0; i + fragLen <= s.length; i++) {
      const frag = s.slice(i, i + fragLen);
      if (json.indexOf(frag) !== -1) {
        hits.push(frag);
        break;
      }
    }
  }
  return hits;
}

/** 造一条指定长度的假提问(内容各不相同, 便于验证去重与分桶) */
function makeQuestion(marker, len) {
  let s = marker;
  while (s.length < len) s += '问';
  return s.slice(0, len);
}

(async () => {
  const usersSrc = readOrFail(P_USERS_API);
  const aiStatsSrc = readOrFail(P_AISTATS_API);
  const usersPageSrc = readOrFail(P_USERS_PAGE);
  const aiStatsPageSrc = readOrFail(P_AISTATS_PAGE);

  // =====================================================
  // 1. #6 /api/admin/users
  // =====================================================
  section('#6 /api/admin/users: select 白名单');
  const usersCheck = analyzeUsersRoute(usersSrc);
  ok(usersCheck.pass, '接口用 select 白名单, 且不含 password/phone/openid', usersCheck.problems.join(' | '));
  ok(usersCheck.selectKeys.indexOf('password') === -1, '白名单里没有 password');
  ok(usersCheck.selectKeys.indexOf('phone') === -1, '白名单里没有 phone');
  ok(usersCheck.selectKeys.indexOf('wechatOpenid') === -1, '白名单里没有 wechatOpenid');
  ok(usersCheck.selectKeys.indexOf('wechatUnionid') === -1, '白名单里没有 wechatUnionid');
  ok(usersCheck.selectKeys.indexOf('miniOpenid') === -1, '白名单里没有 miniOpenid');
  ok(/NextResponse\.json\(\{\s*users\s*\}\)/.test(usersSrc), '接口仍然返回 { users }');
  ok(/take:\s*100/.test(usersSrc), '接口仍然只取最近 100 条');

  section('#6 后台用户管理页: 同一套白名单');
  const usersPageCheck = analyzeUsersRoute(usersPageSrc);
  ok(usersPageCheck.pass, '页面查询也用 select 白名单', usersPageCheck.problems.join(' | '));

  // =====================================================
  // 2. #11 /api/admin/ai-stats
  // =====================================================
  section('#11 /api/admin/ai-stats: 不回传提问原文');
  const aiStatsCheck = analyzeNoRawQuestion(aiStatsSrc);
  ok(aiStatsCheck.pass, '接口源码里没有原文截断/原文分组/原文字段', aiStatsCheck.problems.join(' | '));
  ok(!/slice\(\s*0\s*,\s*50\s*\)/.test(stripComments(aiStatsSrc)), '没有 content.slice(0, 50) 这类截断');
  ok(!/substring\(\s*0\s*,\s*50\s*\)/.test(stripComments(aiStatsSrc)), '没有 substring(0, 50) 这类截断');
  ok(!/groupBy\s*\(/.test(stripComments(aiStatsSrc)), '不再 groupBy 原文');

  section('#11 后台统计功能仍然可用');
  ok(/totals\s*:/.test(aiStatsSrc), '接口仍返回 totals');
  ok(/daily/.test(aiStatsSrc), '接口仍返回 daily 每日用量');
  ok(/questionFeatures/.test(aiStatsSrc), '接口仍返回 questionFeatures 提问特征');

  section('#11 后台 AI 用量统计页: 不再展示提问原文');
  const aiStatsPageCheck = analyzeNoRawQuestion(aiStatsPageSrc);
  ok(aiStatsPageCheck.pass, '页面源码里没有原文渲染', aiStatsPageCheck.problems.join(' | '));
  ok(aiStatsPageSrc.indexOf('不再展示') !== -1, '页面如实说明「不再展示」提问原文');
  ok(aiStatsPageSrc.indexOf('提问原文') !== -1, '页面明确点出「提问原文」这件事');
  ok(aiStatsPageSrc.indexOf('提问特征分布') !== -1, '页面改成展示「提问特征分布」');
  ok(aiStatsPageSrc.indexOf('AI 用量统计') !== -1, '统计页主体还在');
  ok(/lengthBuckets/.test(aiStatsPageSrc), '页面渲染长度分桶');
  ok(/withNumberRatio/.test(aiStatsPageSrc), '页面渲染含数字占比');

  // =====================================================
  // 3. 行为断言: 真跑 summarizeQuestionFeatures
  // =====================================================
  section('行为断言: 提问特征统计(真跑)');
  const featuresMod = loadTsModule(P_FEATURES);
  ok(typeof featuresMod.summarizeQuestionFeatures === 'function', 'question-features 模块导出 summarizeQuestionFeatures');

  const SAMPLES = [
    makeQuestion('蓝海科技机密2024A', 20), // 0-30 字
    makeQuestion('蓝海科技机密B', 50), // 31-80 字
    makeQuestion('蓝海科技机密2024C', 120), // 81-200 字
    makeQuestion('蓝海科技机密D', 300), // 201-500 字
    makeQuestion('蓝海科技机密E', 600), // 500 字以上
    makeQuestion('蓝海科技机密2024A', 20), // 与第 1 条完全相同(验证去重)
  ];
  const BUCKET_SPEC = [
    { label: '0-30 字', min: 0, max: 30 },
    { label: '31-80 字', min: 31, max: 80 },
    { label: '81-200 字', min: 81, max: 200 },
    { label: '201-500 字', min: 201, max: 500 },
    { label: '500 字以上', min: 501, max: Infinity },
  ];

  const stats = featuresMod.summarizeQuestionFeatures(SAMPLES);
  const lens = SAMPLES.map((s) => s.length);
  const sortedLens = lens.slice().sort((a, b) => a - b);
  const mid = Math.floor(sortedLens.length / 2);
  const expectedMedian =
    sortedLens.length % 2 === 1 ? sortedLens[mid] : Math.round((sortedLens[mid - 1] + sortedLens[mid]) / 2);
  const expectedAvg = Math.round(
    lens.reduce((a, b) => a + b, 0) / lens.length,
  );

  ok(stats.sampleSize === SAMPLES.length, 'sampleSize = 提问条数', String(stats.sampleSize));
  ok(stats.distinctCount === 5, 'distinctCount = 去重后条数(有一条重复)', String(stats.distinctCount));
  ok(stats.avgLength === expectedAvg, 'avgLength = 平均字数', String(stats.avgLength));
  ok(stats.medianLength === expectedMedian, 'medianLength = 中位字数', String(stats.medianLength));
  ok(stats.maxLength === Math.max.apply(null, lens), 'maxLength = 最长字数', String(stats.maxLength));
  ok(
    stats.lengthBuckets.map((b) => b.label).join('|') === BUCKET_SPEC.map((b) => b.label).join('|'),
    '长度分桶标签与口径一致',
    stats.lengthBuckets.map((b) => b.label).join('|'),
  );
  const bucketSum = stats.lengthBuckets.reduce((a, b) => a + b.count, 0);
  ok(bucketSum === SAMPLES.length, '分桶计数之和 = 提问条数', String(bucketSum));
  const bucketOk = SAMPLES.every((s) => {
    const spec = BUCKET_SPEC.filter((b) => s.length >= b.min && s.length <= b.max)[0];
    const hit = stats.lengthBuckets.filter((b) => b.label === spec.label)[0];
    return !!hit && hit.count > 0;
  });
  ok(bucketOk, '每条提问都落在它该在的长度桶里');
  const expectedNumberCount = SAMPLES.filter((s) => /\d/.test(s)).length;
  ok(stats.withNumberCount === expectedNumberCount, 'withNumberCount = 含数字的提问条数', String(stats.withNumberCount));
  ok(
    stats.withNumberRatio === Math.round((expectedNumberCount / SAMPLES.length) * 100) / 100,
    'withNumberRatio = 含数字占比',
    String(stats.withNumberRatio),
  );

  section('行为断言: 统计结果里拼不回原文');
  const leaks = detectRawLeak(stats, SAMPLES, 4);
  ok(leaks.length === 0, '返回结果里没有任何原文片段(4 字以上)', leaks.join(' | '));
  ok(
    detectRawLeak(stats, ['蓝海科技机密2024A'], 4).length === 0,
    '原始提问里的关键词也没有出现在结果里',
  );
  const emptyStats = featuresMod.summarizeQuestionFeatures([]);
  ok(emptyStats.sampleSize === 0, '空输入不炸, sampleSize = 0');
  ok(emptyStats.lengthBuckets.length === 5, '空输入仍返回 5 个长度桶');

  // =====================================================
  // 4. 反证: 改回旧写法时, 守卫必须失败
  // =====================================================
  section('反证: 把源码改回旧写法, 守卫必须失败');

  const oldUsersArgs =
    "{\n    orderBy: { createdAt: 'desc' },\n    take: 100,\n    include: { _count: { select: { subscriptions: true, auditRuns: true } } },\n  }";
  const mutatedUsers = replaceCallArgs(usersSrc, 'findMany', oldUsersArgs);
  const mutatedUsersCheck = analyzeUsersRoute(mutatedUsers);
  ok(!mutatedUsersCheck.pass, '旧写法(include 全量)会被守卫抓到', mutatedUsersCheck.problems.join(' | '));
  ok(
    mutatedUsersCheck.problems.some((p) => p.indexOf('select') !== -1),
    '并明确指出「没有 select 白名单」',
    mutatedUsersCheck.problems.join(' | '),
  );

  const mutatedUsers2 = addKeyToSelect(usersSrc, 'password');
  ok(mutatedUsers2 !== usersSrc, '反证: 成功把 password 塞进 select 白名单');
  const mutatedUsers2Check = analyzeUsersRoute(mutatedUsers2);
  ok(!mutatedUsers2Check.pass, '白名单里偷偷加 password 会被守卫抓到');
  ok(
    mutatedUsers2Check.problems.some((p) => p.indexOf('password') !== -1),
    '并点名 password 这个字段',
    mutatedUsers2Check.problems.join(' | '),
  );

  const mutatedAiStats = aiStatsSrc.replace(
    /questionFeatures: summarizeQuestionFeatures\([^\n]*\)/,
    'topQuestions: topQuestions.map((q) => ({ question: q.content.slice(0, 50), count: q._count.content }))',
  );
  ok(mutatedAiStats !== aiStatsSrc, '反证: 成功把 ai-stats 改回旧写法');
  const mutatedAiStatsCheck = analyzeNoRawQuestion(mutatedAiStats);
  ok(!mutatedAiStatsCheck.pass, '旧写法(截前 50 字回传)会被守卫抓到', mutatedAiStatsCheck.problems.join(' | '));
  ok(
    mutatedAiStatsCheck.problems.some((p) => p.indexOf('截断') !== -1),
    '并明确指出「截断」',
    mutatedAiStatsCheck.problems.join(' | '),
  );

  const pageAnchor = '  const maxBucket = Math.max(1, ...features.lengthBuckets.map((b) => b.count));';
  const mutatedPage = aiStatsPageSrc.replace(
    pageAnchor,
    pageAnchor +
      "\n  const legacyTopQuestions = topQuestions.map((q) => ({ question: q.content.slice(0, 50), count: q._count.content }));",
  );
  ok(mutatedPage !== aiStatsPageSrc, '反证: 成功把后台页面改回旧写法');
  const mutatedPageCheck = analyzeNoRawQuestion(mutatedPage);
  ok(!mutatedPageCheck.pass, '旧写法(页面直接渲染 q.content)会被守卫抓到', mutatedPageCheck.problems.join(' | '));

  // 行为层的反证: 让纯函数模块开始回传原文, 检测器必须能抓到
  const leakedHelperSrc = fs
    .readFileSync(P_FEATURES, 'utf8')
    .replace('sampleSize: lengths.length,', "sampleSize: lengths.length,\n    sample: contents[0] ?? '',");
  ok(leakedHelperSrc !== fs.readFileSync(P_FEATURES, 'utf8'), '反证: 成功让统计模块开始回传原文');
  const leakedTmp = path.join(require('os').tmpdir(), 'zq-leaky-features-' + process.pid + '.ts');
  fs.writeFileSync(leakedTmp, leakedHelperSrc, 'utf8');
  let leakedStats = null;
  try {
    leakedStats = loadTsModule(leakedTmp).summarizeQuestionFeatures(SAMPLES);
  } finally {
    fs.rmSync(leakedTmp, { force: true });
  }
  const leakedHits = detectRawLeak(leakedStats, SAMPLES, 4);
  ok(leakedHits.length > 0, '原文一旦被回传, 泄漏检测器就能抓到', leakedHits.join(' | '));

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  if (fail) {
    console.log('  失败项:');
    failures.forEach((f) => console.log('   - ' + f));
  }
  console.log('════════════════════════════════');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('守卫测试异常:', e);
  process.exit(1);
});
