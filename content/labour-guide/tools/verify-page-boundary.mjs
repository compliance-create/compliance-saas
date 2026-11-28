// =====================================================
// 页面文字边界守卫 (2026-11-28)
//
// 回答一个问题: **公开页面(/labour-guide)渲染出去的文字, 会不会包含
// 第三方出版物的原文?**
//
// 与上游 `verify-site-safe.mjs` 的分工:
//   上游守的是「**数据集本身**」(发布前跑, 数据没被污染);
//   本守卫守的是「**从数据集到页面**」这一段(代码层, 将来可能被改坏)。
//
// ⚠ 必须有**反证**: 只测正例的话, 一个恒绿的守卫也能通过。
//   本文件含 4 条反证:
//     ① 内部素材层的原文 → 必须被运行时护栏拦下(抛错)
//     ② 书名/出版物标识 → 必须被拦下
//     ③ 展示层自己的文字 → 必须**不被**误伤
//     ④ 页面数据源断言 → 页面用的封装层必须只读展示层
//
// 用法: node content/labour-guide/tools/verify-page-boundary.mjs
//       (cwd = 仓库根)
// =====================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------- 定位仓库根 ----------
// ⚠ 不能只靠"从脚本位置往上数三级": 脚本被复制到别处(比如临时副本、CI 工作目录)时,
//   那个算法会指向错误的目录, 于是**读到了别的副本的原文层** ——
//   降级分支就不会触发, 还会给出"反证通过"的假象。
// 所以: 先看环境变量, 再**向上查找标记文件**(content/labour-guide/datasets/5-site-safe.json),
//   找不到才退回相对路径算法。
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
  // 兜底: 相对自身位置(脚本正常住在 content/labour-guide/tools/ 时正确)
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

const ROOT = resolveRoot();
const LG = path.join(ROOT, 'content', 'labour-guide');

let pass = 0;
let fail = 0;
function ok(msg) {
  pass++;
  console.log(`  ✓ ${msg}`);
}
function bad(msg) {
  fail++;
  console.log(`  ✗ ${msg}`);
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const readText = (p) => fs.readFileSync(p, 'utf8');

console.log('════════ 页面文字边界守卫 ════════\n');

const site = readJson(path.join(LG, 'datasets', '5-site-safe.json'));
// ⚠ 内部素材层可能不在本机(public 仓库里按版权要求不收书内原文)。
//   反证①/①b 需要拿书内原文当"越界内容"样本 —— 缺原文时无法构造, 明确标注跳过。
const HAS_INTERNAL = fs.existsSync(path.join(LG, 'datasets', '3-qa.json'));
const qa = HAS_INTERNAL ? readJson(path.join(LG, 'datasets', '3-qa.json')) : null;
const sol = HAS_INTERNAL ? readJson(path.join(LG, 'datasets', '4-solutions.json')) : null;
if (!HAS_INTERNAL) {
  console.log('');
  console.log('  ⚠ 内部素材层(书内原文)不在本机 —— 反证①/①b 已跳过。');
  console.log('    原因: 本仓库是 public, 书内原文按版权要求**不进版本库**(见根 .gitignore)。');
  console.log('    这两条反证验的是"护栏能拦住书内原文", 没有原文就构造不出越界样本。');
}

// ============================================================
// 1. 页面只读展示层 —— 源码级断言
// ============================================================
console.log('【1】页面数据源必须是展示层');

const facade = readText(path.join(ROOT, 'src', 'lib', 'labour-guide.ts'));
const adapter = readText(path.join(ROOT, 'src', 'lib', 'labour-guide-source.ts'));

// 页面封装层不得直接读内部层数据集
const internalFiles = ['1-charts-tools.json', '2-surveys.json', '3-qa.json', '4-solutions.json'];
let leakedInternal = [];
for (const f of internalFiles) {
  if (facade.includes(f)) leakedInternal.push(`src/lib/labour-guide.ts -> ${f}`);
  if (adapter.includes(f)) leakedInternal.push(`src/lib/labour-guide-source.ts -> ${f}`);
}
if (leakedInternal.length === 0) {
  ok('页面封装层没有引用任何内部素材层数据集');
} else {
  bad(`页面封装层引用了内部素材层: ${leakedInternal.join(', ')}`);
}

// 适配层只允许导出展示层相关的东西
if (adapter.includes('loadDatasets') || adapter.includes('getChapterContext') || adapter.includes('searchQa')) {
  bad('适配层导出了内部层入口(loadDatasets/getChapterContext/searchQa)');
} else {
  ok('适配层没有导出任何内部层入口');
}

// 页面代码不得 import 内部层
const pageDir = path.join(ROOT, 'src', 'app', '(marketing)', 'labour-guide');
function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}
const pageFiles = walk(pageDir);
let pageLeak = [];
for (const f of pageFiles) {
  const txt = readText(f);
  for (const f2 of internalFiles) if (txt.includes(f2)) pageLeak.push(`${path.relative(ROOT, f)} -> ${f2}`);
  if (/from\s+['"].*labour-guide\/ai['"]/.test(txt)) {
    pageLeak.push(`${path.relative(ROOT, f)} -> 直接 import content 层`);
  }
}
if (pageLeak.length === 0) {
  ok(`页面文件(${pageFiles.length} 个)没有引用内部素材层`);
} else {
  bad(`页面文件引用了内部素材层: ${pageLeak.join(', ')}`);
}

// ============================================================
// 2. 页面上的文字全部能在展示层找到(模拟运行时护栏)
// ============================================================
console.log('\n【2】展示层文字白名单');

// 复刻 src/lib/labour-guide.ts 的 collectAllowedText 逻辑
const allow = new Set();
const add = (v) => {
  if (typeof v === 'string' && v.length > 0) allow.add(v);
};
const addAll = (a) => (Array.isArray(a) ? a.forEach(add) : undefined);
for (const c of site.chapters) {
  add(c.title); add(c.summary); add(c.chapterName); add(c.chapterTitle); add(c.partName);
  addAll(c.keyActions); addAll(c.legalBasis);
}
for (const t of site.tools) {
  add(t.name); add(t.purpose); add(t.usage); addAll(t.legalBasis); addAll(t.redFlags);
  for (const f of t.fields) { add(f.label); add(f.hint); }
}
for (const c of site.charts) { add(c.title); add(c.subtitle); add(c.sourceNote); addAll(c.legalBasis); }
for (const r of site.risks) { add(r.topic); add(r.issue); add(r.action); addAll(r.legalBasis); }
for (const l of site.laws) { add(l.name); add(l.point); addAll(l.articles); }

ok(`白名单收集到 ${allow.size} 条展示层字符串`);

// 展示层自身不得含出版物标识
const PUBLICATION_PATTERNS = [/实操指南/, /本书/, /出版社/, /作者/, /ISBN/];
let pubHit = [];
for (const [k, v] of allow) {
  for (const re of PUBLICATION_PATTERNS) if (re.test(v)) pubHit.push(`${re} :: ${k.slice(0, 40)}`);
}
if (pubHit.length === 0) {
  ok('展示层字符串里没有出版物标识(书名/本书/出版社/作者/ISBN)');
} else {
  bad(`展示层含出版物标识 ${pubHit.length} 处: ${pubHit.slice(0, 3).join(' | ')}`);
}

// ============================================================
// 3. 反证 —— 护栏必须能判红
// ============================================================
console.log('\n【3】反证: 护栏必须能拦下越界内容');

// 复刻运行时护栏 assertPageText 的判定
function wouldBlock(strings) {
  for (const s of strings) {
    if (typeof s !== 'string') continue;
    const t = s.trim();
    if (t.length === 0) continue;
    if (!allow.has(t)) return t;
  }
  return null;
}

// 反证 ①: 内部素材层的答疑原文
if (HAS_INTERNAL) {
  const internalAnswer = qa.qa[0].answer;
  const blocked1 = wouldBlock([internalAnswer]);
  if (blocked1) {
    ok(`反证① 通过: 内部层答疑原文被拦下(片段: ${blocked1.slice(0, 24)}…)`);
  } else {
    bad('反证① 失败: 内部层答疑原文竟然通过了护栏 —— 护栏可能恒绿');
  }

  // 反证 ①b: 内部层解决方案正文(字段是 body, 不是 summary/guidance)
  const internalSolution = sol.solutions[0].body ?? '';
  if (internalSolution) {
    const blocked1b = wouldBlock([internalSolution]);
    if (blocked1b) ok(`反证①b 通过: 内部层解决方案正文被拦下(片段: ${blocked1b.slice(0, 24)}…)`);
    else bad('反证①b 失败: 内部层解决方案正文通过了护栏');
  } else {
    bad('反证①b 无法执行: 内部层解决方案没有 body 字段 —— 护栏这条路径没验到');
  }
}

// 反证 ②: 出版物标识
const withBookTitle = '依据《AAA企业劳动用工风险管理实操指南》第 12 页整理';
const blocked2 = wouldBlock([withBookTitle]);
if (blocked2) ok('反证② 通过: 含书名的文字被拦下');
else bad('反证② 失败: 含书名的文字通过了护栏');

// 反证 ③: 展示层自己的文字不得被误伤(负对照)
let falsePositives = [];
for (const c of site.chapters) {
  if (wouldBlock([c.title, c.summary, ...c.keyActions, ...c.legalBasis])) falsePositives.push(c.chapterId);
  for (const t of c.toolIds) {
    const tool = site.tools.find((x) => x.id === t);
    if (!tool) continue;
    if (wouldBlock([tool.name, tool.purpose, tool.usage, ...tool.fields.map((f) => f.label), ...tool.fields.map((f) => f.hint)])) {
      falsePositives.push(tool.id);
    }
  }
  for (const r of c.riskIds) {
    const risk = site.risks.find((x) => x.id === r);
    if (!risk) continue;
    if (wouldBlock([risk.topic, risk.issue, risk.action, ...risk.legalBasis])) falsePositives.push(risk.id);
  }
  for (const l of site.laws) {
    if (l.chapterId !== c.chapterId) continue;
    if (wouldBlock([l.name, l.point, ...l.articles])) falsePositives.push(l.id);
  }
}
if (falsePositives.length === 0) {
  ok('反证③ 通过: 展示层自己的文字全部未被误伤');
} else {
  bad(`反证③ 失败: ${falsePositives.length} 条展示层文字被误伤(护栏过严): ${falsePositives.slice(0, 5).join(', ')}`);
}

// 反证 ④: 页面只引用自绘 SVG
console.log('\n【4】页面图表引用边界');
const chartRoute = readText(path.join(ROOT, 'src', 'app', 'api', 'labour-guide', 'chart', '[id]', 'route.ts'));
if (!chartRoute.includes('charts-redrawn')) {
  bad('图表路由没有指向 charts-redrawn 目录');
} else {
  ok('图表路由固定指向 charts-redrawn(自绘目录), 不是参数');
}
if (chartRoute.includes('chart-\\d{2}')) {
  ok('图表 id 有白名单正则(挡目录穿越)');
} else {
  bad('图表 id 没有白名单正则 —— 可能存在目录穿越风险');
}
if (chartRoute.includes('assets') && chartRoute.includes("'charts'")) {
  bad('图表路由里出现了 assets/charts(书页扫描图目录)');
} else {
  ok('图表路由没有指向 assets/charts(出版物扫描图目录)');
}

// 页面里的 img src 必须走 API 路由
let badSrc = [];
for (const f of pageFiles) {
  const txt = readText(f);
  const m = txt.match(/src=\{[^}]*\}/g) || [];
  for (const s of m) {
    if (s.includes('assets/charts/')) badSrc.push(`${path.relative(ROOT, f)}: ${s}`);
  }
}
if (badSrc.length === 0) ok('页面 img 的 src 没有直接指向 assets/charts');
else bad(`页面直接引用了扫描图: ${badSrc.join(', ')}`);

// ============================================================
console.log('\n════════ 汇总 ════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail > 0) {
  console.log('  ❌ 页面文字边界存在缺口');
  process.exit(1);
}
console.log('  ✅ 页面文字边界完好');
