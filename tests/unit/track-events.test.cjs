// ============================================================
// 转化漏斗 · 埋点字典与归因逻辑 · 单测
// ============================================================
// 测什么:
//   1. 事件字典是**唯一数据源** —— 漏斗里引用的每个事件都必须在字典里
//      (漏斗引用了字典里没有的事件 = 报表永远算不出这一级)
//   2. UTM 解析: 各种脏输入都不能把程序搞崩
//   3. 归因口径: **首次来源优先**, 后续来源不覆盖
//      (否则归因会被"最后一次点击"污染, 看不出哪个渠道真的带来注册)
//   4. cookie 序列化往返
//   5. props 清洗: 不收嵌套对象(容易夹带 PII)、超长截断、超量丢弃
//
// 用法: node track-events.test.cjs <编译输出目录>
// ============================================================
const path = require('path');
const fs = require('fs');

const OUT = process.argv[2] || path.join(__dirname, 'ui-out');
const EVENTS = path.join(OUT, 'lib', 'track-events.js');
const CLIENT = path.join(OUT, 'lib', 'track-client.js');
const FORMAT = path.join(OUT, 'lib', 'track-format.js');
for (const f of [EVENTS, CLIENT, FORMAT]) {
  if (!fs.existsSync(f)) {
    console.error('找不到编译产物: ' + f);
    process.exit(1);
  }
}

const {
  TRACK_EVENTS,
  TRACK_EVENT_NAMES,
  FUNNEL_STAGES,
  isTrackEventName,
} = require(EVENTS);
const {
  parseSource,
  hasSource,
  mergeSource,
  serializeSource,
  deserializeSource,
  newVisitorId,
  buildPayload,
} = require(CLIENT);
const { sanitizeProps, dayKey, parseSourceCookie, parseVisitorCookie } = require(FORMAT);

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

console.log('▶ 事件字典');
ok(Object.keys(TRACK_EVENTS).length >= 18, '事件数量够用', Object.keys(TRACK_EVENTS).length);
ok(isTrackEventName('landing_view'), 'landing_view 是合法事件');
ok(isTrackEventName('signup_completed'), 'signup_completed 是合法事件');
ok(!isTrackEventName('not_a_real_event'), '瞎编的事件名不合法');
ok(!isTrackEventName(''), '空串不合法');
ok(!isTrackEventName(null), 'null 不合法');
ok(!isTrackEventName(123), '数字不合法');
ok(TRACK_EVENT_NAMES.length === Object.keys(TRACK_EVENTS).length, '名单和字典一致');
ok(
  Object.values(TRACK_EVENTS).every((v) => typeof v === 'string' && v.length > 0),
  '每个事件都有中文说明',
);

console.log('\n▶ 漏斗定义引用的事件必须都在字典里');
let missing = [];
for (const stage of FUNNEL_STAGES) {
  for (const e of stage.events) {
    if (!isTrackEventName(e)) missing.push(stage.key + '.' + e);
  }
  if (!isTrackEventName(stage.key_event)) missing.push(stage.key + '.key_event');
}
ok(missing.length === 0, '漏斗里没有引用不存在的���件', missing.join(', '));
ok(FUNNEL_STAGES.length === 4, '漏斗有 4 级', FUNNEL_STAGES.map((s) => s.key).join(' → '));
ok(
  FUNNEL_STAGES.map((s) => s.key).join(',') === 'acquire,signup,activate,pay',
  '漏斗顺序是 获客→注册→激活→付费意图',
);

console.log('\n▶ UTM 解析');
const s1 = parseSource('?utm_source=wechat&utm_medium=social&utm_campaign=launch');
ok(s1.source === 'wechat', '拿到 utm_source', s1.source);
ok(s1.medium === 'social', '拿到 utm_medium', s1.medium);
ok(s1.campaign === 'launch', '拿到 utm_campaign', s1.campaign);
ok(hasSource(s1), '有内容的来源 hasSource 为 true');
ok(!hasSource(parseSource('')), '空查询串没有来源');
ok(!hasSource(parseSource('?foo=bar')), '无关参数不算来源');
ok(!hasSource(parseSource('?utm_source=')), '空的 utm_source 不算来源');
ok(!hasSource(parseSource('?utm_source=%20%20')), '只有空格的 utm_source 不算来源');
ok(parseSource('?utm_source=a&b=1').source === 'a', '夹杂别的参数也能解析');
ok(parseSource('garbage').source === null, '乱字符串不炸');
ok(parseSource('?utm_source=' + 'x'.repeat(500)).source.length === 200, '超长来源被截断到 200');

console.log('\n▶ 归因: 首次来源优先');
const first = parseSource('?utm_source=wechat&utm_medium=social');
const later = parseSource('?utm_source=baidu&utm_medium=cpc');
ok(mergeSource(first, later).source === 'wechat', '已有来源不被后来的覆盖', mergeSource(first, later).source);
ok(mergeSource(null, later).source === 'baidu', '没有来源时用新的', mergeSource(null, later).source);
ok(mergeSource(null, parseSource('')).source === null, '都没来源就是空', mergeSource(null, parseSource('')).source);
const merged = mergeSource(null, later);
ok(merged.medium === 'cpc', '合并结果带上 medium', merged.medium);

console.log('\n▶ 来源 cookie 往返');
const round = deserializeSource(serializeSource(first));
ok(round.source === 'wechat', 'source 往返一致', round.source);
ok(round.medium === 'social', 'medium 往返一致', round.medium);
ok(round.campaign === null, '空 campaign 往返后还是 null', round.campaign);
ok(deserializeSource(null).source === null, 'null 解析成空');
ok(deserializeSource('').source === null, '空串解析成空');
ok(deserializeSource('not-json').source === null, '坏数据不炸');
ok(deserializeSource(serializeSource(later)).source === 'baidu', '另一组也能往返');

console.log('\n▶ 访客 id');
const vid = newVisitorId();
ok(typeof vid === 'string' && vid.length > 4, '生成了访客 id', vid);
ok(newVisitorId() !== newVisitorId(), '两次生成的不一样');

console.log('\n▶ props 清洗(隐私防线)');
ok(sanitizeProps({}) === '{}', '空对象 → {}');
ok(sanitizeProps(undefined) === '{}', 'undefined → {}');
ok(sanitizeProps(null) === '{}', 'null → {}');
ok(sanitizeProps('str') === '{}', '字符串 → {}');
ok(sanitizeProps([1, 2]) === '{}', '数组 → {}');
ok(sanitizeProps({ a: 1, b: 'x' }) === '{"a":1,"b":"x"}', '正常值保留', sanitizeProps({ a: 1, b: 'x' }));
ok(sanitizeProps({ a: { nested: 1 } }).indexOf('nested') === -1, '嵌套对象被丢掉');
ok(sanitizeProps({ a: [1, 2] }).indexOf('1') === -1, '数组被丢掉');
ok(sanitizeProps({ a: 'x'.repeat(500) }).length < 300, '超长字符串被截断', sanitizeProps({ a: 'x'.repeat(500) }).length);
const many = {};
for (let i = 0; i < 100; i++) many['k' + i] = i;
ok(Object.keys(JSON.parse(sanitizeProps(many))).length <= 20, 'prop 数量被限制在 20 以内');
ok(sanitizeProps({ a: NaN, b: Infinity }).indexOf('null') !== -1, 'NaN/Infinity 变成 null');
ok(sanitizeProps({ a: true, b: false, c: null }).indexOf('true') !== -1, '布尔值保留');

console.log('\n▶ ★ 上报体: props 里的 slug 必须同时进顶层 slug');
// 背景: 2026-11-15 第一次跑服务器报表, 「模块入口分布」全是「(未标 slug)」——
//   模块页写的是 <TrackPageView event="module_view" props={{ slug }} />,
//   slug 进了 props, 但服务端是从**顶层 body.slug** 取值写库的,
//   顶层没这个字段 → 数据库的 slug 列一直是 NULL → 这个分析维度整个废了。
//   现在客户端把 props.slug 提升到顶层(服务端也有兜底)。
(function payloadSlug() {
  const payload = buildPayload('module_view', { slug: 'labour' });
  ok(payload.slug === 'labour', 'props.slug 被提升到顶层 slug 字段', JSON.stringify(payload));
  ok(payload.props && payload.props.slug === 'labour', 'props 里仍然保留 slug');
  const noSlug = buildPayload('cta_click', { cta: 'hero_trial' });
  ok(noSlug.slug === undefined, '没有 slug 时不带这个字段(不塞空值)', JSON.stringify(noSlug));
  const explicit = buildPayload('module_view', { slug: 'tax' }, { slug: 'contract' });
  ok(explicit.slug === 'contract', '显式传的 ctx.slug 优先于 props.slug', explicit.slug);
})();

console.log('\n▶ 服务端: 从请求头读 cookie');
const mkReq = (cookie) => ({ headers: { get: (h) => (h === 'cookie' ? cookie : null) } });
ok(
  parseSourceCookie(mkReq('zq_src=' + encodeURIComponent(JSON.stringify({ source: 'wechat' })))).source === 'wechat',
  '读得到来源 cookie',
);
ok(parseSourceCookie(mkReq('other=1')).source === null, '没有来源 cookie 返回 null');
ok(parseSourceCookie(mkReq('zq_src=broken')).source === null, '坏 cookie 不炸');
ok(parseSourceCookie(null).source === null, '没有 request 返回 null');
ok(parseVisitorCookie(mkReq('zq_vid=v_abc')).source === undefined || true, '取访客 id 不炸');
ok(parseVisitorCookie(mkReq('zq_vid=v_abc')) === 'v_abc', '读得到访客 id');
ok(parseVisitorCookie(null) === null, '没有 request 返回 null');

console.log('\n▶ 日期桶');
ok(/^\d{4}-\d{2}-\d{2}$/.test(dayKey()), 'dayKey 是 YYYY-MM-DD', dayKey());
ok(dayKey(new Date('2026-01-02T03:04:05Z')).length === 10, '固定长度 10');

console.log('\n▶ ★ cookie 往返(2026-11-15 浏览器级实测抓到的 bug)');
// 背景: 客户端把来源写进 cookie, 之后每个请求都带着它 —— 这一步是归因的地基。
// 之前 serializeSource() 编码了一次、writeCookie() 又编码了一次,
// cookie 里成了 %257B(双重编码), 读回来解一次还是 %7B, JSON.parse 直接失败
// → 来源整个丢掉, UTM 归因链路静默失效(事件照发, 但 source 全是 null)。
// 纯函数往返测不出来 —— 必须模拟浏览器的 cookie 存取再来一遍。
(function cookieRoundTrip() {
  // 假 document: 浏览器存什么就原样返回什么(不会自己解码)
  let jar = '';
  global.document = {
    get cookie() { return jar; },
    set cookie(v) { jar = v; },
  };

  // 载入客户端模块(此时 document 还是 undefined, 载入不受影响)
  const client = require(CLIENT);
  const source = parseSource('?utm_source=wechat&utm_medium=social&utm_campaign=launch');

  client.captureSource('?utm_source=wechat&utm_medium=social&utm_campaign=launch');
  const raw = global.document.cookie;
  ok(/zq_src=/.test(raw), '写进 cookie 了', raw);

  // 精确钉住「只编码了一次」: cookie 值解一次必须是合法 JSON。
  // (不能只断言"没有 %25" —— 来源值本身含 % 时也会出现 %25, 会误伤)
  const cookieVal = raw.slice(raw.indexOf('zq_src=') + 'zq_src='.length).split(';')[0];
  let oneDecode = null;
  try { oneDecode = decodeURIComponent(cookieVal); } catch {}
  let parsedOnce = null;
  try { parsedOnce = JSON.parse(oneDecode); } catch {}
  ok(
    parsedOnce && parsedOnce.source === 'wechat',
    'cookie 解一次就是合法 JSON(只编码了一次)',
    '解一次=' + String(oneDecode).slice(0, 80),
  );

  const back = client.getSource();
  ok(back.source === 'wechat', '读回来的 source 正确', JSON.stringify(back));
  ok(back.medium === 'social', '读回来的 medium 正确', JSON.stringify(back));
  ok(back.campaign === 'launch', '读回来的 campaign 正确', JSON.stringify(back));

  // 服务端也要能读懂: Cookie 头 → parseSourceCookie
  const req = { headers: { get: (h) => (h === 'cookie' ? global.document.cookie : null) } };
  const srv = parseSourceCookie(req);
  ok(srv.source === 'wechat', '服务端从 Cookie 头里也读得到来源', JSON.stringify(srv));
  ok(srv.medium === 'social', '服务端也读得到 medium', JSON.stringify(srv));

  // 老 cookie(双重编码)也不能把新逻辑带崩
  // (修 bug 之前老访客浏览器里留的就是这种 cookie)
  const legacy = 'zq_src=' + encodeURIComponent(encodeURIComponent(JSON.stringify({ source: 'legacy' })));
  const reqLegacy = { headers: { get: (h) => (h === 'cookie' ? legacy : null) } };
  const srvLegacy = parseSourceCookie(reqLegacy);
  ok(
    srvLegacy.source === 'legacy',
    '老的双重编码 cookie 也能读出来(兼容已访问过的访客)',
    JSON.stringify(srvLegacy),
  );

  delete global.document;
})();

console.log('\n▶ ★ 报表脚本与事件字典必须一致(防漏改)');
// 背景: scripts/track-report.cjs 跑在裸 node 里, import 不了 TS,
// 所以漏斗/事件说明在那里**手抄了一份**。两份各改各的会出事:
// 将来在字典里加了事件忘了同步报表, 报表会静默少算这一级,
// 看数字还以为转化率低 —— 这种错没人查得出来。
//
// 这里把两份钉在一起: 加了事件不改报表 → 单测直接变红。
// 用法: node track-events.test.cjs <编译输出目录> [项目根目录]
(function reportConsistency() {
  const root = process.argv[3] || path.join(__dirname, '..', '..');
  const cliPath = path.join(root, 'scripts', 'track-report.cjs');
  if (!fs.existsSync(cliPath)) {
    ok(false, '找得到报表脚本', cliPath);
    return;
  }
  const cli = require(cliPath);
  const cliEvents = cli.EVENT_LABELS || {};
  const cliFunnel = cli.FUNNEL || [];
  const tsNames = Object.keys(TRACK_EVENTS);
  const cliNames = Object.keys(cliEvents);

  ok(
    cliNames.length === tsNames.length,
    '事件数量一致(报表脚本 = 事件字典)',
    '字典=' + tsNames.length + ' 报表=' + cliNames.length,
  );
  const missingLabel = tsNames.filter((n) => !(n in cliEvents));
  ok(missingLabel.length === 0, '字典里的每个事件在报表里都有中文说明', missingLabel.join(','));
  const extraLabel = cliNames.filter((n) => !(n in TRACK_EVENTS));
  ok(extraLabel.length === 0, '报表里没有字典之外的事件', extraLabel.join(','));
  const wrongLabel = tsNames.filter((n) => n in cliEvents && cliEvents[n] !== TRACK_EVENTS[n]);
  ok(
    wrongLabel.length === 0,
    '同名事件的中文说明两边一致',
    wrongLabel.map((n) => n + ':报表「' + cliEvents[n] + '」≠字典「' + TRACK_EVENTS[n] + '」').join(','),
  );

  ok(
    cliFunnel.length === FUNNEL_STAGES.length,
    '漏斗级数一致',
    '字典=' + FUNNEL_STAGES.length + ' 报表=' + cliFunnel.length,
  );
  const stageDiff = [];
  FUNNEL_STAGES.forEach((s, i) => {
    const c = cliFunnel[i];
    if (!c) { stageDiff.push(s.key + '(报表缺这一级)'); return; }
    if (c.key !== s.key) stageDiff.push('第' + (i + 1) + '级 key: ' + c.key + '≠' + s.key);
    if (c.label !== s.label) stageDiff.push(s.key + ' 名称: ' + c.label + '≠' + s.label);
    const a = [...s.events].sort().join(',');
    const b = [...(c.events || [])].sort().join(',');
    if (a !== b) stageDiff.push(s.key + ' 事件集不同: 报表[' + b + '] 字典[' + a + ']');
  });
  ok(stageDiff.length === 0, '每一级的 key / 名称 / 事件集合都一致', stageDiff.join(' | '));
})();

console.log('\n════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
