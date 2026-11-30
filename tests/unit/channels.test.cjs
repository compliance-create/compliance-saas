// ============================================================
// 渠道链接规范 · 单测
// ============================================================
// 测什么:
//   1. channels.json 能解析、渠道数量够用
//   2. 每个 id 唯一、且符合 ^[a-z0-9_]+$ (不能有中文/空格)
//   3. medium 都在允许集合里 (只有 6 个)
//   4. landing 都是站内路径, 且不含 /admin、/dashboard
//   5. campaign 符合 ^\d{4}q[1-4]_[a-z0-9_]+$
//   6. 生成的链接里三个 utm 参数齐全, 且**只编码一次**
//      (query 解一次拿到原值, 再解一次会坏 → 反证没有双重编码)
//   7. 同一个渠道两次生成的链接**完全一致** (链接要稳定可复用)
//   8. 脚本 --md 能跑通, 且每个渠道都出现
//   9. 文档里的渠道清单和脚本输出**逐条一致**
//
// ★ 关于「测试跑在裸 node 里读不到 TS」:
//   src/lib/channels.ts 是 TS, node 直接 require 不了。
//   这里用项目里已有的 typescript(Next.js 自带的 devDependency, 不新增依赖)
//   在**内存里**把它转译成 CommonJS 再加载 —— 不落任何构建产物,
//   也不跑 npm run build。
//   这样单测调的是**真正的 TS 实现**, 能和脚本实现逐条比对,
//   而不是拿 JSON 在测试里重算一遍糊弄过去。
//
// 用法: node tests/unit/channels.test.cjs <项目根目录>
//   (不给就默认取本文件上两级目录)
// ============================================================
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const Module = require('module');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const JSON_PATH = path.join(ROOT, 'src', 'lib', 'channels.json');
const TS_PATH = path.join(ROOT, 'src', 'lib', 'channels.ts');
const SCRIPT_PATH = path.join(ROOT, 'scripts', 'gen-channel-links.cjs');
const DOC_PATH = path.join(ROOT, 'docs', 'CHANNELS.md');

const ALLOWED_MEDIUMS = ['social', 'content', 'cpc', 'seo', 'partner', 'offline'];
// 线上已存在的落地页。**加新渠道前先把页面建出来, 再把路径登记到这里**,
// 否则投放出去的就是一批 404 链接(2026-11-15 加行业页/场景页时同步更新)。
const LIVE_LANDINGS = [
  '/',
  '/pricing',
  '/method',
  '/cases',
  '/about',
  '/register',
  '/industries',
  '/industries/catering',
  '/industries/retail',
  '/industries/service',
  '/industries/tech',
  '/industries/construction',
  '/industries/manufacturing',
  '/partner-check',
];

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

// ------------------------------------------------------------
// 在内存里把 TS 模块转译成 CommonJS 并加载
// (不落盘、不跑 build、不新增依赖)
// ------------------------------------------------------------
function loadTsModule(tsPath) {
  const tsResolved = require.resolve('typescript', { paths: [path.dirname(tsPath)] });
  const ts = require(tsResolved);
  const src = fs.readFileSync(tsPath, 'utf8');
  const out = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
    fileName: tsPath,
  }).outputText;
  const m = new Module(tsPath, null);
  m.filename = tsPath;
  m.paths = Module._nodeModulePaths(path.dirname(tsPath));
  m._compile(out, tsPath);
  return m.exports;
}

console.log('▶ 渠道数据');
ok(fs.existsSync(JSON_PATH), 'channels.json 存在', JSON_PATH);
ok(fs.existsSync(TS_PATH), 'channels.ts 存在', TS_PATH);
ok(fs.existsSync(SCRIPT_PATH), '生成器脚本存在', SCRIPT_PATH);
ok(fs.existsSync(DOC_PATH), '文档存在', DOC_PATH);

let data = null;
try {
  data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
  ok(true, 'channels.json 能解析');
} catch (e) {
  ok(false, 'channels.json 能解析', e && e.message);
}
if (!data) {
  console.log('\n数据都读不出来，后面没法测了。');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  process.exit(1);
}

const channels = Array.isArray(data.channels) ? data.channels : [];
ok(channels.length >= 12, '渠道数量 >= 12', channels.length);
// 上限是防"复制粘贴出几十条重复渠道", 不是限制增长:
// 2026-11-15 行业落地页上线后, 6 个行业各一条链接 + 场景页/核查页, 从 16 条涨到 25 条。
ok(channels.length <= 40, '渠道数量 <= 40(防重复注水)', channels.length);
ok(typeof data.baseUrl === 'string' && /^https:\/\//.test(data.baseUrl), 'baseUrl 是 https 地址', data.baseUrl);

console.log('\n▶ 渠道 id 规范');
const ids = channels.map((c) => c.id);
const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
ok(dupIds.length === 0, '所有 id 唯一', dupIds.join(','));
const badId = channels.filter((c) => !/^[a-z0-9_]+$/.test(String(c.id)));
ok(badId.length === 0, '每个 id 都符合 ^[a-z0-9_]+$', badId.map((c) => c.id).join(','));
// 单独再钉一遍: id 里不许出现中文 / 空格 / 各种空白
const withCjk = channels.filter((c) => /[\u4e00-\u9fff]/.test(String(c.id)));
ok(withCjk.length === 0, 'id 里没有中文', withCjk.map((c) => c.id).join(','));
const withSpace = channels.filter((c) => /\s/.test(String(c.id)));
ok(withSpace.length === 0, 'id 里没有空格', withSpace.map((c) => c.id).join(','));
const badName = channels.filter((c) => !String(c.name || '').trim());
ok(badName.length === 0, '每个渠道都有中文名');
const badOwner = channels.filter((c) => !String(c.owner || '').trim());
ok(badOwner.length === 0, '每个渠道都有负责人');
const badNote = channels.filter((c) => !String(c.note || '').trim());
ok(badNote.length === 0, '每个渠道都有投放说明');

console.log('\n▶ utm_medium 白名单');
const badMedium = channels.filter((c) => !ALLOWED_MEDIUMS.includes(c.medium));
ok(badMedium.length === 0, 'medium 都在允许集合里', badMedium.map((c) => c.id + ':' + c.medium).join(','));

console.log('\n▶ 落地页规范');
const badLanding = channels.filter((c) => !String(c.landing || '').startsWith('/'));
ok(badLanding.length === 0, 'landing 都以 / 开头', badLanding.map((c) => c.id + ':' + c.landing).join(','));
const adminLanding = channels.filter((c) => /\/admin|\/dashboard/.test(String(c.landing || '')));
ok(adminLanding.length === 0, 'landing 不含 /admin、/dashboard', adminLanding.map((c) => c.id + ':' + c.landing).join(','));
const notLive = channels.filter((c) => !LIVE_LANDINGS.includes(c.landing));
ok(notLive.length === 0, 'landing 都是线上已存在的页面', notLive.map((c) => c.id + ':' + c.landing).join(','));

console.log('\n▶ utm_campaign 格式');
const badCampaign = channels.filter((c) => !/^\d{4}q[1-4]_[a-z0-9_]+$/.test(String(c.campaign || '')));
ok(badCampaign.length === 0, 'campaign 符合 ^\\d{4}q[1-4]_[a-z0-9_]+$', badCampaign.map((c) => c.id + ':' + c.campaign).join(','));

// ------------------------------------------------------------
// 加载真正的实现: TS 侧 + 脚本侧
// ------------------------------------------------------------
let tsMod = null;
try {
  tsMod = loadTsModule(TS_PATH);
  ok(true, 'channels.ts 能在内存里转译并加载');
} catch (e) {
  ok(false, 'channels.ts 能在内存里转译并加载', e && e.message);
}
let cli = null;
try {
  cli = require(SCRIPT_PATH);
  ok(true, '生成器脚本能加载');
} catch (e) {
  ok(false, '生成器脚本能加载', e && e.message);
}

if (!tsMod || !cli) {
  console.log('\n实现加载失败，后面没法测了。');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  process.exit(1);
}

const buildTs = tsMod.buildTrackedUrl;
ok(typeof buildTs === 'function', 'TS 侧导出 buildTrackedUrl');
ok(typeof tsMod.getChannel === 'function', 'TS 侧导出 getChannel');
ok(typeof tsMod.listChannels === 'function', 'TS 侧导出 listChannels');
ok(Array.isArray(tsMod.KNOWN_UTM_SOURCES), 'TS 侧导出 KNOWN_UTM_SOURCES');
ok(
  tsMod.KNOWN_UTM_SOURCES.length === channels.length &&
    channels.every((c) => tsMod.KNOWN_UTM_SOURCES.indexOf(c.id) >= 0),
  'KNOWN_UTM_SOURCES 覆盖全部渠道 id',
  JSON.stringify(tsMod.KNOWN_UTM_SOURCES),
);
ok(tsMod.getChannel(ids[0]) && tsMod.getChannel(ids[0]).id === ids[0], 'getChannel 能按 id 取到渠道');
ok(tsMod.getChannel('__not_a_channel__') === undefined, 'getChannel 取不到时返回 undefined');
ok(tsMod.listChannels().length === channels.length, 'listChannels 返回全部渠道');

console.log('\n▶ 链接生成: 三个 utm 参数齐全 + 只编码一次');
let allParamsOk = true;
let allStable = true;
let tsVsCliSame = true;
const detail = [];
for (const c of channels) {
  const url = buildTs(c);
  const url2 = buildTs(c);
  if (url !== url2) allStable = false;
  const cliUrl = cli.buildTrackedUrl(c);
  if (cliUrl !== url) { tsVsCliSame = false; detail.push(c.id + ': TS≠脚本'); }

  const u = new URL(url);
  const sp = u.searchParams;
  if (sp.get('utm_source') !== c.id) { allParamsOk = false; detail.push(c.id + ': source=' + sp.get('utm_source')); }
  if (sp.get('utm_medium') !== c.medium) { allParamsOk = false; detail.push(c.id + ': medium=' + sp.get('utm_medium')); }
  if (sp.get('utm_campaign') !== c.campaign) { allParamsOk = false; detail.push(c.id + ': campaign=' + sp.get('utm_campaign')); }
  if (u.pathname !== c.landing) { allParamsOk = false; detail.push(c.id + ': path=' + u.pathname); }
  if (u.origin !== data.baseUrl) { allParamsOk = false; detail.push(c.id + ': origin=' + u.origin); }

  // 只编码一次的直接证据: 原始 query 里没有 %25, 解一次就是字面量
  const rawQuery = url.slice(url.indexOf('?') + 1);
  const decodedOnce = decodeURIComponent(rawQuery);
  if (decodedOnce.indexOf('utm_source=' + c.id) < 0) { allParamsOk = false; detail.push(c.id + ': 解一次拿不到 source'); }
  if (decodedOnce.indexOf('%25') >= 0) { allParamsOk = false; detail.push(c.id + ': query 里有 %25'); }
}
ok(allParamsOk, '每个渠道的链接: 三参数齐全 + 落地页/域名正确 + query 只编码一次', detail.slice(0, 5).join(' | '));
ok(allStable, '同一个渠道两次生成的链接完全一致(链接稳定可复用)');
ok(tsVsCliSame, 'TS 侧 buildTrackedUrl 和脚本 buildTrackedUrl 输出完全一致', detail.filter((d) => d.indexOf('≠') > 0).slice(0, 3).join(' | '));

// ★ 反证双重编码: 用一个「含 % 的值」探针
//   编码一次: 'probe 100%' → 'probe%20100%25'
//   解一次   → 'probe 100%' (原值) ✅
//   再解一次 → URIError(坏掉) ← 说明只编码了一次; 如果是双重编码, 解一次还是 %25 形式
const probeChannel = {
  id: 'probe_src',
  name: '探针',
  medium: 'content',
  owner: 'test',
  landing: '/',
  campaign: '2026q4_probe',
  note: '测试探针',
};
const PROBE = 'probe 100%';
function probeCheck(builder, label) {
  const url = builder(probeChannel, { term: PROBE });
  const sp = new URL(url).searchParams;
  const got = sp.get('utm_term');
  if (got !== PROBE) return label + ': 解一次没拿到原值 (' + got + ')';
  const raw = url.slice(url.indexOf('utm_term=') + 'utm_term='.length).split('&')[0];
  if (raw === PROBE) return label + ': 值没被编码(不可能, 说明拼错了)';
  if (decodeURIComponent(raw) !== PROBE) return label + ': 解一次不等于原值';
  let twice = null;
  try { twice = decodeURIComponent(decodeURIComponent(raw)); } catch (e) { twice = 'THROW:' + e.name; }
  if (twice === PROBE) return label + ': 解两次还等于原值 → 说明没编码够';
  if (url.indexOf('%2525') >= 0) return label + ': 出现 %2525(双重编码特征)';
  return null;
}
ok(probeCheck(buildTs, 'TS') === null, 'TS 侧: 值只编码一次(解一次得原值, 解两次会坏)', probeCheck(buildTs, 'TS'));
ok(probeCheck(cli.buildTrackedUrl, '脚本') === null, '脚本侧: 值只编码一次(解一次得原值, 解两次会坏)', probeCheck(cli.buildTrackedUrl, '脚本'));

console.log('\n▶ 生成器脚本');
let mdOut = '';
let mdErr = null;
try {
  mdOut = execFileSync(process.execPath, [SCRIPT_PATH, '--md'], { cwd: ROOT, encoding: 'utf8' });
} catch (e) {
  mdErr = e;
}
ok(!mdErr, 'node scripts/gen-channel-links.cjs --md 能跑通', mdErr && (mdErr.stderr || mdErr.message));
ok(mdOut.indexOf('| 渠道名 | utm_source |') >= 0, '--md 输出的是 markdown 表格');

const mdRows = mdOut.split(/\r?\n/).filter((l) => l.trim().startsWith('|'));
let allInMd = true;
const mdMissing = [];
for (const c of channels) {
  const hasName = mdOut.indexOf(c.name) >= 0;
  const hasId = mdOut.indexOf(c.id) >= 0;
  const hasUrl = mdOut.indexOf(cli.buildTrackedUrl(c)) >= 0;
  if (!hasName || !hasId || !hasUrl) { allInMd = false; mdMissing.push(c.id); }
}
ok(allInMd, '--md 输出里每个渠道的名字/id/链接都在', mdMissing.join(','));

// 单条输出
let oneOut = '';
try {
  oneOut = execFileSync(process.execPath, [SCRIPT_PATH, '--channel', ids[0]], { cwd: ROOT, encoding: 'utf8' });
} catch (e) { oneOut = ''; }
ok(oneOut.indexOf(ids[0]) >= 0 && oneOut.indexOf(cli.buildTrackedUrl(channels[0])) >= 0, '--channel <id> 只出那一条且带完整链接');

console.log('\n▶ 文档里的渠道清单和脚本输出逐条一致');
const doc = fs.readFileSync(DOC_PATH, 'utf8');
const lines = doc.split(/\r?\n/);
let headIdx = -1;
for (let i = 0; i < lines.length; i++) {
  if (/^#{1,6}\s*(?:\d+[.、]\s*)?渠道清单/.test(lines[i])) { headIdx = i; break; }
}
ok(headIdx >= 0, '文档里有「渠道清单」章节');
let docTable = [];
if (headIdx >= 0) {
  // 章节标题和表格之间可能有说明文字, 跳过; 表格开始后遇到非表格行就停
  let started = false;
  for (let i = headIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim().startsWith('|')) {
      if (started) break;
      continue;
    }
    started = true;
    docTable.push(l.trim());
  }
}
ok(docTable.length > 0, '「渠道清单」章节里有 markdown 表格');
ok(
  docTable.join('\n') === mdRows.join('\n'),
  '文档表格 == 脚本 --md 输出(逐条一致)',
  '文档 ' + docTable.length + ' 行 vs 脚本 ' + mdRows.length + ' 行',
);
// 再逐行核对每一条
if (docTable.length && mdRows.length) {
  const docMap = new Map();
  for (const l of docTable.slice(2)) {
    const cells = l.split('|').slice(1, -1).map((x) => x.trim());
    if (cells.length >= 6) docMap.set(cells[1], cells);
  }
  const wrong = [];
  for (const c of channels) {
    const row = docMap.get(c.id);
    if (!row) { wrong.push(c.id + '(文档缺)'); continue; }
    if (row[0] !== c.name) wrong.push(c.id + ' 名称');
    if (row[2] !== c.medium) wrong.push(c.id + ' medium');
    if (row[3] !== c.campaign) wrong.push(c.id + ' campaign');
    if (row[4] !== c.landing) wrong.push(c.id + ' 落地页');
    if (row[5] !== cli.buildTrackedUrl(c)) wrong.push(c.id + ' 链接');
  }
  ok(wrong.length === 0, '文档里每条渠道的名称/参数/落地页/链接都对得上', wrong.join(','));
}

console.log('\n════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
