#!/usr/bin/env node
// =====================================================
// 公网黑盒验证: 转化漏斗埋点接口 (2026-11-14)
// =====================================================
// 验的是「从外面看这个接口对不对」, 不碰数据库:
//   1. 合法事件 → 204 且不返回 body
//   2. 非法事件名 → 204(不报错, 也不该有副作用)
//   3. 坏 body / 缺 event → 204(绝不能 500)
//   4. 超长字段 / 嵌套 props → 204(不能把服务器搞挂)
//   5. 埋点接口不要求登录(匿名可打, 这是漏斗最上游)
//
// 落库层面的验证在服务器上跑: node scripts/verify-track.cjs
//
// 用法: node verify-track-online.cjs [基准URL]
// 退出码: 0 = 全部通过, 1 = 有失败
// =====================================================
const BASE = process.argv[2] || 'https://zqzxfsbd.cn';

let PASS = 0;
let FAIL = 0;
const failures = [];
const ok = (m, d) => {
  PASS++;
  console.log('  PASS  ' + m);
  if (d !== undefined) console.log('        ' + String(d).slice(0, 300));
};
const bad = (m, d) => {
  FAIL++;
  failures.push(m);
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d).slice(0, 300));
};

async function post(body, headers = {}) {
  const res = await fetch(BASE + '/api/track', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  let text = '';
  try {
    text = await res.text();
  } catch {
    text = '';
  }
  return { status: res.status, text };
}

(async () => {
  console.log('目标:', BASE);
  console.log('');

  // 1. 合法事件
  console.log('▶ 合法事件');
  const r1 = await post({
    event: 'landing_view',
    path: '/',
    visitorId: 'online-probe-' + Date.now(),
    source: 'online_probe',
  });
  r1.status === 204
    ? ok('合法事件 → 204', 'status=' + r1.status)
    : bad('合法事件应返回 204', 'status=' + r1.status + ' body=' + r1.text.slice(0, 200));
  r1.text === ''
    ? ok('204 没有 body')
    : bad('204 不该有 body', r1.text.slice(0, 120));

  // 2. 非法事件名
  console.log('');
  console.log('▶ 非法事件名');
  const r2 = await post({ event: 'definitely_not_an_event', visitorId: 'online-probe' });
  r2.status === 204
    ? ok('非法事件名 → 204(不报错)', 'status=' + r2.status)
    : bad('非法事件名应返回 204', 'status=' + r2.status);

  // 3. 坏 body
  console.log('');
  console.log('▶ 坏 body');
  const r3 = await post('not-json');
  r3.status === 204
    ? ok('非 JSON → 204', 'status=' + r3.status)
    : bad('非 JSON 应返回 204', 'status=' + r3.status + ' body=' + r3.text.slice(0, 200));
  const r3b = await post({ visitorId: 'x' });
  r3b.status === 204
    ? ok('缺 event → 204', 'status=' + r3b.status)
    : bad('缺 event 应返回 204', 'status=' + r3b.status);
  const r3c = await post([]);
  r3c.status === 204
    ? ok('数组 body → 204', 'status=' + r3c.status)
    : bad('数组 body 应返回 204', 'status=' + r3c.status);

  // 4. 极端输入
  console.log('');
  console.log('▶ 极端输入');
  const r4 = await post({
    event: 'cta_click',
    visitorId: 'x'.repeat(5000),
    path: 'y'.repeat(5000),
    source: 'z'.repeat(5000),
    props: { deep: { a: { b: { c: 1 } } }, arr: [1, 2, 3], big: 'w'.repeat(100000) },
  });
  r4.status === 204
    ? ok('超长字段 + 嵌套 props → 204', 'status=' + r4.status)
    : bad('超长字段应返回 204', 'status=' + r4.status + ' body=' + r4.text.slice(0, 200));

  // 5. 匿名可打
  console.log('');
  console.log('▶ 匿名可打');
  const r5 = await post({ event: 'cta_click', path: '/', visitorId: 'anon-probe' });
  r5.status === 204
    ? ok('不带任何 cookie 也能上报(落地页访客没登录)', 'status=' + r5.status)
    : bad('匿名上报应返回 204', 'status=' + r5.status);

  // 6. GET 不该有副作用
  console.log('');
  console.log('▶ GET /api/track');
  const g = await fetch(BASE + '/api/track', { method: 'GET' });
  g.status === 404 || g.status === 405
    ? ok('GET 被拒(405/404), 正常', 'status=' + g.status)
    : bad('GET 应该被拒', 'status=' + g.status);

  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
  if (failures.length) {
    console.log('  失败项:');
    failures.forEach((f) => console.log('   - ' + f));
  }
  console.log('  提示: 落库层面还要在服务器上跑 node scripts/verify-track.cjs');
  console.log('════════════════════════════════');
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error('执行异常:', e);
  process.exit(1);
});
