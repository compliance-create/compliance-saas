#!/usr/bin/env node
// 假路由服务器 —— 给 tests/deploy/verify-routes.test.sh 用。
//
// 用法: node mock-server.cjs <port> <mode>
//   mode = good   → 全部返回期望的状态码
//   mode = broken → /cases 返回 500(模拟"页面挂了但部署还在报绿")
//
// 期望的状态码(和 deploy/verify-routes.sh 里的清单一致):
//   普通页面 200, /admin/track 307, POST /api/track 204,
//   财务模型导出接口(未登录) 401, 支付状态接口(未登录) 401,
//   微信支付回调(只有 POST) 用 GET 探 → 405
const http = require('http');

const port = Number(process.argv[2] || 34100);
const mode = process.argv[3] || 'good';

const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (req.method === 'POST' && path === '/api/track') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (path === '/admin/track') {
    res.writeHead(307, { location: '/login' });
    res.end();
    return;
  }
  if (/^\/api\/finance\/models\/[^/]+\/export$/.test(path)) {
    res.writeHead(401);
    res.end('unauthorized');
    return;
  }
  if (path === '/api/billing/status') {
    res.writeHead(401);
    res.end('unauthorized');
    return;
  }
  if (path === '/api/wechat/pay/notify') {
    res.writeHead(405, { allow: 'POST' });
    res.end('method not allowed');
    return;
  }
  if (mode === 'broken' && path === '/cases') {
    res.writeHead(500);
    res.end('boom');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<html>ok</html>');
});

server.listen(port, '127.0.0.1', () => {
  console.log('mock server on ' + port + ' mode=' + mode);
});
