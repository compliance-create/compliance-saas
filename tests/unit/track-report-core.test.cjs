// ============================================================
// 转化漏斗 · 聚合核心与报表渲染 · 单测
// ============================================================
// 测什么:
//   1. 访客去重口径(visitorId 优先, userId 兜底, 两个都没有不计)
//   2. 漏斗各级: 事件数 / 去重访客 / 相对上一级的转化率
//   3. 事件明细 / 按天 / 来源归因 / 渠道流量 / 模块分布
//   4. **报表脚本渲染出来的数 == 聚合核心算出来的数**
//      (后台看板 /admin/track 和服务器上的 track-report.cjs 用的是同一套算法,
//       这个断言就是防止两边悄悄分叉)
//
// ⚠ 这个测试**不需要数据库**: 聚合核心是纯 JS, 报表渲染器是纯函数。
//    这正是把它拆出来的原因 —— 本机没有 PostgreSQL 也能验报表数字。
//
// 用法: node track-report-core.test.cjs <项目根目录>
// ============================================================
const path = require('path');
const fs = require('fs');

const ROOT = process.argv[2] || path.join(__dirname, '..', '..');
const CORE_PATH = path.join(ROOT, 'src', 'lib', 'track-report-core.js');
const CLI_PATH = path.join(ROOT, 'scripts', 'track-report.cjs');

for (const f of [CORE_PATH, CLI_PATH]) {
  if (!fs.existsSync(f)) {
    console.error('找不到文件: ' + f);
    process.exit(1);
  }
}

const core = require(CORE_PATH);
const cli = require(CLI_PATH);

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

function row(o) {
  return Object.assign(
    {
      event: 'landing_view',
      day: '2026-11-10',
      visitorId: null,
      userId: null,
      slug: null,
      source: null,
      medium: null,
      campaign: null,
      referrer: null,
    },
    o,
  );
}

// ---------- 固定数据集 ----------
// v1: 微信来 → 落地页 → 定价 → 注册 → 进合同模块 → 撞付费墙
// v2: 百度来 → 只看了落地页
// v3: 直接访问(没 visitorId, 只有 userId) → 落地页 → 登录 → 进劳动模块
const ROWS = [
  row({ event: 'landing_view', day: '2026-11-10', visitorId: 'v1', source: 'wechat_moments', medium: 'social' }),
  row({ event: 'pricing_view', day: '2026-11-10', visitorId: 'v1', source: 'wechat_moments' }),
  row({ event: 'signup_completed', day: '2026-11-10', visitorId: 'v1', userId: 'u1', source: 'wechat_moments' }),
  row({ event: 'landing_view', day: '2026-11-11', visitorId: 'v2', source: 'baidu_cpc', medium: 'cpc' }),
  row({ event: 'landing_view', day: '2026-11-11', userId: 'u2' }),
  row({ event: 'login_success', day: '2026-11-11', userId: 'u2' }),
  row({ event: 'module_view', day: '2026-11-11', userId: 'u2', slug: 'labour' }),
  row({ event: 'module_view', day: '2026-11-12', visitorId: 'v1', userId: 'u1', slug: 'contract', source: 'wechat_moments' }),
  row({ event: 'paywall_hit', day: '2026-11-12', visitorId: 'v1', userId: 'u1', source: 'wechat_moments' }),
];

console.log('▶ 访客去重口径');
ok(core.uniqueVisitors(ROWS) === 3, '三个访客(v1 / v2 / 只有 userId 的 u2)', core.uniqueVisitors(ROWS));
ok(
  core.uniqueVisitors([row({ visitorId: 'v1', userId: 'u1' }), row({ visitorId: 'v1', userId: 'u9' })]) === 1,
  '同一个 visitorId 只算一个访客(哪怕 userId 不同)',
);
ok(
  core.uniqueVisitors([row({ visitorId: null, userId: null })]) === 0,
  '既没 visitorId 也没 userId 的不计',
);
ok(
  core.uniqueVisitors([row({ userId: 'u1' }), row({ userId: 'u1' })]) === 1,
  '同一个 userId 只算一个访客',
);
ok(
  core.uniqueVisitors([row({ visitorId: 'v1' }), row({ userId: 'v1' })]) === 2,
  'visitorId 和 userId 是两套 id, 不该合并',
);

console.log('\n▶ 漏斗各级(真漏斗: 本级 ∩ 上一级)');
const funnel = core.aggregateFunnel(ROWS, cli.FUNNEL);
ok(funnel.length === 4, '漏斗 4 级', funnel.length);
ok(funnel[0].key === 'acquire' && funnel[3].key === 'pay', '漏斗顺序 acquire → pay');
ok(funnel[0].events === 4, '获客级 4 次事件(落地页3 + 定价1)', funnel[0].events);
ok(funnel[0].visitors === 3, '获客级 3 个访客', funnel[0].visitors);
ok(funnel[0].rate === null, '第一级没有相对转化率', funnel[0].rate);
ok(funnel[1].events === 1 && funnel[1].visitors === 1, '注册级 1 次 / 1 访客', JSON.stringify(funnel[1]));
ok(Math.abs(funnel[1].rate - 1 / 3) < 1e-9, '注册级转化率 = 1/3', funnel[1].rate);
ok(
  funnel[2].events === 1 && funnel[2].visitors === 1,
  '激活级只算「也注册过」的那部分(老用户 u2 不算)',
  JSON.stringify(funnel[2]),
);
ok(Math.abs(funnel[2].rate - 1) < 1e-9, '激活级转化率 = 1/1(不再是 200%)', funnel[2].rate);
ok(funnel[2].raw_visitors === 2 && funnel[2].raw_events === 3, '激活级原始数保留(2 人 / 3 次)', JSON.stringify(funnel[2]));
ok(funnel[3].events === 1 && funnel[3].visitors === 1, '付费意图级 1 次 / 1 访客', JSON.stringify(funnel[3]));
ok(Math.abs(funnel[3].rate - 1) < 1e-9, '付费意图级转化率 = 1/1', funnel[3].rate);

console.log('\n▶ 真漏斗的两条性质');
ok(
  funnel.every((s) => s.rate === null || (s.rate >= 0 && s.rate <= 1)),
  '转化率永远在 0~100% 之间(不会出现 200%)',
  funnel.map((s) => s.key + ':' + s.rate).join(' '),
);
let monotonic = true;
for (let i = 1; i < funnel.length; i++) if (funnel[i].visitors > funnel[i - 1].visitors) monotonic = false;
ok(monotonic, '访客数逐级不增(漏斗是子集关系)', funnel.map((s) => s.visitors).join(' → '));

console.log('\n▶ 上一级为 0 时不能算转化率');
const zeroFunnel = core.aggregateFunnel([row({ event: 'signup_completed', visitorId: 'v9' })], cli.FUNNEL);
ok(zeroFunnel[1].rate === null, '上一级 0 访客 → 转化率为 null(不是 Infinity)', zeroFunnel[1].rate);

console.log('\n▶ 事件明细');
const evs = core.aggregateEvents(ROWS, cli.EVENT_LABELS);
ok(evs[0].event === 'landing_view', '按字典顺序输出, 第一个是 landing_view', evs[0].event);
const byName = Object.fromEntries(evs.map((e) => [e.event, e]));
ok(byName.landing_view.events === 3 && byName.landing_view.visitors === 3, '落地页 3 次 / 3 访客');
ok(byName.module_view.events === 2 && byName.module_view.visitors === 2, '进入模块 2 次 / 2 访客');
ok(byName.cta_click.events === 0 && byName.cta_click.visitors === 0, '没发生的事件是 0 / 0');
ok(evs.length === Object.keys(cli.EVENT_LABELS).length, '事件明细覆盖字典里每一个事件', evs.length);

console.log('\n▶ 按天');
const daily = core.dailySeries(ROWS);
ok(daily.length === 3, '三天', daily.length);
ok(daily[0].day === '2026-11-10' && daily[2].day === '2026-11-12', '按日期升序', JSON.stringify(daily.map((d) => d.day)));
ok(daily[0].count === 3 && daily[1].count === 4 && daily[2].count === 2, '每天的条数', JSON.stringify(daily));

console.log('\n▶ 来源归因');
const src = core.sourceAttribution(ROWS);
ok(src.length === 1, '只有一个渠道带来注册', JSON.stringify(src));
ok(src[0].source === 'wechat_moments', '来源是 utm_source', src[0].source);
ok(src[0].signups === 1 && src[0].users === 1, '注册 1 个 / 用户 1 个', JSON.stringify(src[0]));
const refSrc = core.sourceAttribution([row({ event: 'signup_completed', visitorId: 'v5', referrer: 'https://example.com/a' })]);
ok(refSrc[0].source === 'referrer:example.com', '没有 utm 就退回 referrer(按 host 归并)', refSrc[0].source);
const directSrc = core.sourceAttribution([row({ event: 'signup_completed', visitorId: 'v6' })]);
ok(directSrc[0].source === '(直接访问)', '什么都没有算直接访问', directSrc[0].source);
ok(
  core.sourceAttribution([row({ event: 'landing_view', visitorId: 'v7', source: 'x' })]).length === 0,
  '只有注册成功事件才算归因',
);

console.log('\n▶ 渠道流量(全部事件)');
const traffic = core.trafficBySource(ROWS);
ok(traffic.length === 3, '三个来源', JSON.stringify(traffic.map((t) => t.source)));
ok(traffic[0].source === 'wechat_moments' && traffic[0].events === 5, '微信 5 次事件', JSON.stringify(traffic[0]));
ok(traffic[0].visitors === 1, '微信 1 个访客', traffic[0].visitors);
ok(traffic[1].source === '(直接访问)' && traffic[1].events === 3, '直接访问 3 次事件', JSON.stringify(traffic[1]));

console.log('\n▶ 站内跳转不能冒充渠道(2026-11-15 加)');
// 背景: 同站跳转时 document.referrer = 本站上一个页面。
//   第一次跑服务器报表时, 「渠道流量」里 4 条 referrer 行**全是**自引用
//   (zqzxfsbd.cn/、zqzxfsbd.cn/login、www.zqzxfsbd.cn、152.136.101.56),
//   真实外部渠道 0 条 —— 不修的话, 渠道报表永远在跟自己的站内跳转较劲。
const SELF = ['https://zqzxfsbd.cn/', 'https://www.zqzxfsbd.cn/', 'https://zqzxfsbd.cn/login', 'https://152.136.101.56/'];
for (const ref of SELF) {
  ok(core.isSelfReferrer(ref) === true, '自引用 referrer 被认出来: ' + ref);
}
ok(core.isSelfReferrer('https://zhihu.com/question/123') === false, '外部 referrer 不算自引用');
ok(core.isSelfReferrer('') === false, '空 referrer 不算自引用');
ok(core.isSelfReferrer('not a url') === false, '非法 URL 不算自引用(不能炸)');
ok(core.isSelfReferrer(null) === false, 'null referrer 不算自引用');

const selfTraffic = core.trafficBySource([
  row({ event: 'landing_view', visitorId: 'v1', referrer: 'https://zqzxfsbd.cn/' }),
  row({ event: 'landing_view', visitorId: 'v1', referrer: 'https://zqzxfsbd.cn/login' }),
  row({ event: 'landing_view', visitorId: 'v2', referrer: 'https://zhihu.com/q/1' }),
]);
const selfRow = selfTraffic.find((t) => t.source === '(站内跳转)');
ok(!!selfRow, '站内跳转单独归一类', JSON.stringify(selfTraffic.map((t) => t.source)));
ok(selfRow && selfRow.events === 2 && selfRow.visitors === 1, '站内跳转 2 次 / 1 访客', JSON.stringify(selfRow));
ok(
  selfTraffic.some((t) => t.source === 'referrer:zhihu.com'),
  '外部 referrer 按 host 归并成 referrer:zhihu.com',
  JSON.stringify(selfTraffic.map((t) => t.source)),
);
ok(
  selfTraffic.filter((t) => t.source.indexOf('referrer:') === 0).length === 1,
  '同一个外部站点的两条 referrer 合成一行',
);

// SELF_HOSTS 必须覆盖 channels.json 里的 baseUrl(改域名忘了改这里, 报表就失真了)
const baseUrl = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'lib', 'channels.json'), 'utf8')).baseUrl;
const baseHost = new URL(baseUrl).hostname.replace(/^www\./, '');
ok(
  core.SELF_HOSTS.indexOf(baseHost) !== -1,
  'SELF_HOSTS 覆盖了 baseUrl 的主机名(' + baseHost + ')',
  JSON.stringify(core.SELF_HOSTS),
);
ok(core.sourceBucket(row({ source: 'xiaohongshu', referrer: 'https://zqzxfsbd.cn/' })) === 'xiaohongshu',
  '有 utm_source 时优先用 utm(站内 referrer 不覆盖归因)');
ok(core.sourceBucket(row({ referrer: 'https://zqzxfsbd.cn/' })) === '(站内跳转)', '只有站内 referrer → 站内跳转');
ok(core.sourceBucket(row({})) === '(直接访问)', '什么都没有 → 直接访问');

console.log('\n▶ 模块分布');
const mods = core.moduleDistribution(ROWS);
ok(mods.length === 2, '两个模块', JSON.stringify(mods.map((m) => m.slug)));
ok(mods[0].slug === 'contract' || mods[0].slug === 'labour', '模块按次数排序');
ok(mods.every((m) => m.events === 1 && m.visitors === 1), '每个模块 1 次 / 1 访客');
const noSlug = core.moduleDistribution([row({ event: 'module_view', visitorId: 'v8' })]);
ok(noSlug[0].slug === '(未标 slug)', '没标 slug 的归到「未标 slug」', noSlug[0].slug);

console.log('\n▶ ★ 报表脚本渲染的数 == 聚合核心算的数');
const text = cli.renderReport(ROWS, 30, '2026-11-01');
ok(text.includes('转化漏斗报表'), '报表有标题');
ok(text.includes('总事件数: ' + ROWS.length), '总事件数对得上', text.match(/总事件数: \d+/));
ok(text.includes('去重访客: 3'), '去重访客对得上', text.match(/去重访客: \d+/));

// 逐级把渲染出来的数字抠出来, 和核心算的数比
const funnelLines = text
  .split('\n')
  .filter((l) => /^(获客|注册|激活|付费意图)\s/.test(l.trim()));
ok(funnelLines.length === 4, '报表里有 4 行漏斗', funnelLines.length);
funnel.forEach((stage, i) => {
  const line = funnelLines[i] || '';
  const m = line.trim().match(/^(\S+)\s+(\d+)\s+(\d+)\s+(.*)$/);
  ok(!!m, '第' + (i + 1) + '级能解析出数字: ' + line);
  if (!m) return;
  ok(m[1] === stage.label, stage.key + ' 名称一致', m[1]);
  ok(Number(m[2]) === stage.events, stage.key + ' 事件数一致(报表 ' + m[2] + ' vs 核心 ' + stage.events + ')');
  ok(Number(m[3]) === stage.visitors, stage.key + ' 访客数一致(报表 ' + m[3] + ' vs 核心 ' + stage.visitors + ')');
});
ok(/注册\s+1\s+1\s+33\.3%/.test(text), '注册级转化率 33.3%', text.match(/注册\s+\d+\s+\d+\s+[\d.]+%/));
ok(/付费意图\s+1\s+1\s+100\.0%/.test(text), '付费意图级转化率 100.0%', text.match(/付费意图\s+\d+\s+\d+\s+[\d.]+%/));
ok(text.includes('原始 2 人 / 3 次'), '原始数差异被标出来了(不让人以为数据丢了)');

console.log('\n▶ 空数据');
const emptyText = cli.renderReport([], 30, '2026-11-01');
ok(emptyText.includes('还没有任何埋点数据'), '空数据有明确提示');
ok(emptyText.includes('去重访客: 0'), '空数据时去重访客是 0');
ok(!emptyText.includes('NaN'), '空数据时不能出现 NaN');
ok(!text.includes('NaN'), '有数据时也不能出现 NaN');

console.log('\n▶ 坏数据不炸');
const broken = core.aggregateFunnel([row({ event: 'landing_view', visitorId: undefined, day: undefined })], cli.FUNNEL);
ok(broken[0].visitors === 0, 'visitorId 是 undefined 也不炸', broken[0].visitors);
const noDay = core.dailySeries([row({ day: undefined })]);
ok(noDay.length === 1, 'day 是 undefined 也有一条(桶为空串)', JSON.stringify(noDay));

console.log('\n════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
