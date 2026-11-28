#!/usr/bin/env node
/**
 * =====================================================
 * AI 出口守卫 —— 证明"发给模型的内容里没有书内原文"
 * =====================================================
 *
 * ⚠⚠⚠ 这条守卫守的是**出站**方向, 与其它守卫守的"入站"方向相反:
 *   入站: 展示层数据集本身有没有被污染      -> verify-site-safe.mjs
 *   出站: **即将发给第三方模型服务商的提示词**里有没有出版物原文
 *          -> 本文件 + ai/outbound-guard.ts 的 assertPromptIsSiteSafe()
 *
 * 为什么出站这道闸必需:
 *   提示词会**原样**发到第三方 LLM API。把出版物原文发出去 = 复制受保护作品,
 *   与"页面公开可见且无授权"的版权口径直接冲突。而且这条路径**测不到**:
 *   上游守卫保护的是数据集, 从数据集到"发出去那一刻"之间还隔着装配代码。
 *   将来有人改端口让它读内部素材层, 上游守卫照样绿, 但原文已经出境了。
 *
 * ⚠ 必须有**反证**: 只测正例的话, 一个恒绿的断言也能通过。
 *   本文件含 10 条反证:
 *     ① 端口源码里塞进内部层调用    -> 静态检测必须报出
 *     ② 审计者试图写 ctx            -> 静态检测必须报出
 *     ③ 把守门钩子挪到调模型之后    -> 顺序检测必须报红
 *     ④ 路由改成事后才断言          -> 路由检测必须报红
 *     ⑤ 书内答疑原文塞进 prompt     -> 出口断言必须抛错
 *     ⑥ 书内解决方案正文塞进去     -> 必须抛错
 *     ⑦ 换标点的原文               -> 必须仍抛错
 *     ⑧ 展示层自己的文字           -> 必须**不被**误伤(负对照)
 *   外加两条运行时反证:
 *     ⑨ 守门钩子抛错时, 假模型必须**一次都没被调用**
 *     ⑩ 不挂守门钩子时, 假模型**会被调用**(对照组, 证明 ⑨ 不是恒绿)
 *   2026-11-28 新增(三条修复各自的反证):
 *     ⑪ 参数校验挪到扣配额之后      -> 必须报红
 *     ⑫ 守卫里去掉 throw(fail closed 退化成放行) -> 必须报红
 *     ⑬ 路由不调 assertOutboundGate -> 必须报红
 *     ⑭ 前端组件打错地址/页面不渲染 -> 必须报红(防"假上线")
 *     ⑮ 守卫放行时假模型**会被调用**(对照组, 证明 fail closed 那条不是恒绿)
 *     ⑯ 去掉失效标记后条号回到有效组 -> 证明失效排除**由标记驱动**, 不是写死的
 *
 * ⚠ 为什么自己编译 TS:
 *   本机 tsx 的 esbuild 二进制平台不匹配, 跑不起来。
 *   走的是"tsc 单独编译 + 裸 node 跑"这条路(同 run-ai-guard.mjs)。
 *
 * 跑法: node content/labour-guide/tools/verify-ai-outbound.mjs
 *       (cwd 任意 —— 脚本自己会 chdir 到仓库根)
 *
 * 退出码: 0 = 全过; 1 = 有失败项; 2 = 部分未检查(内部素材层不在本机)
 * =====================================================
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

let pass = 0;
const fails = [];
let skipped = false;

function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fails.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function skip(name, why) {
  skipped = true;
  console.log(`  ○ ${name} —— 已跳过: ${why}`);
}

// ---------- 定位仓库根 ----------
// ⚠ 不用"从脚本位置往上数三级": 脚本被复制到别处时会指向错误目录。
function resolveRoot() {
  const env = process.env.LABOUR_GUIDE_ROOT;
  if (env && fs.existsSync(env)) return env;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'content', 'labour-guide', 'datasets', '5-site-safe.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

const ROOT = resolveRoot();
const LG = path.join(ROOT, 'content', 'labour-guide');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// ⚠ datasets.ts / book-corpus 都按 cwd 找数据集 -> 切到仓库根再跑。
process.chdir(ROOT);

// =====================================================
// 静态检测用的纯函数(必须可被反证调用)
// =====================================================

/** 去掉块注释与行注释 —— 否则注释里提到函数名会被误判成"调用了" */
function stripComments(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
}

/** 内部素材层的读取入口 —— 展示层端口一个都不许碰 */
const INTERNAL_APIS = ['loadDatasets', 'getIndex', 'searchQa', 'searchTools', 'getChapterContext'];

/**
 * 找出源码里对内部层读取入口的调用。
 * @returns {string[]} 命中的函数名
 */
function findInternalApiCalls(src) {
  const s = stripComments(src);
  const hits = [];
  for (const fn of INTERNAL_APIS) {
    const re = new RegExp(`\\b${fn}\\s*\\(`, 'g');
    if (re.test(s)) hits.push(fn);
  }
  return hits;
}

/** 审计者只许**读** ctx, 不许写 —— 写了就可能把语料塞进提示词 */
const CTX_FIELDS = 'user|system|sources|sourceTexts|allowedSourceIds|legalBasisPool|chapterIds';

/**
 * 找出对 ctx 的写入。
 * @returns {string[]} 命中的字段名
 */
function findContextMutations(src) {
  const s = stripComments(src);
  const re = new RegExp(`\\bctx\\s*\\.\\s*(${CTX_FIELDS})\\s*(?:=|\\+=|-=|\\+\\+|--)`, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(s)) !== null) hits.push(m[1]);
  return hits;
}

/**
 * 守门钩子是否跑在调模型**之前**。
 * @returns {{ok: boolean, why?: string}}
 */
function checkGuardOrder(src) {
  const s = stripComments(src);
  const guardAt = s.indexOf('opts.beforeSend');
  const modelAt = s.indexOf('await chatFn(');
  if (guardAt < 0) return { ok: false, why: 'runPort 里找不到 beforeSend 守门钩子的调用点' };
  if (modelAt < 0) return { ok: false, why: 'runPort 里找不到调模型的调用点' };
  if (guardAt > modelAt) return { ok: false, why: '守门钩子在调模型之后 —— 提示词已经发出去了, 断言形同虚设' };
  return { ok: true };
}

/**
 * 路由的出口断言是否挂在"调模型之前"。
 * @returns {string[]} 问题清单
 */
function checkRouteGuard(src) {
  const s = stripComments(src);
  const problems = [];
  // ⚠ 路由应该调 `assertOutboundGate`(fail closed); 老的 `assertPromptIsSiteSafe`
  //   是底层实现, 只放行不阻断 —— 两个都认, 但必须真的调到了其中一个。
  if (!/assertOutboundGate\s*\(/.test(s) && !/assertPromptIsSiteSafe\s*\(/.test(s)) {
    problems.push('路由没有调用出口断言');
  }
  if (!/beforeSend\s*:/.test(s)) problems.push('路由没有挂 beforeSend 守门钩子');
  if (/assertPromptIsSiteSafe\s*\(\s*result\s*[.)]/.test(s)) {
    problems.push('路由在 runPort 返回之后才断言 —— 提示词已经发给模型服务商了');
  }
  return problems;
}

/** 配额是否在调模型之前扣 */
function checkQuotaOrder(src) {
  const s = stripComments(src);
  const quotaAt = s.search(/\bconsumeAiQuota\s*\(/);
  const modelAt = s.search(/\brunPort\s*\(/);
  if (quotaAt < 0) return { ok: false, why: '路由里找不到配额扣减调用' };
  if (modelAt < 0) return { ok: false, why: '路由里找不到 runPort 调用' };
  if (quotaAt > modelAt) return { ok: false, why: '配额在调模型之后才扣 —— 超配额也会白白调一次模型' };
  return { ok: true };
}

/**
 * 参数校验(zod)必须排在扣配额**之前**。
 *
 * ⚠ 排在后面 = 请求体写错也把用户的日配额扣掉, 而这种请求**一次模型都不会调** ——
 *   属于纯白扣。实测踩过: body 为 null 时返回 400, 但配额已经被扣掉一次。
 */
function checkValidationBeforeQuota(src) {
  const s = stripComments(src);
  const validateAt = s.search(/safeParse\s*\(/);
  const quotaAt = s.search(/\bconsumeAiQuota\s*\(/);
  if (validateAt < 0) return { ok: false, why: '路由里找不到参数校验调用' };
  if (quotaAt < 0) return { ok: false, why: '路由里找不到配额扣减调用' };
  if (validateAt > quotaAt) {
    return { ok: false, why: '参数校验排在扣配额之后 —— 参数不合法的请求也会扣配额' };
  }
  return { ok: true };
}

/**
 * 出口断言必须 **fail closed**: 比不了(checked:false)就阻断, 不许放行。
 *
 * ⚠ "查不了就放行"是假守门 —— 出口断言会在基准语料缺失时静默失效,
 *   而这恰恰是版权口径最不能接受、且平时完全看不出来的那种失效。
 *
 * @param {string} routeSrc 路由源码
 * @param {string} guardSrc 守卫源码
 * @returns {string[]} 问题清单
 */
function checkFailClosed(routeSrc, guardSrc) {
  const problems = [];
  const gs = stripComments(guardSrc);
  const rs = stripComments(routeSrc);

  if (!/export function assertOutboundGate/.test(gs)) {
    problems.push('守卫里没有 assertOutboundGate(fail closed 入口)');
  } else {
    const i = gs.indexOf('export function assertOutboundGate');
    const body = gs.slice(i, i + 900);
    if (!/throw\s/.test(body)) {
      problems.push('assertOutboundGate 里没有 throw —— 比不了却放行了');
    }
    if (!/checked/.test(body)) {
      problems.push('assertOutboundGate 没有区分"没检查"(checked:false)与"检查通过"');
    }
  }
  if (!/assertOutboundGate\s*\(/.test(rs)) {
    problems.push('路由没有调用 assertOutboundGate(只调了会放行的 assertPromptIsSiteSafe)');
  }
  return problems;
}

/**
 * 前端「问一句」入口是否真的接上了问答 API。
 *
 * ⚠ "纯逻辑 ≠ 有人调用": 组件写好了但没挂到页面上 = 功能等于没上线。
 *   这条检查专门防"组件还在、页面没接"这种**假上线**。
 *
 * @param {string|null} compSrc 组件源码(null = 文件不存在)
 * @param {Array<{name:string,src:string|null}>} pageSrcs 页面源码
 * @returns {string[]} 问题清单
 */
function checkFrontendWiring(compSrc, pageSrcs) {
  const problems = [];
  if (!compSrc) return ['前端组件 AskLabourGuide.tsx 不存在'];
  const cs = stripComments(compSrc);
  if (!/\/api\/labour-guide\/answer/.test(cs)) {
    problems.push('组件没有调用 /api/labour-guide/answer');
  }
  if (!/JSON\.stringify\s*\(/.test(cs)) {
    problems.push('组件没有用 JSON.stringify 构造请求体(容易退化成 form 编码)');
  }
  for (const p of pageSrcs) {
    if (!p.src) {
      problems.push(`页面不存在: ${p.name}`);
      continue;
    }
    if (!/<AskLabourGuide\b/.test(p.src)) {
      problems.push(`页面没有渲染 <AskLabourGuide />: ${p.name}`);
    }
  }
  return problems;
}

// =====================================================
// 1. 静态断言
// =====================================================
console.log('=== 1. 静态断言(源码级) ===');

const portSrc = fs.readFileSync(path.join(LG, 'ai', 'ports-site-answer.ts'), 'utf8');
const guardSrc = fs.readFileSync(path.join(LG, 'ai', 'outbound-guard.ts'), 'utf8');
const llmSrc = fs.readFileSync(path.join(LG, 'ai', 'adapters', 'llm.ts'), 'utf8');
const routeSrc = fs.readFileSync(path.join(ROOT, 'src', 'app', 'api', 'labour-guide', 'answer', 'route.ts'), 'utf8');

const leaked = findInternalApiCalls(portSrc);
check('展示层端口不调用任何内部层读取入口', leaked.length === 0, leaked.join(', '));

const mutations = findContextMutations(guardSrc);
check('出口审计者只读 ctx, 不写入', mutations.length === 0, mutations.join(', '));

const order = checkGuardOrder(llmSrc);
check('守门钩子跑在调模型之前', order.ok, order.why || '');

const routeProblems = checkRouteGuard(routeSrc);
check('路由把出口断言挂在调模型之前', routeProblems.length === 0, routeProblems.join('; '));

const quotaOrder = checkQuotaOrder(routeSrc);
check('配额在调模型之前扣', quotaOrder.ok, quotaOrder.why || '');

// ---------- 2026-11-28 新增: 三条修复各自的静态断言 ----------
const validOrder = checkValidationBeforeQuota(routeSrc);
check('参数校验在扣配额之前(参数不合法不扣配额)', validOrder.ok, validOrder.why || '');

const failClosedProblems = checkFailClosed(routeSrc, guardSrc);
check('出口断言 fail closed(比不了就阻断, 不放行)', failClosedProblems.length === 0, failClosedProblems.join('; '));

const COMP_FILE = path.join(ROOT, 'src', 'components', 'marketing', 'AskLabourGuide.tsx');
const compSrc = fs.existsSync(COMP_FILE) ? fs.readFileSync(COMP_FILE, 'utf8') : null;
const frontendPages = [
  {
    name: 'src/app/(marketing)/labour-guide/page.tsx',
    src: (() => {
      const f = path.join(ROOT, 'src', 'app', '(marketing)', 'labour-guide', 'page.tsx');
      return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
    })(),
  },
  {
    name: 'src/app/(marketing)/labour-guide/[chapterId]/page.tsx',
    src: (() => {
      const f = path.join(ROOT, 'src', 'app', '(marketing)', 'labour-guide', '[chapterId]', 'page.tsx');
      return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
    })(),
  },
];
const fwProblems = checkFrontendWiring(compSrc, frontendPages);
check('前端「问一句」入口真的接上了问答 API', fwProblems.length === 0, fwProblems.join('; '));

// ---------- 反证 ①~④ ----------
console.log('\n--- 反证: 静态检测必须能报红 ---');

check(
  '反证① 通过: 端口里塞进内部层调用会被检出',
  findInternalApiCalls('import { loadDatasets } from "./datasets";\nconst x = loadDatasets();').includes('loadDatasets'),
);
check(
  '反证① 通过: 带命名空间的调用也会被检出',
  findInternalApiCalls('const x = ds.loadDatasets();').includes('loadDatasets'),
);
check(
  '反证② 通过: 审计者试图写 ctx 会被检出',
  findContextMutations('function f(ctx){ ctx.user = corpus.join("\\n"); }').includes('user'),
);
check(
  '反证③ 通过: 守门钩子挪到调模型之后会被检出',
  checkGuardOrder('const raw = await chatFn(messages); if (opts.beforeSend) await opts.beforeSend(context);').ok === false,
);
check(
  '反证④ 通过: 路由改成事后才断言会被检出',
  checkRouteGuard('const r = await runPort(P);\nassertPromptIsSiteSafe(r.context);').length > 0,
);
check(
  '反证④ 通过: 配额挪到调模型之后会被检出',
  checkQuotaOrder('const r = await runPort(P);\nawait consumeAiQuota(id, 1);').ok === false,
);
check(
  '反证⑪ 通过: 参数校验挪到扣配额之后会被检出',
  checkValidationBeforeQuota('await consumeAiQuota(id, 1);\nconst p = schema.safeParse(body);').ok === false,
);
check(
  '反证⑫ 通过: 守卫里把 throw 去掉(fail closed 退化成放行)会被检出',
  checkFailClosed(
    'const r = assertOutboundGate(ctx);',
    'export function assertOutboundGate(ctx){ const r = assertPromptIsSiteSafe(ctx); if (!r.checked) { console.warn("x"); } return r; }',
  ).length > 0,
);
check(
  '反证⑬ 通过: 路由不调 assertOutboundGate 会被检出',
  checkFailClosed('const r = assertPromptIsSiteSafe(ctx);', 'export function assertOutboundGate(ctx){ throw new Error("x"); }').length > 0,
);
check(
  '反证⑭ 通过: 组件打错接口地址会被检出',
  // ⚠ 替换必须**全局**换掉整段路径: 只换第一处的话, 注释里那处被换掉了、
  //   代码里那处还在 -> 检不出来, 反证就成了恒绿的假反证。
  checkFrontendWiring(
    (compSrc || '').replace(/\/api\/labour-guide\/answer/g, '/api/wrong-endpoint'),
    frontendPages,
  ).length > 0,
);
check(
  '反证⑭ 通过: 页面不渲染组件会被检出',
  checkFrontendWiring(
    compSrc,
    frontendPages.map((p) => ({ ...p, src: p.src ? p.src.replace(/<AskLabourGuide\b/g, '<AskLabourGuideXX') : null })),
  ).length > 0,
);
check(
  '反证⑭ 通过: 组件文件不存在会被检出',
  checkFrontendWiring(null, frontendPages).length > 0,
);

// =====================================================
// 2. 编译 TS 端口
// =====================================================
console.log('\n=== 2. 编译 TS 模块 ===');

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-outbound-'));
const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const TS_FILES = [
  'content/labour-guide/ai/ports-site-answer.ts',
  'content/labour-guide/ai/outbound-guard.ts',
  'content/labour-guide/ai/adapters/llm.ts',
];

let compiled = false;
try {
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir', OUT,
      '--rootDir', ROOT,
      '--module', 'commonjs',
      '--moduleResolution', 'node',
      '--target', 'ES2022',
      '--lib', 'ES2022,DOM',
      '--esModuleInterop',
      '--skipLibCheck',
      '--strict',
      '--noEmit', 'false',
      '--declaration', 'false',
      '--incremental', 'false',
      ...TS_FILES.map((f) => path.join(ROOT, f)),
    ],
    { cwd: ROOT, stdio: 'pipe', encoding: 'utf8' },
  );
  compiled = true;
  console.log('  ✓ 编译通过');
} catch (e) {
  console.log('  ✗ 编译失败:');
  console.log(String(e.stdout || e.stderr || e).slice(0, 2000));
}

if (!compiled) {
  fs.rmSync(OUT, { recursive: true, force: true });
  console.log('\n❌ 无法编译, 运行时断言全部未执行');
  process.exit(1);
}

const requireCjs = createRequire(path.join(OUT, 'noop.js'));
const { PORT_SITE_ANSWER, splitArticlesByValidity, splitLegalBasis } = requireCjs(path.join(OUT, 'content', 'labour-guide', 'ai', 'ports-site-answer.js'));
const { assertPromptIsSiteSafe, assertOutboundGate, outboundCorpusStats, outboundCorpusTexts } = requireCjs(path.join(OUT, 'content', 'labour-guide', 'ai', 'outbound-guard.js'));
const { normalizeCn } = requireCjs(path.join(OUT, 'content', 'labour-guide', 'ai', 'ports.js'));
const { runPort } = requireCjs(path.join(OUT, 'content', 'labour-guide', 'ai', 'adapters', 'llm.js'));

// =====================================================
// 3. 运行时断言
// =====================================================
console.log('\n=== 3. 运行时断言(出口断言的行为) ===');

const siteSafe = readJson(path.join(LG, 'datasets', '5-site-safe.json'));
const siteIds = new Set([
  ...siteSafe.chapters.map((c) => c.chapterId),
  ...siteSafe.risks.map((r) => r.id),
  ...siteSafe.laws.map((l) => l.id),
  ...siteSafe.tools.map((t) => t.id),
  ...siteSafe.charts.map((c) => c.id),
]);

const stats = outboundCorpusStats();
const corpusAvailable = stats.available && stats.segments > 0;
console.log(
  `  · 语料: ${corpusAvailable ? `可用, ${stats.segments} 段 / ${stats.windows} 个窗口` : '不可用(内部素材层不在本机)'}`,
);

// ---------- 两套基准的一致性核对 ----------
// ⚠ 静态守卫(tools/lib/book-corpus.mjs)与运行时守卫(ai/outbound-guard.ts)
//   必须覆盖同一批书内文本, 否则会出现"静态过了但运行时漏判"。
if (corpusAvailable) {
  const { loadBookCorpus } = await import(
    new URL(`file:///${path.join(LG, 'tools', 'lib', 'book-corpus.mjs').replace(/\\/g, '/')}`).href
  );
  const book = loadBookCorpus();
  const runtimeSet = new Set(outboundCorpusTexts().map(normalizeCn));
  // ⚠ 骨架层(data/chart-skeletons.json)是抽取层, 不进交付包, 生产服务器上没有
  //   -> 运行时语料不收它, 这里也要排除, 否则会误报。
  const missing = book.prose.filter(
    (t, i) =>
      !String(book.proseLabels[i] || '').startsWith('skeleton') &&
      normalizeCn(t).length >= 30 &&
      !runtimeSet.has(normalizeCn(t)),
  );
  check(
    `运行时语料覆盖了静态基准的全部长文本(共 ${runtimeSet.size} 段)`,
    missing.length === 0,
    missing.length ? `漏 ${missing.length} 条, 例: ${String(missing[0]).slice(0, 40)}` : '',
  );
} else {
  skip('运行时语料与静态基准的一致性核对', '没有书内原文可比');
}

// ---------- 正例: 正常问题的 prompt 必须通过 ----------
const QUESTIONS = ['招聘广告能不能写年龄限制', '试用期最长多久', '加班费怎么算', '社保基数怎么报'];
let okAll = true;
for (const q of QUESTIONS) {
  const ctx = PORT_SITE_ANSWER.buildContext({ question: q });
  try {
    assertPromptIsSiteSafe(ctx);
  } catch (e) {
    okAll = false;
    console.log(`    ✗ 正常问题被误拦: ${q} — ${String(e.message).slice(0, 120)}`);
  }
}
check('正常问题的 prompt 通过出口断言', okAll);

const ctx0 = PORT_SITE_ANSWER.buildContext({ question: QUESTIONS[0] });
check('prompt 含【依据材料】', ctx0.user.includes('【依据材料】'));
check('prompt 含【依据法条】', ctx0.user.includes('【依据法条】'));
check(
  'prompt 带出了法条引用(至少一个典型问题)',
  QUESTIONS.some((q) => (PORT_SITE_ANSWER.buildContext({ question: q }).legalBasisPool || []).length > 0),
);
check('prompt 带出了可回查的来源 id', (ctx0.allowedSourceIds || []).length > 0);

const offLayer = (ctx0.allowedSourceIds || []).filter((id) => !siteIds.has(id));
check('prompt 里的来源 id 全部来自展示层', offLayer.length === 0, offLayer.join(', '));

// ---------- 全量扫描: 每条展示层风险都生成一次 prompt ----------
if (corpusAvailable) {
  let sweepFails = 0;
  for (const r of siteSafe.risks) {
    const ctx = PORT_SITE_ANSWER.buildContext({ question: r.topic });
    try {
      assertPromptIsSiteSafe(ctx);
    } catch (e) {
      sweepFails++;
      if (sweepFails <= 3) console.log(`    ✗ ${r.id}: ${String(e.message).slice(0, 140)}`);
    }
  }
  check(
    `全量扫描 ${siteSafe.risks.length} 条展示层风险, 没有任何一条触发出口断言`,
    sweepFails === 0,
    `触发 ${sweepFails} 条`,
  );
} else {
  skip('全量扫描展示层风险', '没有书内原文语料可比对');
}

// ---------- 反证 ⑤~⑧ ----------
if (corpusAvailable) {
  const qa = readJson(path.join(LG, 'datasets', '3-qa.json'));
  const sol = readJson(path.join(LG, 'datasets', '4-solutions.json'));

  // 反证⑤: 书内答疑原文 -> 必须抛错
  const verbatim = qa.qa[0].answer.slice(0, 140);
  let threw5 = false;
  try {
    assertPromptIsSiteSafe({ ...ctx0, user: ctx0.user + '\n' + verbatim });
  } catch {
    threw5 = true;
  }
  check('反证⑤ 通过: 书内答疑原文被出口断言拦下', threw5);

  // 反证⑥: 书内解决方案正文 -> 必须抛错
  const body = (sol.solutions[0] || {}).body || '';
  let threw6 = false;
  if (body) {
    try {
      assertPromptIsSiteSafe({ ...ctx0, user: ctx0.user + '\n' + body.slice(0, 200) });
    } catch {
      threw6 = true;
    }
  }
  check('反证⑥ 通过: 书内解决方案正文被出口断言拦下', threw6, body ? '' : '内部层解决方案没有 body 字段');

  // 反证⑦: 换标点的原文 -> 必须仍抛错
  let threw7 = false;
  try {
    assertPromptIsSiteSafe({
      ...ctx0,
      user: ctx0.user + '\n' + qa.qa[1].answer.replace(/,/g, '，').slice(0, 140),
    });
  } catch {
    threw7 = true;
  }
  check('反证⑦ 通过: 换标点的原文仍被拦下', threw7);

  // 反证⑧(负对照): 展示层自己的文字 -> 必须不被误伤
  const ownText = siteSafe.risks
    .slice(0, 20)
    .map((r) => `${r.topic} ${r.issue} ${r.action}`)
    .join('\n');
  let threw8 = false;
  try {
    assertPromptIsSiteSafe({ ...ctx0, user: ctx0.user + '\n' + ownText });
  } catch {
    threw8 = true;
  }
  check('反证⑧ 通过: 展示层自有文字未被误伤', !threw8);
} else {
  skip('反证⑤ 书内答疑原文', '没有书内原文可比');
  skip('反证⑥ 书内解决方案正文', '没有书内原文可比');
  skip('反证⑦ 换标点的原文', '没有书内原文可比');
  skip('反证⑧ 展示层自有文字(负对照)', '没有书内原文可比');
}

// ---------- 反证 ⑨⑩: 守门钩子真的在调模型之前 ----------
console.log('\n--- 反证: 守门钩子必须真的拦住模型调用 ---');

let chatCalls = 0;
const fakeChat = async () => {
  chatCalls++;
  return JSON.stringify({
    answer: '测试答案',
    sourceIds: [],
    legalBasis: [],
    chapterIds: [],
    relatedToolIds: [],
    relatedChartIds: [],
    disclaimer: 'd',
  });
};

chatCalls = 0;
let guardThrew = false;
try {
  await runPort(PORT_SITE_ANSWER, { question: QUESTIONS[1] }, {
    chat: fakeChat,
    beforeSend: () => {
      throw new Error('[labour-guide] 出口断言失败: 测试用');
    },
  });
} catch {
  guardThrew = true;
}
check('反证⑨ 通过: 守门钩子抛错时守门生效', guardThrew);
check('反证⑨ 通过: 守门钩子抛错时模型一次都没被调用', chatCalls === 0, `实际调用 ${chatCalls} 次`);

chatCalls = 0;
await runPort(PORT_SITE_ANSWER, { question: QUESTIONS[1] }, { chat: fakeChat });
check('反证⑩ 通过(对照组): 不挂守门钩子时模型确实会被调用', chatCalls === 1, `实际调用 ${chatCalls} 次`);

// =====================================================
// 4. 端口 validate 契约
// =====================================================
console.log('\n=== 4. 端口 validate 契约 ===');

const ctxV = PORT_SITE_ANSWER.buildContext({ question: QUESTIONS[0] });
const base = {
  answer: '招聘广告不得设置年龄等歧视性条件，应写明工作内容、地点与报酬口径。',
  sourceIds: [],
  legalBasis: [],
  chapterIds: [],
  relatedToolIds: [],
  relatedChartIds: [],
  disclaimer: '以上内容依据现行劳动法律法规整理, 不构成个案法律意见。',
};

check('正例不判红', PORT_SITE_ANSWER.validate(base, ctxV).length === 0, PORT_SITE_ANSWER.validate(base, ctxV).join('; '));
// ⚠ 越界法条引用**不判红**(2026-11-28 改): 模型常引"真实存在但不在本次材料里"的法条
//   (问加班费引《劳动法》), 原来一律判红 -> 整条回答 422 -> 正常问题直接不可用。
check(
  '越界法条引用不判红(只标记, 不阻断)',
  PORT_SITE_ANSWER.validate({ ...base, legalBasis: ['【劳动法-第999条】'] }, ctxV).length === 0,
  PORT_SITE_ANSWER.validate({ ...base, legalBasis: ['【劳动法-第999条】'] }, ctxV).join('; '),
);
const splitLb = splitLegalBasis(['【劳动法-第999条】'], ctxV);
check('越界法条被标记为未验证', splitLb.unverified.includes('【劳动法-第999条】') && splitLb.verified.length === 0);
const splitLbOk = splitLegalBasis((ctxV.legalBasisPool || []).slice(0, 1), ctxV);
check('有依据的法条不算未验证', splitLbOk.unverified.length === 0 && splitLbOk.verified.length === 1);
check('越界 sourceId 判红', PORT_SITE_ANSWER.validate({ ...base, sourceIds: ['qa-not-exist-99'] }, ctxV).length > 0);
check('输出含书名判红', PORT_SITE_ANSWER.validate({ ...base, answer: '依据《AAA企业劳动用工风险管理实操指南》第12页，……' }, ctxV).length > 0);
check('输出含"本书"判红', PORT_SITE_ANSWER.validate({ ...base, answer: '本书提示，用人单位应当遵守相关规定。' }, ctxV).length > 0);
check('编造金额判红', PORT_SITE_ANSWER.validate({ ...base, answer: '违规的将被处以10万元罚款。' }, ctxV).length > 0);
check('空答案判红', PORT_SITE_ANSWER.validate({ ...base, answer: '' }, ctxV).length > 0);

// =====================================================
// 5. fail closed: 比不了就阻断
// =====================================================
console.log('\n=== 5. fail closed(查不了就拦) ===');

let gateThrew = false;
let gateMsg = '';
try {
  assertOutboundGate(undefined);
} catch (e) {
  gateThrew = true;
  gateMsg = String(e.message);
}
check('没有基准可比时出口守卫抛错(fail closed)', gateThrew);
check(
  'fail closed 的错误标记与"命中原文"区分开(可分别归类)',
  gateMsg.includes('[labour-guide-unverified]') && !gateMsg.includes('[labour-guide] '),
  gateMsg.slice(0, 80),
);

let gatePass = false;
try {
  assertOutboundGate(ctx0);
  gatePass = true;
} catch {
  gatePass = false;
}
check('有基准可比时出口守卫放行(不误伤正常请求)', gatePass);

// ⚠ 关键反证: fail closed 抛错时, 模型必须**一次都没被调用**
chatCalls = 0;
let gateBlocked = false;
try {
  await runPort(PORT_SITE_ANSWER, { question: QUESTIONS[1] }, {
    chat: fakeChat,
    // 模拟"基准语料不可用"(checked:false)
    beforeSend: () => {
      assertOutboundGate(undefined);
    },
  });
} catch {
  gateBlocked = true;
}
check('fail closed 触发时请求失败', gateBlocked);
check('fail closed 触发时模型一次都没被调用', chatCalls === 0, `实际调用 ${chatCalls} 次`);

// 对照组: 守卫放行时模型**确实**会被调用(证明上一条不是恒绿)
chatCalls = 0;
await runPort(PORT_SITE_ANSWER, { question: QUESTIONS[1] }, {
  chat: fakeChat,
  beforeSend: (ctx) => {
    assertOutboundGate(ctx);
  },
});
check('反证⑮ 通过(对照组): 守卫放行时模型确实会被调用', chatCalls === 1, `实际调用 ${chatCalls} 次`);

// =====================================================
// 6. 失效法条: 不得作为依据引用
// =====================================================
console.log('\n=== 6. 失效法条(不得作为依据引用) ===');

const lawInvalid = siteSafe.laws.find((l) => Array.isArray(l.invalidArticles) && l.invalidArticles.length);
check('展示层里存在被标注失效的条文', !!lawInvalid);

if (lawInvalid) {
  // ⚠ 锁定它所在的那一章, 保证它一定进得了上下文
  const ctxInv = PORT_SITE_ANSWER.buildContext({
    question: '试用期最长多久',
    chapterId: lawInvalid.chapterId,
  });
  const invChips = ctxInv.invalidLegalBasis || [];
  const pool = ctxInv.legalBasisPool || [];

  check('失效条文被单独列进 invalidLegalBasis', invChips.length > 0, `实际 ${invChips.length} 条`);
  check(
    '失效条文不在 legalBasis 池里',
    !invChips.some((c) => pool.includes(c)),
    invChips.filter((c) => pool.includes(c)).join(', '),
  );
  check('有效条文仍然留在 legalBasis 池里', pool.length > 0);
  check('prompt 里明确标出了失效条文', ctxInv.user.includes('已标注失效'));

  // 拆分纯函数的正例
  const split = splitArticlesByValidity(lawInvalid);
  check('拆分纯函数把失效条号分到 invalid 组', split.invalid.length === lawInvalid.invalidArticles.length);
  check(
    '拆分纯函数把有效条号留在 valid 组',
    split.valid.every((a) => !lawInvalid.invalidArticles.includes(a)),
  );

  // ⚠ 反证: 去掉标记 -> 必须回到"有效"组(证明排除确实由标记驱动, 不是写死的)
  const splitNoMark = splitArticlesByValidity({ ...lawInvalid, invalidArticles: [] });
  check(
    '反证⑯ 通过: 去掉失效标记后条号回到有效组(排除由标记驱动)',
    splitNoMark.invalid.length === 0 && splitNoMark.valid.length === lawInvalid.articles.length,
    `invalid=${splitNoMark.invalid.length} valid=${splitNoMark.valid.length}`,
  );

  const baseInv = { ...base, answer: '建议核对现行有效条文后处理。' };

  // validate: 引用失效条文必须判红
  const invalidChip = invChips[0];
  const probsInvalid = PORT_SITE_ANSWER.validate({ ...baseInv, legalBasis: [invalidChip] }, ctxInv);
  check('引用失效条文判红', probsInvalid.some((p) => /已标注失效/.test(p)), probsInvalid.join('; '));

  // 负对照: 引用有效条文不判红
  const validChip = pool[0];
  const probsValid = PORT_SITE_ANSWER.validate({ ...baseInv, legalBasis: [validChip] }, ctxInv);
  check('引用有效条文不判红(负对照)', probsValid.length === 0, probsValid.join('; '));

  // 正文级检查: 把失效条文当依据引用要判红
  const proseBad = `根据《${lawInvalid.name}》${lawInvalid.invalidArticles[0]}，工作年限合并计算。`;
  const proseProbs = PORT_SITE_ANSWER.validate({ ...baseInv, answer: proseBad, legalBasis: [] }, ctxInv);
  check('正文里把失效条文当依据判红', proseProbs.some((p) => /已标注失效/.test(p)), proseProbs.join('; '));

  // 正文级检查的负对照: 说明"已失效"是正确用法, 不能判红
  const proseOk = `《${lawInvalid.name}》${lawInvalid.invalidArticles[0]}已标注失效，援引前应核对现行有效条文。`;
  const proseOkProbs = PORT_SITE_ANSWER.validate({ ...baseInv, answer: proseOk, legalBasis: [] }, ctxInv);
  check(
    '正文里说明"已失效"不判红(负对照)',
    !proseOkProbs.some((p) => /已标注失效/.test(p)),
    proseOkProbs.join('; '),
  );
}

// =====================================================
// 7. 期限/比例类数字: 必须来自依据材料
// =====================================================
console.log('\n=== 7. 期限/比例类数字(不许从先验知识里补) ===');

const ctxNum = PORT_SITE_ANSWER.buildContext({ question: '试用期最长多久', chapterId: 'p1c5' });
const allowedNums = new Set(ctxNum.allowedNumbers || []);
check('依据材料给出了数字白名单', allowedNums.size > 0, `实际 ${allowedNums.size} 个`);

const mustHave = ['1月', '2月', '6月'];
const missingNums = mustHave.filter((n) => !allowedNums.has(n));
check('试用期分档数字都在白名单里(1个月/2个月/6个月)', missingNums.length === 0, `缺: ${missingNums.join(', ')}`);

// 正例: 答案里的数字都在材料里 -> 不判红
const answerFromMaterial = '按合同期限分档, 三个月以上不满一年的最多一个月, 一年以上不满三年的最多两个月, 三年以上的最多六个月, 且试用期不超过合同期限的三分之一。';
const probsNumOk = PORT_SITE_ANSWER.validate({ ...base, answer: answerFromMaterial, legalBasis: [] }, ctxNum);
check('答案里的数字都在材料里 -> 不判红', probsNumOk.length === 0, probsNumOk.join('; '));

// 反证: 材料里没有的期限数字 -> 必须判红
const answerFakeNum = '试用期最长不得超过12个月。';
const probsNumFake = PORT_SITE_ANSWER.validate({ ...base, answer: answerFakeNum, legalBasis: [] }, ctxNum);
check(
  '反证⑰ 通过: 材料里没有的期限数字被判红',
  probsNumFake.some((p) => /依据材料里没有的期限/.test(p)),
  probsNumFake.join('; '),
);

// 反证: 阿拉伯数字与中文数字必须认成同一个数(否则会误判"引用材料里的同一个数字")
const answerArabic = '三年以上固定期限的劳动合同, 试用期最长6个月。';
const probsArabic = PORT_SITE_ANSWER.validate({ ...base, answer: answerArabic, legalBasis: [] }, ctxNum);
check(
  '反证⑱ 通过: 材料的"六个月"与答案的"6个月"认成同一个数',
  !probsArabic.some((p) => /依据材料里没有的期限/.test(p)),
  probsArabic.join('; '),
);

// 反证: **用户问句里的数字不能进白名单** —— 否则用户问"最长6个月吗", 模型答"6个月"就放行了
const ctxUserNum = PORT_SITE_ANSWER.buildContext({ question: '试用期最长12个月吗', chapterId: 'p1c5' });
check(
  '反证⑲ 通过: 用户问句里的数字不进白名单',
  !(ctxUserNum.allowedNumbers || []).includes('12月'),
  `白名单: ${(ctxUserNum.allowedNumbers || []).join(', ')}`,
);

// ⚠ 展示层端口**刻意不做**"照抄材料"阻断 —— 防它被加回来。
//   背景: 2026-11-28 实测, 模型把分档逐条列全(答案完全正确), 却因为逐字复述
//   **我们自己的**展示层文字被判成 422 —— 用户什么也拿不到。
//   版权风险由数据层(verify-site-safe)与出站层(outbound-guard)保证, 不靠这条。
const quoted = ctxNum.sourceTexts?.['qa-p1c5-01'] ?? '';
if (quoted) {
  const probsQuote = PORT_SITE_ANSWER.validate({ ...base, answer: quoted, legalBasis: [] }, ctxNum);
  check(
    '逐字复述展示层材料不判红(自有表述, 不是书内原文)',
    probsQuote.length === 0,
    probsQuote.join('; '),
  );
} else {
  skip('逐字复述展示层材料的判定', '上下文里没有 qa-p1c5-01 的文本');
}

// 端口规则里的"取决于+逐档"硬要求不能被删
check(
  '端口规则里有"取决于…逐档列出"的硬要求',
  /第一句必须是"取决于/.test(portSrc),
  '规则被删了 —— 模型会只回一个最大值',
);

// =====================================================
// 汇总
// =====================================================
fs.rmSync(OUT, { recursive: true, force: true });

console.log('\n════════ 汇总 ════════');
console.log(`  通过 ${pass} / 失败 ${fails.length}`);
if (fails.length) {
  console.log('\n❌ 失败项:');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
if (skipped) {
  console.log('\n⚠ 有断言未执行(缺书内原文语料) —— 这不算通过。');
  console.log('  在有内部素材层的机器上重跑本守卫才能得到完整结论。');
  process.exit(2);
}
console.log('  ✅ AI 出口边界完好');
