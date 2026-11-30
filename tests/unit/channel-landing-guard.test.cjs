// ============================================================
// 渠道落地页守卫 · 单测
// ============================================================
// 测什么: 渠道链接规范里的每一条 landing, 指向的页面都必须
//   1. 真的存在(不是 404)
//   2. 有**获客级**埋点(进了漏斗第一级, 报表里看得见这个渠道来的人)
//   3. **不需要登录/订阅**就能看(冷流量不能撞墙)
//
// 为什么要有这个:
//   2026-11-15 逐条核对 25 条渠道链接时发现:
//     · /method、/partner-check —— 一个埋点都没有,
//       访客带着 utm 落地 → 不上报 → 报表里这个渠道**一个人都没有**,
//       投了钱也看不出效果; 而且 utm cookie 没写进去, 归因直接断
//     · /about —— 是**登录+订阅墙**(未登录跳 /login),
//       3 条 partner 渠道指过去 = 冷流量 100% 撞墙
//   这三类都是「投放费白花」, 而且**编译期查不出来**,
//   只有拿渠道数据和路由表对照着查才能发现。
//   所以把它钉成测试: 以后加渠道、换落地页, 不合规直接变红。
//
// 用法: node channel-landing-guard.test.cjs <项目根目录>
// ============================================================
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const APP_DIR = path.join(ROOT, 'src', 'app');
const CHANNELS_JSON = path.join(ROOT, 'src', 'lib', 'channels.json');
const CLI_PATH = path.join(ROOT, 'scripts', 'track-report.cjs');

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

// 漏斗第一级(获客)的事件清单 —— 从报表脚本那份定义取,
// 那边和 src/lib/track-events.ts 由 track-events.test.cjs 保证一致。
const cli = require(CLI_PATH);
const ACQUIRE_EVENTS = cli.FUNNEL[0].events;

console.log('▶ 准备');
ok(fs.existsSync(APP_DIR), '找到 src/app 目录', APP_DIR);
const channels = JSON.parse(fs.readFileSync(CHANNELS_JSON, 'utf8')).channels || [];

// ------------------------------------------------------------
// 把 src/app 下的每个 page.tsx 归纳成一条路由
// ------------------------------------------------------------
/**
 * 文件路径 → 路由路径
 *   src/app/(marketing)/industries/[slug]/page.tsx → /industries/[slug]
 *   src/app/page.tsx                             → /
 */
function routeOf(relFile) {
  let p = relFile.replace(/\\/g, '/');
  p = p.replace(/^src\/app\//, '');
  p = p.replace(/(^|\/)page\.tsx$/, ''); // 首页是 src/app/page.tsx → 去掉后是空串
  const segs = p.split('/').filter(Boolean).filter((s) => !/^\(.+\)$/.test(s));
  return '/' + segs.join('/');
}

/** 路由能不能接住某个 landing 路径(/industries/catering ← /industries/[slug]) */
function routeMatches(route, landing) {
  const rs = route.split('/').filter(Boolean);
  const ls = landing.split('/').filter(Boolean);
  if (rs.length !== ls.length) return false;
  for (let i = 0; i < rs.length; i++) {
    if (rs[i].startsWith('[') && rs[i].endsWith(']')) continue; // 动态段通吃
    if (rs[i] !== ls[i]) return false;
  }
  return true;
}

/**
 * 去掉注释再判断 —— 不然源码里一句
 *   「track() 只在放了 <TrackPageView> 的页面触发」
 * 就会让静态检查误判(这种误报比漏报更坏: 改个注释测试就红了)
 */
function stripComments(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

/** 页面上挂了哪些埋点事件 */
function eventsOf(src) {
  const out = [];
  const re = /<TrackPageView[^>]*event=["']([a-z_]+)["']/g;
  const code = stripComments(src);
  let m;
  while ((m = re.exec(code)) !== null) out.push(m[1]);
  return out;
}

/**
 * 页面是不是有登录/订阅墙
 *   requireUser / hasModuleAccess / redirect('/login ...) 都算
 */
function gatedOf(src) {
  const reasons = [];
  const code = stripComments(src);
  if (/requireUser\s*\(/.test(code)) reasons.push('requireUser()');
  if (/hasModuleAccess\s*\(/.test(code)) reasons.push('hasModuleAccess()');
  if (/redirect\(\s*['"`]\/login/.test(code)) reasons.push("redirect('/login')");
  return reasons;
}

// 扫出所有页面
const pages = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full);
    else if (name === 'page.tsx') {
      const rel = path.relative(ROOT, full);
      const src = fs.readFileSync(full, 'utf8');
      pages.push({ route: routeOf(rel), file: rel, src, events: eventsOf(src), gated: gatedOf(src) });
    }
  }
})(APP_DIR);

ok(pages.length > 10, '扫到全部页面', pages.length + ' 个 page.tsx');

// ------------------------------------------------------------
// 逐条渠道检查
// ------------------------------------------------------------
console.log('\n▶ 每条渠道的落地页');
const landings = Array.from(new Set(channels.map((c) => c.landing))).sort();
ok(landings.length >= 8, '渠道落地页去重后 >= 8 个', landings.length);

for (const landing of landings) {
  const users = channels.filter((c) => c.landing === landing).map((c) => c.id);
  const matched = pages.filter((p) => routeMatches(p.route, landing));

  if (matched.length === 0) {
    ok(false, '/' + landing + ' 有对应的页面', users.join(','));
    continue;
  }
  ok(true, '/' + landing + ' 有对应的页面(' + matched[0].file + ')');

  // 2. 有获客级埋点
  const acquireHit = matched.filter((p) => p.events.some((e) => ACQUIRE_EVENTS.indexOf(e) !== -1));
  ok(
    acquireHit.length > 0,
    '/' + landing + ' 有获客级埋点',
    acquireHit.length
      ? '事件: ' + Array.from(new Set(acquireHit.flatMap((p) => p.events))).join(',')
      : '页面上的事件: ' + (matched[0].events.join(',') || '(无)'),
  );

  // 3. 没有登录墙
  const gated = matched.flatMap((p) => p.gated.map((r) => p.file + ' → ' + r));
  ok(gated.length === 0, '/' + landing + ' 不需要登录/订阅就能看', gated.join(' | '));
}

// ------------------------------------------------------------
// 反证: 守卫本身得能抓到问题
//   (恒真的守卫等于没有守卫)
// ------------------------------------------------------------
console.log('\n▶ 守卫本身有效性(反证)');
const fakeGated = { route: '/x', file: 'x', src: "await requireUser(); redirect('/login');", events: ['landing_view'], gated: gatedOf("await requireUser(); redirect('/login');") };
ok(fakeGated.gated.length === 2, '登录墙能被识别出来', JSON.stringify(fakeGated.gated));
const fakeNoEvent = { route: '/y', file: 'y', src: '<div>hi</div>', events: eventsOf('<div>hi</div>'), gated: gatedOf('<div>hi</div>') };
ok(fakeNoEvent.events.length === 0, '没埋点的页面识别为 0 事件');
ok(
  matched_hasEvent('/industries/catering', ACQUIRE_EVENTS),
  '匹配逻辑本身能命中(拿真页面反证)',
);
function matched_hasEvent(landing, evts) {
  const m = pages.filter((p) => routeMatches(p.route, landing));
  return m.some((p) => p.events.some((e) => evts.indexOf(e) !== -1));
}
ok(
  !matched_hasEvent('/dashboard', ACQUIRE_EVENTS),
  '工作台页面不算获客落地页(反证: 匹配逻辑不会乱命中)',
);

console.log('\n▶ 硬约束: 没有渠道指向登录墙页面');
const walledPages = pages.filter((p) => p.gated.length > 0).map((p) => p.route);
ok(
  walledPages.indexOf('/about') !== -1,
  '反证: 真实的登录墙页面(/about)仍然被认出来(剥注释后别把真代码也剥掉)',
  JSON.stringify(walledPages),
);
ok(
  !channels.some((c) => walledPages.some((r) => routeMatches(r, c.landing))),
  '现存渠道里没有一条指向需要登录/订阅的页面',
  channels.filter((c) => walledPages.some((r) => routeMatches(r, c.landing))).map((c) => c.id + '→' + c.landing).join(','),
);

console.log('\n▶ 全局来源捕获必须在根布局里');
// 漏了它, 访客落在没打点的页面上时 utm 就没进 cookie,
// 后面在别的页面转化时 source 全是 null —— 归因静默丢失。
const layoutSrc = fs.readFileSync(path.join(APP_DIR, 'layout.tsx'), 'utf8');
ok(/SourceCapture/.test(layoutSrc), '根布局引入了 SourceCapture');
ok(/<SourceCapture\s*\/>/.test(layoutSrc), '根布局渲染了 <SourceCapture />');
const captureSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'track', 'SourceCapture.tsx'), 'utf8');
ok(/captureSource\s*\(/.test(captureSrc), 'SourceCapture 调用了 captureSource()');
ok(!/<TrackPageView/.test(stripComments(captureSrc)), 'SourceCapture 不渲染 TrackPageView');
ok(
  /import\s*\{\s*captureSource\s*\}\s*from/.test(captureSrc) &&
    !/import\s*\{[^}]*\btrack\b[^}]*\}/.test(captureSrc),
  'SourceCapture 只从 track-client 引 captureSource, 不引 track(不自己发事件)',
);

console.log('\n════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
