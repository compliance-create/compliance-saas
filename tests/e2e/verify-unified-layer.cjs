#!/usr/bin/env node
// =====================================================
// 统一层 · 线上行为级验收 (2026-12-01)
// =====================================================
// 验什么: 「劳动用工实务库」(免登录公开) 与「劳动用工合规」清单(付费)
// 这轮统一之后的**对外表现**, 全部从**站外**看生产站点:
//
//   [公开层]
//   1. /labour-guide 与章页都是 200, 没有 undefined/NaN
//   2. 章页出现「对应合规审核」区块 + 「本主题可支撑 N 项审核点」
//   3. 章页的法律依据出现**效力徽标**(法律 · 全国适用 / 地方性法规 · 仅××适用)
//   4. **已废止的规范不再出现**(《…适用法律若干问题的解释(四)》2021-01-01 整体废止)
//   5. **付费内容不外泄**: 公开页只给章级对应, 不出现任何一条具体审核项标题
//      (候选标题从统一交叉映射里取, 且先排除掉本来就在展示层文本里的那些 ——
//       否则会误判)
//   6. 地方性法规带「仅××地区适用」标注
//
//   [付费层]  (demo 账号, 只读浏览)
//   7. 审核页出现「实务库对应主题」, 且链到 /labour-guide/<章id>
//   8. 审核页**不出现**公开页的章级区块(方向不能反)
//
// 用法: node tests/e2e/verify-unified-layer.cjs <demo密码> [基准URL]
// ⚠ 只用 **demo 账号**。不要用注册账号 —— 会污染生产库的转化漏斗。
// =====================================================
const fs = require('fs');
const path = require('path');

const PW = process.argv[2];
const BASE = (process.argv[3] || 'https://zqzxfsbd.cn').replace(/\/$/, '');
const ROOT = path.join(__dirname, '..', '..');

if (!PW) {
  console.error('用法: node verify-unified-layer.cjs <demo密码> [基准URL]');
  process.exit(2);
}

// ---------- 本地数据(判定依据, 不联网) ----------
const CROSSWALK = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/lib/data/unified-crosswalk.json'), 'utf8'),
);
const SITE_SAFE = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'content/labour-guide/datasets/5-site-safe.json'), 'utf8'),
);
// 展示层全部文本(用来排除"本来就在书里"的标题, 避免误判泄漏)
const SITE_SAFE_TEXT = JSON.stringify(SITE_SAFE);

let PASS = 0;
let FAIL = 0;
const failures = [];
function ok(m) {
  PASS++;
  console.log('  PASS  ' + m);
}
function bad(m, d) {
  FAIL++;
  failures.push(m);
  console.log('  FAIL  ' + m + (d !== undefined ? '\n        ' + String(d).slice(0, 300) : ''));
}

// ---------- 极简 cookie jar ----------
const jar = new Map();
function absorb(res) {
  const raw = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : res.headers.get('set-cookie')
      ? [res.headers.get('set-cookie')]
      : [];
  for (const line of raw) {
    const [pair] = line.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
}
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
async function req(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const ck = cookieHeader();
  if (ck) headers.cookie = ck;
  const res = await fetch(BASE + p, { ...opts, headers, redirect: 'manual' });
  absorb(res);
  return res;
}
async function jreq(p, opts = {}) {
  const res = await req(p, opts);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON */
  }
  return { res, text, json, status: res.status };
}

// ---------- 判定用的派生数据 ----------

// 已废止的规范(整部): 展示层里仍带着, 读取边界必须剔掉
// ⚠ 展示层用的是**半角**括号「解释(四)」(书里就是这么印的), 别写成全角 ——
//   写成全角就一个都匹配不上, 剔除检查会变成恒绿。
const REPEALED_MARK = '适用法律若干问题的解释(四)';
// 现行有效的司法解释(一): **必须还在** —— 用来证明没有"连好的一起剔掉"
const LIVE_MARK = '适用法律问题的解释(一)';
const repealedLawNames = SITE_SAFE.laws
  .filter((l) => (l.name || '').includes(REPEALED_MARK))
  .map((l) => l.name);
const chaptersWithRepealed = [
  ...new Set(SITE_SAFE.laws.filter((l) => (l.name || '').includes(REPEALED_MARK)).map((l) => l.chapterId)),
];
const chaptersWithLive = [
  ...new Set(SITE_SAFE.laws.filter((l) => (l.name || '').includes(LIVE_MARK)).map((l) => l.chapterId)),
];

// 地方性规范: 页面必须标「仅××地区适用」
const LOCAL_MARK = '深圳市员工工资支付条例';
const LOCAL_ALT = '北京市工资支付规定';

// 泄漏候选: 统一映射里的审核项标题, 且**这些标题本来就不在展示层文本里**
// → 只要它出现在公开页上, 就一定是把付费清单漏出去了
const leakCandidates = CROSSWALK.items
  .map((i) => i.title)
  .filter((t) => t && !SITE_SAFE_TEXT.includes(t));

// 要抽查的章页: 含已废止规范的章 + 含待核实地方司法文件的章 + 有交叉映射的章
const mappedBookChapters = CROSSWALK.bookChapters.map((b) => b.bookChapterId);
const LOCAL_CHAPTERS = ['p3c3', 'p2c3']; // 含地方性法规 / 地方司法文件
const sampleChapters = [
  ...new Set([
    ...chaptersWithRepealed,
    ...chaptersWithLive.slice(0, 1),
    ...LOCAL_CHAPTERS,
    ...mappedBookChapters.slice(0, 4),
    ...mappedBookChapters.slice(-2),
  ]),
].filter(Boolean);

/**
 * 剥掉 <script> 里的内容再查 undefined/NaN。
 *
 * ⚠⚠ 为什么必须剥: Next.js 的 RSC 飞行数据里**本来就**有一堆 "$undefined"
 *   (initialTree 的 error / errorStyles / templateSlots …),
 *   那是框架内部的占位符, 不是页面上的文字。
 *   直接对整页 grep "undefined" 会**每一页都报红** —— 那是假红, 不是缺陷。
 *   真正要查的是**可见文本**里有没有 undefined/NaN。
 */
function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
}

(async () => {
  console.log('统一层 · 线上行为级验收');
  console.log('基准:', BASE);

  // ============================================================
  // [1] 公开层
  // ============================================================
  console.log('\n[1] 公开层: /labour-guide');
  const index = await jreq('/labour-guide');
  index.status === 200 ? ok('GET /labour-guide → 200') : bad('GET /labour-guide → 200', index.status);
  const chapterLinks = [...index.text.matchAll(/href="\/labour-guide\/([a-z0-9]+)"/gi)].map((m) => m[1]);
  chapterLinks.length > 0
    ? ok('目录页有章链接', chapterLinks.length + ' 个')
    : bad('目录页有章链接');
  if (!/\bundefined\b|\bNaN\b/.test(visibleText(index.text))) ok('目录页没有 undefined / NaN');
  else bad('目录页没有 undefined / NaN');

  console.log('\n[2] 公开层: 章页(对应合规审核 + 效力徽标 + 剔除失效规范)');
  let crossBlockHits = 0;
  let badgeHits = 0;
  let repealedHits = 0;
  let leakHits = 0;
  let liveHits = 0;
  let unknownHits = 0;
  const localPages = [];

  for (const cid of sampleChapters) {
    const r = await jreq('/labour-guide/' + cid);
    if (r.status !== 200) {
      bad(`GET /labour-guide/${cid} → 200`, r.status);
      continue;
    }
    if (r.text.includes('对应合规审核')) crossBlockHits++;
    if (r.text.includes('本主题可支撑')) crossBlockHits++;
    if (r.text.includes('badge-neutral') && /全国适用|仅[^<]{1,12}适用/.test(r.text)) badgeHits++;
    if (r.text.includes(REPEALED_MARK)) repealedHits++;
    if (r.text.includes(LIVE_MARK)) liveHits++;
    if (r.text.includes('待核实')) unknownHits++;
    if (r.text.includes(LOCAL_MARK) || r.text.includes(LOCAL_ALT)) localPages.push(cid);
    for (const t of leakCandidates) {
      if (r.text.includes(t)) {
        leakHits++;
        bad(`公开页出现具体审核项标题「${t}」(${cid}) —— 付费清单泄漏`);
        break;
      }
    }
    const vis = visibleText(r.text);
    if (/\bundefined\b|\bNaN\b/.test(vis)) bad(`章页 ${cid} 的可见文本里有 undefined / NaN`);
  }

  ok(
    '抽查章页都返回 200 且无 undefined/NaN',
    sampleChapters.length + ' 章: ' + sampleChapters.join(','),
  );
  crossBlockHits >= sampleChapters.length * 2
    ? ok('每章都有「对应合规审核」区块与「本主题可支撑 N 项审核点」', crossBlockHits + ' 处')
    : bad('每章都有「对应合规审核」区块与「本主题可支撑 N 项审核点」', crossBlockHits + ' 处 / 期望 ' + sampleChapters.length * 2);
  badgeHits > 0
    ? ok('法律依据带效力徽标(层级 + 适用范围)', badgeHits + ' 章')
    : bad('法律依据带效力徽标(层级 + 适用范围)', '一个都没出现');
  repealedHits === 0
    ? ok('已废止的《…解释(四)》不再出现在页面上', '抽查 ' + chaptersWithRepealed.length + ' 个原本含它的章')
    : bad('已废止的《…解释(四)》不再出现在页面上', repealedHits + ' 章仍出现');
  liveHits > 0
    ? ok('现行有效的《…解释(一)》**还在**(没有连好的一起剔掉)', liveHits + ' 章')
    : bad('现行有效的《…解释(一)》**还在**(没有连好的一起剔掉)', '一个都没出现 —— 可能过度剔除');
  unknownHits > 0
    ? ok('「待核实」的地方司法文件还在页面上(带待核实徽标)', unknownHits + ' 章')
    : bad('「待核实」的地方司法文件还在页面上(带待核实徽标)', '一个都没出现 —— 可能被静默剔掉了');

  console.log('\n[3] 公开层: 付费内容不外泄');
  leakHits === 0
    ? ok('公开页没有出现任何具体审核项标题', '候选 ' + leakCandidates.length + ' 条')
    : bad('公开页没有出现任何具体审核项标题', leakHits + ' 条泄漏');

  console.log('\n[4] 公开层: 地方性法规标注适用范围');
  if (localPages.length === 0) {
    console.log('  ----  抽查的章里没有含地方性规范的章, 跳过(不是失败)');
  } else {
    let marked = 0;
    for (const cid of localPages) {
      const r = await jreq('/labour-guide/' + cid);
      if (/仅[^<]{1,12}适用/.test(r.text)) marked++;
    }
    marked === localPages.length
      ? ok('地方性法规标了「仅××地区适用」', localPages.join(','))
      : bad('地方性法规标了「仅××地区适用」', marked + '/' + localPages.length);
  }

  // ============================================================
  // [5] 付费层(demo 账号, 只读)
  // ============================================================
  console.log('\n[5] 付费层: 审核页 ↔ 实务库对应主题');
  const csrf = await jreq('/api/auth/csrf');
  const csrfToken = csrf.json && csrf.json.csrfToken;
  const form = new URLSearchParams({
    csrfToken: csrfToken || '',
    // ⚠ 2026-12-08 · 第三十六版: 登录字段是 identifier(账号标识), 邮箱也算一种。
    identifier: 'demo@example.com',
    password: PW,
    callbackUrl: BASE + '/dashboard',
    json: 'true',
  });
  const login = await jreq('/api/auth/callback/credentials', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const sessionCookie = [...jar.keys()].find((k) => /session-token/.test(k));
  sessionCookie ? ok('demo 登录拿到会话') : bad('demo 登录拿到会话', login.text);
  if (login.json && login.json.error) bad('demo 登录无 error', JSON.stringify(login.json));

  const sess = await jreq('/api/auth/session');
  const u = sess.json && sess.json.user;
  u && u.email === 'demo@example.com'
    ? ok('会话有效: ' + u.email)
    : bad('会话有效 (demo@example.com)', JSON.stringify(sess.json));

  const dash = await jreq('/dashboard');
  const auditLinks = [...dash.text.matchAll(/href="\/dashboard\/audit\/([A-Za-z0-9]+)"/g)].map((m) => m[1]);
  if (!auditLinks.length) {
    console.log('  ----  demo 账号名下没有审核记录, 跳过付费层第 7/8 项(不是失败)');
  } else {
    const runId = auditLinks[0];
    const audit = await jreq('/dashboard/audit/' + runId);
    audit.status === 200
      ? ok('GET /dashboard/audit/<id> → 200', runId)
      : bad('GET /dashboard/audit/<id> → 200', audit.status);
    audit.text.includes('实务库对应主题')
      ? ok('审核页出现「实务库对应主题」')
      : bad('审核页出现「实务库对应主题」');
    const guideHrefs = [...audit.text.matchAll(/href="\/labour-guide\/([a-z0-9]+)"/gi)].map((m) => m[1]);
    guideHrefs.length > 0
      ? ok('审核页链到公开的实务库章', guideHrefs.length + ' 个: ' + [...new Set(guideHrefs)].join(','))
      : bad('审核页链到公开的实务库章');
    audit.text.includes('本主题可支撑')
      ? bad('付费层不该出现公开页的章级区块文案', '出现了「本主题可支撑」')
      : ok('付费层不重复公开页的章级区块文案(方向没反)');
  }

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
  if (failures.length) {
    console.log('  失败项:');
    failures.forEach((f) => console.log('   - ' + f));
  }
  console.log('════════════════════════════════');
  process.exit(FAIL ? 1 : 0);
})().catch((e) => {
  console.error('验收异常:', e);
  process.exit(1);
});
