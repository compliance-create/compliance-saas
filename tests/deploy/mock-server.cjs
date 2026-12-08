#!/usr/bin/env node
// 假路由服务器 —— 给 tests/deploy/verify-routes.test.sh 用。
//
// 用法: node mock-server.cjs <port> <mode>
//   mode = good   → 全部返回期望的状态码
//   mode = broken → /cases 返回 500(模拟"页面挂了但部署还在报绿")
//
// ⚠ 为什么这里要**逐条登记**, 而不是"没登记就一律 200"(2026-11-30 修):
//   原来未登记的路径都返回 200。2026-11-28 给 deploy/verify-routes.sh 加了 6 条新探针
//   (正文含「劳动用工实务库」/ 竖列入口计数 / GET 问答接口 405 / 未登录 POST 401 /
//   两处「AI 问答」区块), 假服务器一条都没建模 ——
//   于是反向测试连续两次全套件都红在同一处, 但报出来的是「统计不对」,
//   真正的信息(哪 6 条探针挂了)被淹没在噪音里, 没人查出根因。
//   现在改成**白名单**: 没登记的路径一律 404 ——
//   脚本加一条新探针而这里没跟上 → good 模式立刻变红 → 逼着补登记。
//   配套: tests/deploy/verify-routes.test.sh 的期望条数**从脚本里推导**, 不再写死。
//
// 期望的状态码(与 deploy/verify-routes.sh 里的清单一一对应):
//   普通页面 200, /admin/track 307, POST /api/track 204,
//   财务模型导出接口(未登录) 401, 支付状态接口(未登录) 401,
//   微信支付回调(只有 POST) 用 GET 探 → 405,
//   劳动用工问答接口(只有 POST) 用 GET 探 → 405 / 未登录 POST → 401。
const http = require('http');

const port = Number(process.argv[2] || 34100);
const mode = process.argv[3] || 'good';

// 首页正文: 必须含「劳动用工实务库」, 且要有 2 处 /labour-guide 链接
// (真实首页: 顶部导航 / 深色板块的「进入劳动用工实务库」按钮)
// ⚠ 2026-12-01: 原来是 3 处 —— 法律合规卡左侧那条竖列直入口按用户要求删了。
// ⚠ 2026-12-01 第二轮: 首页改用宽容器(container-wide), 且「三件事」改成平铺
//   (页面里不能再有 snap-x 横向滚动痕迹, 也不能再有「法律文书 / 案件分析」)。
//   这里要跟得上真实页面的形态, 否则 verify-routes.sh 的正文探针就是一句空话。
const HOME_BODY = [
  '<html><body>',
  '<div class="container-wide">',
  '<h1>众泉咨询 · 劳动用工实务库</h1>',
  '<nav><a href="/labour-guide">劳动用工实务库</a></nav>',
  '<div><a href="/labour-guide">进入劳动用工实务库</a></div>',
  '<ul><li>收入驱动线: 量 × 价拆解</li><li>DCF 折现 + 自由现金流框架</li></ul>',
  // 深色板块的黑卡片(2026-12-01 第四轮放大字号后的形态)
  '<h3 class="text-base font-semibold text-paper-50 md:text-lg">第1篇 · 招聘入职</h3>',
  '<a class="group flex items-center justify-between gap-2 text-base text-paper-200/85" href="/labour-guide/p1c1">招聘广告的发布与合规</a>',
  '</div>',
  '</body></html>',
].join('\n');

// 反证用的"旧首页"(两种):
//   oldhome —— 改版前的形态: 把**不该再出现**的东西放回去(snap-x / 法律文书 / 案件分析)
//   nocard —— 把**该出现**的东西删掉(能力清单: 收入驱动线 / DCF 折现)
// 两者都必须让对应的探针变红 —— 否则那些探针可能只是恒绿的假守卫。
const HOME_BODY_OLD = [
  '<html><body>',
  '<div class="container-wide">',
  '<h1>众泉咨询 · 劳动用工实务库</h1>',
  '<nav><a href="/labour-guide">劳动用工实务库</a></nav>',
  '<div><a href="/labour-guide">进入劳动用工实务库</a></div>',
  '<ul><li>收入驱动线: 量 × 价拆解</li><li>DCF 折现 + 自由现金流框架</li></ul>',
  // ⚠ 字号类留着 —— 这一组只该让「snap-x / 法律文书 / 案件分析」三条反向探针变红
  '<h3 class="text-base font-semibold text-paper-50 md:text-lg">第1篇 · 招聘入职</h3>',
  '<a class="group flex items-center justify-between gap-2 text-base text-paper-200/85" href="/labour-guide/p1c1">招聘广告的发布与合规</a>',
  '<div class="snap-x snap-mandatory">法律文书 + 案件分析</div>',
  '</div>',
  '</body></html>',
].join('\n');

const HOME_BODY_NOCARD = [
  '<html><body>',
  '<div class="container-wide">',
  '<h1>众泉咨询 · 劳动用工实务库</h1>',
  '<nav><a href="/labour-guide">劳动用工实务库</a></nav>',
  '<div><a href="/labour-guide">进入劳动用工实务库</a></div>',
  // ⚠ 能力清单被删, 但**字号类要留着** —— 这一组只该让"能力清单"那两条探针变红;
  //   连字号一起删 → 失败数对不上, 就分不清是哪条探针坏了。
  '<h3 class="text-base font-semibold text-paper-50 md:text-lg">第1篇 · 招聘入职</h3>',
  '<a class="group flex items-center justify-between gap-2 text-base text-paper-200/85" href="/labour-guide/p1c1">招聘广告的发布与合规</a>',
  '</div>',
  '</body></html>',
].join('\n');

// 反证用的"小字号首页"(2026-12-01 第四轮):
//   smallfont —— 把**放大过的字号**退回上一版(标题 16px / 主题链接 14px)
//   必须让对应的两条正向探针变红 —— 否则它们可能只是恒绿的假守卫。
const HOME_BODY_SMALLFONT = [
  '<html><body>',
  '<div class="container-wide">',
  '<h1>众泉咨询 · 劳动用工实务库</h1>',
  '<nav><a href="/labour-guide">劳动用工实务库</a></nav>',
  '<div><a href="/labour-guide">进入劳动用工实务库</a></div>',
  '<ul><li>收入驱动线: 量 × 价拆解</li><li>DCF 折现 + 自由现金流框架</li></ul>',
  '<h3 class="font-semibold text-paper-50">第1篇 · 招聘入职</h3>',
  '<a class="group flex items-center justify-between gap-2 text-sm text-paper-200/85" href="/labour-guide/p1c1">招聘广告的发布与合规</a>',
  '</div>',
  '</body></html>',
].join('\n');

// 章节页正文: 必须含「AI 问答」区块(前端入口真的上线了)
const GUIDE_BODY = [
  '<html><body>',
  '<h1>劳动用工实务库 · 第1章</h1>',
  '<section><h2>AI 问答</h2><p>把问题写下来, 给出可核对的结论。</p></section>',
  '</body></html>',
].join('\n');

const PLAIN = '<html><body>ok</html></body>';

// 「方法 + 路径」→ 期望响应。
// ⚠ 这张表就是 deploy/verify-routes.sh 的镜像 —— 那边加一条, 这边必须加一条。
const ROUTES = {
  // --- 公开页面 ---
  'GET /': { status: 200, body: HOME_BODY },
  'GET /pricing': { status: 200, body: PLAIN },
  'GET /login': { status: 200, body: PLAIN },
  'GET /method': { status: 200, body: PLAIN },
  'GET /register': { status: 200, body: PLAIN },
  'GET /marketing/privacy': { status: 200, body: PLAIN },
  'GET /marketing/terms': { status: 200, body: PLAIN },
  // --- 获客落地页 ---
  'GET /industries': { status: 200, body: PLAIN },
  'GET /industries/catering': { status: 200, body: PLAIN },
  'GET /cases': { status: 200, body: PLAIN },
  'GET /cases/labour-overtime-hourly-rate': { status: 200, body: PLAIN },
  'GET /partner-check': { status: 200, body: PLAIN },
  // --- 劳动用工实务库 ---
  'GET /labour-guide': { status: 200, body: GUIDE_BODY },
  'GET /labour-guide/p1c1': { status: 200, body: GUIDE_BODY },
  // 自绘流程图走 API 路由流式返回
  'GET /api/labour-guide/chart/chart-01': { status: 200, body: PLAIN },
  // 问答接口只导出 POST → GET 应 405; 未登录 POST 应 401
  'GET /api/labour-guide/answer': { status: 405, headers: { allow: 'POST' } },
  'POST /api/labour-guide/answer': { status: 401, body: 'unauthorized' },
  // --- 后台漏斗看板: 未登录应跳登录 ---
  'GET /admin/track': { status: 307, headers: { location: '/login' } },
  // --- 财务模型导出接口(未登录 401) ---
  'GET /api/finance/models/deploy-probe/export': { status: 401, body: 'unauthorized' },
  // --- 支付相关接口(未登录 401 / 只导出 POST → GET 405) ---
  'GET /api/billing/status': { status: 401, body: 'unauthorized' },
  'GET /api/wechat/pay/notify': { status: 405, headers: { allow: 'POST' } },
  // --- 管理员退款接口(只导出 POST → GET 405 / 未登录 POST → 403) ---
  'GET /api/admin/billing/refund': { status: 405, headers: { allow: 'POST' } },
  'POST /api/admin/billing/refund': { status: 403, body: 'forbidden' },
  // --- 埋点接收端(白名单外事件名 → 204 且不写库) ---
  'POST /api/track': { status: 204 },
};

const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (mode === 'broken' && req.method === 'GET' && path === '/cases') {
    res.writeHead(500);
    res.end('boom');
    return;
  }
  // 反证模式: 首页回到"改版前"的形态 → 两条反向探针必须变红
  if (mode === 'oldhome' && req.method === 'GET' && path === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(HOME_BODY_OLD);
    return;
  }
  // 反证模式: 能力清单被删掉 → 两条正向探针必须变红
  if (mode === 'nocard' && req.method === 'GET' && path === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(HOME_BODY_NOCARD);
    return;
  }
  // 反证模式: 字号退回小字 → 两条字号正向探针必须变红
  if (mode === 'smallfont' && req.method === 'GET' && path === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(HOME_BODY_SMALLFONT);
    return;
  }
  const route = ROUTES[req.method + ' ' + path];
  if (!route) {
    // 没登记 = 假服务器没跟上 verify-routes.sh 的新探针 → 404, 让反向测试变红。
    // (绝不能"没登记就 200" —— 那会让新探针的期望状态码变成一句空话)
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('mock server: not registered → ' + req.method + ' ' + path);
    return;
  }
  const headers = Object.assign({ 'content-type': 'text/html' }, route.headers || {});
  res.writeHead(route.status, headers);
  res.end(route.body || '');
});

server.listen(port, '127.0.0.1', () => {
  console.log('mock server on ' + port + ' mode=' + mode);
});
