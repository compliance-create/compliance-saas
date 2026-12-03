/**
 * 展示层漂移守卫 —— 保证「入库产物」与「撰写源」不再悄悄分叉。
 *
 * ⚠⚠ 为什么需要这个守卫(2026-12-03 实测):
 *   `content/labour-guide/datasets/5-site-safe.json` 是**入库产物**(公开仓库里唯一的数据源),
 *   `content/labour-guide/data/site-safe/part-N.json` 是**本地撰写源**(版权红线, 不入库)。
 *   两份会分叉 —— 通常是**入库产物被人工修订得更准**(实测: 产假天数写成了法定口径、
 *   条号从第6条改成第7条), 撰写源还停在旧值。
 *   后果: 谁在本地跑一次 `build-site-safe.mjs`, 就会用**陈旧源覆盖已修订的产物**,
 *   而且**没有任何提示** —— 事实悄悄退回旧值, 条号修正被冲掉。
 *
 *   实测漂移: 7 处(全在 p4c6 产假那一章)。
 *
 * 本守卫管两件事:
 *   ① **产物完整性**(任何机器都能跑): 条数对得上 / 没有中文条号 / 没有书名 /
 *      图表只指向自绘 SVG / 依据是规范形式且归一幂等 / id 唯一。
 *   ② **产物 ↔ 源零漂移**(源在本地时跑): 源不在时**显式报「跳过」**, 不许假装绿。
 *
 * 反证: 用**合成树**(自己造一棵最小数据集)把 CLI 的两种行为都跑一遍 ——
 *   无漂移必须 exit 0, 有漂移必须 exit 1。
 *   合成树是必要的: 真数据的撰写源**不入库**, 别的机器上根本没有。
 *
 * 用法: node tests/unit/site-safe-drift.test.cjs [项目根目录]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-site-safe-' + process.pid);
const GUIDE = path.join(ROOT, 'content', 'labour-guide');
const PRODUCT = path.join(GUIDE, 'datasets', '5-site-safe.json');
const SRC_DIR = path.join(GUIDE, 'data', 'site-safe');
const BUILD_CLI = path.join(GUIDE, 'tools', 'build-site-safe.mjs');

let passed = 0;
let failed = 0;
let skipped = 0;
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function skip(name, detail) {
  skipped++;
  console.log('  ○ ' + name + '(跳过)' + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** 中文数字条号(不含阿拉伯) */
const CN_ARTICLE = /第[零〇一二两三四五六七八九十百千万]+条/;
/** 规范形式: 《规范名》 + 可选「第N条」(阿拉伯, 可多连) */
const CANON_RE = /^《[^《》]+》(第\d+(、\d+)*条)?$/;
/** 书名(出版物标识) —— 展示层里出现这个就是版权红线被踩 */
const BOOK_TITLE = 'AAA企业劳动用工';

const dataset = JSON.parse(fs.readFileSync(PRODUCT, 'utf8'));

// ============================================================
// 1. 产物完整性(任何机器都能跑)
// ============================================================
console.log('▶ 1 产物完整性');

/** 1.1 meta.counts 与实际条数一致 */
function checkCounts(ds) {
  const errs = [];
  const c = ds.meta && ds.meta.counts;
  if (!c) return ['meta.counts 不存在'];
  for (const k of ['chapters', 'tools', 'charts', 'risks', 'laws']) {
    const actual = Array.isArray(ds[k]) ? ds[k].length : 0;
    if (c[k] !== actual) errs.push(`meta.counts.${k} = ${c[k]}, 实际 ${actual} 条`);
  }
  return errs;
}

/** 1.2 产物里不许有中文条号 */
function checkNoChineseNumeral(ds) {
  const hits = [...new Set(JSON.stringify(ds).match(/第[零〇一二两三四五六七八九十百千万]+条/g) || [])];
  return hits.map((h) => `产物里还有中文条号「${h}」`);
}

/** 1.3 产物里不许有书名 / 不许有案例 */
function checkNoBookTitle(ds) {
  const errs = [];
  if (JSON.stringify(ds).indexOf(BOOK_TITLE) !== -1) errs.push('产物里出现了出版物标识(书名)');
  if ('cases' in ds) errs.push('产物里不该有 cases(案例是版权风险最高的部分)');
  return errs;
}

/** 1.4 图表只指向自绘 SVG */
function checkCharts(ds) {
  const errs = [];
  for (const c of ds.charts || []) {
    if (!String(c.svg || '').startsWith('assets/charts-redrawn/')) {
      errs.push(`图表 ${c.id} 的 svg 指向「${c.svg}」—— 只许指向自绘版`);
    }
  }
  return errs;
}

/** 1.5 依据是规范形式, 且归一幂等 */
function checkCitationForm(ds) {
  const errs = [];
  const seen = new Map();
  for (const [section, key] of [
    ['chapters', 'chapterId'],
    ['tools', 'id'],
    ['risks', 'id'],
    ['laws', 'id'],
  ]) {
    for (const item of ds[section] || []) {
      const id = item[key];
      if (seen.has(id)) errs.push(`${section}: id 重复 ${id}`);
      seen.set(id, true);
      for (const b of item.legalBasis || []) {
        if (!CANON_RE.test(b)) errs.push(`${section}/${id} 的依据「${b}」不是规范形式`);
        if (CN_ARTICLE.test(b)) errs.push(`${section}/${id} 的依据「${b}」条号用中文`);
      }
    }
  }
  for (const l of ds.laws || []) {
    for (const a of l.articles || []) {
      if (!/^第\d+(、\d+)*条$/.test(a)) errs.push(`law/${l.id} 的条号「${a}」不是阿拉伯形式`);
    }
  }
  return errs;
}

/** 1.6 风险/范本/法条的 id 必须能解析出章归属 */
function checkChapterBinding(ds) {
  const errs = [];
  const chapterIds = new Set((ds.chapters || []).map((c) => c.chapterId));
  for (const [section, key] of [
    ['tools', 'id'],
    ['risks', 'id'],
    ['laws', 'id'],
  ]) {
    for (const item of ds[section] || []) {
      const seg = String(item[key]).split('-')[1];
      if (!seg || !/^p\d+c\d+$/.test(seg)) {
        errs.push(`${section}/${item[key]} 的 id 解析不出章归属`);
        continue;
      }
      if (!chapterIds.has(seg)) errs.push(`${section}/${item[key]} 指向的章 ${seg} 不存在`);
    }
  }
  return errs;
}

{
  const errs = checkCounts(dataset);
  if (errs.length) bad('meta.counts 与实际条数一致', errs[0]);
  else
    ok(
      'meta.counts 与实际条数一致',
      `章 ${dataset.chapters.length} / 范本 ${dataset.tools.length} / 图 ${dataset.charts.length} / 风险 ${dataset.risks.length} / 法条 ${dataset.laws.length}`,
    );
}
{
  const errs = checkNoChineseNumeral(dataset);
  if (errs.length) bad('产物里没有中文条号', errs[0]);
  else ok('产物里没有中文条号');
}
{
  const errs = checkNoBookTitle(dataset);
  if (errs.length) bad('产物里没有书名 / 没有案例', errs[0]);
  else ok('产物里没有书名 / 没有案例');
}
{
  const errs = checkCharts(dataset);
  if (errs.length) bad('图表只指向自绘 SVG', errs[0]);
  else ok('图表只指向自绘 SVG');
}
{
  const errs = checkCitationForm(dataset);
  if (errs.length) bad('依据是规范形式且 id 唯一', errs[0]);
  else ok('依据是规范形式且 id 唯一');
}
{
  const errs = checkChapterBinding(dataset);
  if (errs.length) bad('条目 id 能解析出章归属', errs[0]);
  else ok('条目 id 能解析出章归属');
}

// ============================================================
// 2. CLI 行为(合成树, 任何机器都能跑)
// ============================================================
console.log('');
console.log('▶ 2 CLI 行为(合成树)');

/** 造一棵最小可构建的树: 1 章 + 0 范本/风险/法条 + 0 图表 */
function makeSyntheticTree(root) {
  fs.mkdirSync(path.join(root, 'datasets'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'site-safe'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tools'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'datasets', '4-solutions.json'),
    JSON.stringify({
      solutions: [
        {
          chapterId: 'p1c1',
          partNo: 1,
          partName: '测试篇',
          chapterNo: 1,
          chapterName: '测试章',
        },
      ],
    }),
    'utf8',
  );
  fs.writeFileSync(path.join(root, 'data', 'charts-redrawn.json'), '[]', 'utf8');
  fs.writeFileSync(
    path.join(root, 'data', 'site-safe', 'part-1.json'),
    JSON.stringify({
      chapters: [
        {
          chapterId: 'p1c1',
          title: '测试章',
          legalBasis: ['《劳动合同法》第七条'],
        },
      ],
      tools: [],
      risks: [],
      laws: [],
    }),
    'utf8',
  );
}

function runCli(root, args) {
  try {
    const out = execFileSync(process.execPath, [BUILD_CLI, '--root', root, ...args], {
      cwd: ROOT,
      stdio: 'pipe',
      encoding: 'utf8',
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status === undefined ? -1 : e.status, out: (e.stdout || '') + (e.stderr || '') };
  }
}

const SYN = path.join(WORK, 'syn');
makeSyntheticTree(SYN);

{
  const r = runCli(SYN, []);
  if (r.code !== 0) bad('CLI 能从撰写源构建出产物', r.out.slice(0, 200));
  else ok('CLI 能从撰写源构建出产物');
}
{
  const r = runCli(SYN, ['--check']);
  if (r.code !== 0) bad('CLI --check: 无漂移时必须 exit 0', r.out.slice(0, 200));
  else ok('CLI --check: 无漂移时 exit 0');
}
{
  // 制造漂移: 把产物里的依据改掉
  const p = path.join(SYN, 'datasets', '5-site-safe.json');
  const ds = JSON.parse(fs.readFileSync(p, 'utf8'));
  ds.chapters[0].title = '被人改过的标题';
  fs.writeFileSync(p, JSON.stringify(ds, null, 2), 'utf8');
  const r = runCli(SYN, ['--check']);
  if (r.code === 0) bad('CLI --check: 有漂移时必须 exit 1', '没报错');
  else ok('CLI --check: 有漂移时 exit 1', '退出码 ' + r.code);
}

// ============================================================
// 3. 产物 ↔ 撰写源 零漂移(源在本地时才跑)
// ============================================================
console.log('');
console.log('▶ 3 产物 ↔ 撰写源');

if (!fs.existsSync(SRC_DIR)) {
  skip(
    '零漂移比对',
    '本地没有 data/site-safe/ —— 撰写源按版权红线不入库, 只有本机才有。源缺失时**不做**漂移判定。',
  );
} else {
  const r = runCli(GUIDE, ['--check']);
  if (r.code !== 0) bad('产物与撰写源零漂移', r.out.slice(0, 400));
  else ok('产物与撰写源零漂移', 'node tools/build-site-safe.mjs --check');
}

// ============================================================
// 4. 反证: 判定函数必须能判红
// ============================================================
console.log('');
console.log('▶ 4 反证(改坏 → 判定必须报红)');

{
  const broken = JSON.parse(JSON.stringify(dataset));
  broken.risks[0].keyPoints = '这里写的是《劳动合同法》第三十九条';
  const errs = checkNoChineseNumeral(broken);
  if (errs.length) ok('反证1 产物里注入中文条号时判定报红', errs[0]);
  else bad('反证1 产物里注入中文条号时判定报红', '没报错');
}
{
  const broken = JSON.parse(JSON.stringify(dataset));
  broken.chapters[0].title = BOOK_TITLE + ' 第3章';
  const errs = checkNoBookTitle(broken);
  if (errs.length) ok('反证2 产物里注入书名时判定报红', errs[0]);
  else bad('反证2 产物里注入书名时判定报红', '没报错');
}
{
  const broken = JSON.parse(JSON.stringify(dataset));
  broken.meta.counts.risks = broken.risks.length + 1;
  const errs = checkCounts(broken);
  if (errs.length) ok('反证3 meta.counts 对不上时判定报红', errs[0]);
  else bad('反证3 meta.counts 对不上时判定报红', '没报错');
}
{
  const broken = JSON.parse(JSON.stringify(dataset));
  broken.charts[0].svg = 'assets/charts/chart-01.png';
  const errs = checkCharts(broken);
  if (errs.length) ok('反证4 图表指向出版物原图时判定报红', errs[0]);
  else bad('反证4 图表指向出版物原图时判定报红', '没报错');
}
{
  // 反证5: 依据不是规范形式 → 必须报红
  const broken = JSON.parse(JSON.stringify(dataset));
  broken.risks[0].legalBasis = ['相关单行法'];
  const errs = checkCitationForm(broken);
  if (errs.length) ok('反证5 依据写成泛指形式时判定报红', errs[0]);
  else bad('反证5 依据写成泛指形式时判定报红', '没报错');
}

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 跳过 ${skipped} / 共 ${passed + failed + skipped}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed ? 1 : 0);
