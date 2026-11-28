#!/usr/bin/env node
/**
 * 四大件数据集守卫。
 *
 * 验四件事:
 *   1. **交叉引用完整性** —— solutions 里的 chartIds/toolIds/tableIds/lawIds/qaIds/
 *      caseIds/assessmentIds 必须都能在对应数据集里找到(悬空引用 = 接入时会静默丢内容)。
 *   2. **id 唯一** —— 同一个 id 不能出现两次(否则引用会指错)。
 *   3. **资产真实存在** —— 每张流程图的 PNG 文件必须在磁盘上, 且不是空白页。
 *   4. **没有页眉页脚污染** —— 全量扫所有文本字段, 出现页脚/页码残留就报出来。
 *
 * 另外顺手验一条**打包硬约束**: 本目录下所有文件名必须纯 ASCII
 * (scripts/make-zip.cjs 打完包会硬守卫, 非 ASCII 直接 exit 1, 部署会断)。
 *
 * 用法: node tools/verify-datasets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let pass = 0;
const fails = [];
function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fails.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const ds = (f) => read(path.join(ROOT, 'datasets', f));

// ⚠ 本守卫检查的对象**就是内部素材层**(四大件 + 书页扫描图清单)。
//   本仓库是 public, 书内原文按版权要求不进版本库(见根 .gitignore),
//   所以别人克隆仓库后这些文件不存在 —— 此时本守卫**没有可检查的对象**。
//   → 明确提示并退出(退出码 2 = "未检查"), 不能假装通过(退出码 0)。
//   退出码约定: 0 = 全部通过; 1 = 有失败项; 2 = 缺前置数据, 未检查。
{
  const need = [
    'datasets/1-charts-tools.json',
    'datasets/2-surveys.json',
    'datasets/3-qa.json',
    'datasets/4-solutions.json',
    'assets/charts/manifest.json',
  ];
  const missing = need.filter((f) => !fs.existsSync(path.join(ROOT, f)));
  if (missing.length) {
    console.log('════════ 四大件数据集守卫 ════════');
    console.log('');
    console.log('  ⚠ 内部素材层(书内原文)不在本机 —— 本守卫未执行。');
    console.log('    原因: 本仓库是 public, 书内原文按版权要求**不进版本库**(见根 .gitignore)。');
    console.log('    本守卫检查的就是内部素材层, 没有它就没有可检查的对象。');
    console.log('    需要完整校验时, 请在有原文的机器上跑。');
    console.log('    缺失: ' + missing.join(', '));
    console.log('');
    console.log('  (退出码 2 = 未检查; 不是"通过")');
    process.exit(2);
  }
}

const chartsTools = ds('1-charts-tools.json');
const surveys = ds('2-surveys.json');
const qa = ds('3-qa.json');
const solutions = ds('4-solutions.json');
const manifest = ds('manifest.json');
const chartManifest = read(path.join(ROOT, 'assets', 'charts', 'manifest.json'));

// ---------- 1. 收集所有 id ----------
console.log('=== 1. id 唯一性 ===');
const buckets = {
  chart: chartsTools.charts.map((x) => x.id),
  tool: chartsTools.tools.map((x) => x.id),
  table: chartsTools.tables.map((x) => x.id),
  qa: qa.qa.map((x) => x.id),
  focus: qa.focuses.map((x) => x.id),
  case: qa.cases.map((x) => x.id),
  law: solutions.laws.map((x) => x.id),
  solution: solutions.solutions.map((x) => x.id),
};
for (const [k, v] of Object.entries(buckets)) {
  const dup = v.filter((x, i) => v.indexOf(x) !== i);
  check(`${k} 的 id 唯一`, dup.length === 0, dup.slice(0, 5).join(','));
}
const surveyIds = surveys.surveys.flatMap((s) => s.questions.map((q) => q.id));
{
  const dup = surveyIds.filter((x, i) => surveyIds.indexOf(x) !== i);
  check('问卷题的 id 唯一', dup.length === 0, dup.slice(0, 5).join(','));
}

const sets = {
  chart: new Set(buckets.chart),
  tool: new Set(buckets.tool),
  table: new Set(buckets.table),
  qa: new Set(buckets.qa),
  case: new Set(buckets.case),
  law: new Set(buckets.law),
  assessment: new Set(
    surveys.surveys
      .find((s) => s.id === 'chapter-assessment')
      .questions.map((q) => q.id),
  ),
};

// ---------- 2. 交叉引用 ----------
console.log('\n=== 2. 交叉引用完整性 ===');
const refs = [
  ['chartIds', solutions.solutions.flatMap((s) => s.chartIds), sets.chart],
  ['toolIds', solutions.solutions.flatMap((s) => s.toolIds), sets.tool],
  ['tableIds', solutions.solutions.flatMap((s) => s.tableIds), sets.table],
  ['lawIds', solutions.solutions.flatMap((s) => s.lawIds), sets.law],
  ['qaIds', solutions.solutions.flatMap((s) => s.qaIds), sets.qa],
  ['caseIds', solutions.solutions.flatMap((s) => s.caseIds), sets.case],
  ['assessmentIds', solutions.solutions.flatMap((s) => s.assessmentIds), sets.assessment],
];
for (const [name, list, set] of refs) {
  const dangling = [...new Set(list)].filter((x) => !set.has(x));
  check(`${name} 无悬空引用`, dangling.length === 0, dangling.slice(0, 5).join(','));
}
// 反向: 每条问答/案例/法条都至少被一个 solution 引到
const referenced = new Set(refs.flatMap(([, list]) => list));
for (const [k, set] of Object.entries(sets)) {
  if (k === 'chart' || k === 'tool' || k === 'table') continue; // 图表工具由 manifest 单列
  const orphan = [...set].filter((id) => !referenced.has(id));
  check(`${k} 没有孤儿条目`, orphan.length === 0, orphan.slice(0, 5).join(','));
}

// ---------- 3. 资产 ----------
console.log('\n=== 3. 流程图资产 ===');
check('manifest 条数 = 数据集条数', chartManifest.length === chartsTools.charts.length);
let missing = 0;
let tiny = 0;
for (const c of chartsTools.charts) {
  const m = chartManifest.find((x) => x.id === c.id);
  if (!m) {
    missing++;
    continue;
  }
  const p = path.join(ROOT, 'assets', 'charts', m.file);
  if (!fs.existsSync(p)) {
    missing++;
    continue;
  }
  const size = fs.statSync(p).size;
  if (size < 5000) tiny++;
  if (size !== m.bytes) missing++; // 清单与实际大小对不上
}
check('每张图的 PNG 都在磁盘上且大小与清单一致', missing === 0, `异常 ${missing} 个`);
check('没有过小的图(可能是空白页)', tiny === 0, `${tiny} 张`);
check('图名全是 ASCII', chartManifest.every((m) => /^[A-Za-z0-9._-]+$/.test(m.file)));
check('图名带序号且连续', chartManifest.every((m, i) => m.file === `chart-${String(i + 1).padStart(2, '0')}.png`));

// ---------- 4. 页眉页脚污染 ----------
console.log('\n=== 4. 页眉页脚污染扫描 ===');
const POLLUTION = [
  { re: /企业劳动用工风险管理实操指南/, name: '页脚文字' },
  { re: /第[一二三四五六七八九]篇\s+.*·\s*第[一二三四五六七八九十]+章/, name: '页眉(篇·章)' },
  { re: /摸底小测\s*\d/, name: '摸底小测页眉' },
  { re: /^\s*\d{1,3}企业劳动用工风险管理实操指南/, name: '页码+页脚连排' },
];
const textPaths = [];
const walk = (node, pathStr, inMeta = false) => {
  if (typeof node === 'string') {
    // meta 里写着的书名本身含"企业劳动用工风险管理实操指南", 不是污染 -> 跳过
    if (inMeta) return;
    textPaths.push([pathStr, node]);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => walk(v, `${pathStr}[${i}]`, inMeta));
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) walk(v, `${pathStr}.${k}`, inMeta || k === 'meta');
  }
};
walk({ chartsTools, surveys, qa, solutions }, '');
let polluted = 0;
const seenPollution = new Set();
for (const [p, t] of textPaths) {
  for (const rule of POLLUTION) {
    if (rule.re.test(t)) {
      polluted++;
      if (!seenPollution.has(rule.name)) {
        seenPollution.add(rule.name);
        console.log(`    ⚠ ${rule.name} @ ${p}: ${JSON.stringify(t.slice(0, 70))}`);
      }
    }
  }
}
check('所有文本字段没有页眉页脚残留', polluted === 0, `${polluted} 处`);

// ---------- 5. 每条都有定位 ----------
console.log('\n=== 5. 条目定位 ===');
const noChapter = [
  ...chartsTools.charts.filter((x) => !x.chapterId).map((x) => x.id),
  ...chartsTools.tools.filter((x) => !x.chapterId).map((x) => x.id),
  ...chartsTools.tables.filter((x) => !x.chapterId).map((x) => x.id),
  ...qa.qa.filter((x) => !x.chapterId).map((x) => x.id),
  ...qa.cases.filter((x) => !x.chapterId).map((x) => x.id),
  ...solutions.laws.filter((x) => !x.chapterId).map((x) => x.id),
];
check('每条都有 chapterId', noChapter.length === 0, noChapter.slice(0, 5).join(','));
const noPage = qa.qa.filter((x) => x.pdfPage == null).map((x) => x.id);
check('问答都有 pdfPage', noPage.length === 0, noPage.slice(0, 5).join(','));

// ---------- 6. manifest 对齐 ----------
console.log('\n=== 6. manifest 对齐 ===');
check('manifest 列了 4 件', manifest.datasets.length === 4);
for (const d of manifest.datasets) {
  const p = path.join(ROOT, 'datasets', d.file);
  check(`${d.file} 存在`, fs.existsSync(p));
  check(`${d.file} 的 id 与文件名对得上`, d.file.startsWith(d.id === 'charts-tools' ? '1-' : ''));
}
check('manifest 声明的端口数 = 4 + 1', manifest.aiPorts.length === 5);

// ---------- 7. 文件名 ASCII(打包硬约束) ----------
console.log('\n=== 7. 目录文件名必须 ASCII(打包硬守卫) ===');
const nonAscii = [];
const walkDir = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (/[^\x00-\x7F]/.test(e.name)) nonAscii.push(path.relative(ROOT, full));
    if (e.isDirectory()) walkDir(full);
  }
};
walkDir(ROOT);
check('本目录下所有文件名/目录名都是 ASCII', nonAscii.length === 0, nonAscii.slice(0, 8).join(','));

console.log(`\n通过 ${pass} 项`);
if (fails.length) {
  console.log(`失败 ${fails.length} 项:`);
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('✅ 全部通过');
