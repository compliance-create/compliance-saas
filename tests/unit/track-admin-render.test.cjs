// ============================================================
// 转化漏斗看板 · 服务端渲染回归
// ============================================================
// 为什么单独测: 本机没有 PostgreSQL, 带库的页面跑不起来;
// 而「后台页在首屏渲染就崩」这类问题(tsc、next build 都查不出来)
// 上线后排查起来最费时间。
//
// 这里用 react-dom/server 把 /admin/track 渲染成 HTML:
//   - prisma 打桩(数据由本文件注入)
//   - 断言空数据和有数据两种情况都不崩、结构都在
//
// 用法: node track-admin-render.test.cjs <项目根目录> <编译输出目录>
// ============================================================
const path = require('path');
const fs = require('fs');
const Module = require('module');

const ROOT = process.argv[2] || path.resolve(__dirname, '../..');
const OUT = process.argv[3] || path.join(__dirname, 'ui-out');

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === 'next/link') {
    return path.join(__dirname, 'stub-next-link.cjs');
  }
  if (request === '@/lib/prisma') {
    return path.join(__dirname, 'stub-prisma.cjs');
  }
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(OUT, request.slice(2)), ...args);
  }
  return origResolve.call(this, request, ...args);
};

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const PAGE = path.join(OUT, 'app', '(admin)', 'admin', 'track', 'page.js');
if (!fs.existsSync(PAGE)) {
  console.error('找不到编译产物: ' + PAGE);
  process.exit(1);
}
const TrackPage = require(PAGE).default;

function row(o) {
  return Object.assign(
    {
      event: 'landing_view',
      day: '2026-11-14',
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

async function render(rows, searchParams) {
  global.__TRACK_ROWS__ = rows;
  global.__PRISMA_CALLS__ = [];
  // 服务端组件是 async, 先 await 出元素再渲染
  const element = await TrackPage({ searchParams: searchParams || {} });
  return renderToStaticMarkup(element);
}

(async () => {
  console.log('▶ 空数据: 看板不能崩, 而且要告诉运营下一步做什么');
  const emptyHtml = await render([]);
  ok(emptyHtml.includes('转化漏斗'), '标题在');
  ok(emptyHtml.includes('还没有任何埋点数据'), '空状态标题在');
  ok(emptyHtml.includes('verify-track.cjs'), '空状态给出了验证命令');
  ok(emptyHtml.includes('docs/CHANNELS.md'), '空状态指向了渠道链接规范');
  ok(!emptyHtml.includes('NaN'), '空数据时不能出现 NaN');
  ok(!emptyHtml.includes('undefined'), '空数据时不能出现 undefined');
  ok(
    (global.__PRISMA_CALLS__ || []).length === 1 &&
      global.__PRISMA_CALLS__[0] &&
      global.__PRISMA_CALLS__[0].select &&
      global.__PRISMA_CALLS__[0].select.event === true,
    '只查了 TrackEvent 一张表, 且 select 了需要的字段',
    JSON.stringify((global.__PRISMA_CALLS__ || [])[0] || {}).slice(0, 160),
  );

  console.log('\n▶ 有数据: 漏斗 / 来源 / 模块都在');
  const rows = [
    row({ event: 'landing_view', visitorId: 'v1', source: 'wechat_moments' }),
    row({ event: 'signup_completed', visitorId: 'v1', userId: 'u1', source: 'wechat_moments' }),
    row({ event: 'login_success', visitorId: 'v2', userId: 'u2' }),
    row({ event: 'module_view', visitorId: 'v2', userId: 'u2', slug: 'labour' }),
    row({ event: 'paywall_hit', visitorId: 'v2', userId: 'u2' }),
  ];
  const html = await render(rows, { days: '30' });
  ok(html.includes('转化漏斗'), '标题在');
  ok(html.includes('获客'), '漏斗第一级在');
  ok(html.includes('注册'), '漏斗第二级在');
  ok(html.includes('激活'), '漏斗第三级在');
  ok(html.includes('付费意图'), '漏斗第四级在');
  ok(html.includes('总事件数'), '概览卡片在');
  ok(html.includes('去重访客'), '去重访客卡片在');
  ok(html.includes('wechat_moments'), '来源表里有渠道名');
  ok(html.includes('labour'), '模块分布里有 slug');
  ok(html.includes('来源归因'), '来源归因段在');
  ok(html.includes('渠道流量'), '渠道流量段在');
  ok(html.includes('事件明细'), '事件明细段在');
  ok(!html.includes('NaN'), '不能出现 NaN');
  ok(!html.includes('undefined'), '不能出现 undefined');

  console.log('\n▶ 来源分类: 已知渠道 / 站内跳转 / 外部引荐 分开标');
  const mixedHtml = await render(
    [
      ...rows,
      row({ event: 'landing_view', visitorId: 'v3', referrer: 'https://zqzxfsbd.cn/' }),
      row({ event: 'landing_view', visitorId: 'v4', referrer: 'https://zhihu.com/q/1' }),
      row({ event: 'landing_view', visitorId: 'v5' }),
    ],
    { days: '30' },
  );
  ok(mixedHtml.includes('已知渠道'), 'utm 渠道标成「已知渠道」');
  ok(mixedHtml.includes('站内'), '站内跳转单独标出来');
  ok(mixedHtml.includes('外部引荐'), '站外 referrer 标成「外部引荐」');
  ok(mixedHtml.includes('referrer:zhihu.com'), '外部 referrer 按 host 显示');
  ok(mixedHtml.includes('(站内跳转)'), '站内跳转单独一行');
  ok(mixedHtml.includes('(直接访问)'), '直接访问单独一行');

  console.log('\n▶ 时间窗口切换');
  ok(html.includes('/admin/track?days=7'), '有 7 天入口');
  ok(html.includes('/admin/track?days=90'), '有 90 天入口');
  const html90 = await render(rows, { days: '90' });
  ok(html90.includes('最近 90 天'), 'days=90 生效', html90.match(/最近 \d+ 天/));

  console.log('\n▶ 非法参数要被夹住, 不能把库查崩');
  const htmlBad = await render(rows, { days: 'abc' });
  ok(htmlBad.includes('最近 30 天'), 'days=abc 退回 30 天', htmlBad.match(/最近 \d+ 天/));
  const htmlHuge = await render(rows, { days: '99999' });
  ok(htmlHuge.includes('最近 365 天'), 'days=99999 夹到 365 天', htmlHuge.match(/最近 \d+ 天/));

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
  console.log('════════════════════════════════');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('渲染测试异常:', e);
  process.exit(1);
});
