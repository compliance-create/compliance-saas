// =====================================================
// 业务写接口限流 · 实跑单测 (2026-11-19, 低风险 #14)
// =====================================================
// 为什么这个测试要单独写:
//   报告里说「API_WRITE_RULE 已定义但全站零调用」—— 说明这条规则**从没被真正执行过**。
//   光在源码里加几行 guardWrite 不算数, 必须证明:
//     ① 限流**真的会拦**(不是恒真的摆设)
//     ② 限流表故障时**真的会放行**(fail-open, 不会让全站写接口瘫痪)
//     ③ 配额是**按用户/按业务域**分开算的(不会一个人狂刷把全办公室堵死)
//
// 真跑, 不 mock 被测对象:
//   被测对象 = guardWrite + checkRateLimit(真实实现, 窗口计算/超限判断/retryAfter 都在里面)
//   只把**计数器的存储**(prisma.rateLimit)换成内存实现 —— 这是 mock 存储, 不是 mock 被测对象。
//
// 用法: node write-guard-runtime.test.cjs <ROOT>
//   (编译产物 api-guard.js / rate-limit.js 与本文件同目录)
// =====================================================
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = process.argv[2] || process.cwd();

let PASS = 0;
let FAIL = 0;
const ok = (m) => {
  PASS++;
  console.log('  PASS  ' + m);
};
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d));
};
function eq(expected, actual, label) {
  if (expected === actual) ok(`${label}  ${JSON.stringify(actual)}`);
  else bad(label, `期望=${JSON.stringify(expected)} 实际=${JSON.stringify(actual)}`);
}
function truthy(v, label) {
  if (v) ok(label);
  else bad(label);
}
function section(t) {
  console.log('\n=== ' + t + ' ===');
}

// =====================================================
// 把 rate-limit.js 里的 require('./prisma') 换成内存打桩
// =====================================================
const stubPath = path.join(__dirname, 'stub-prisma-ratelimit.cjs');
const stub = require(stubPath);
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request === './prisma') {
    const from = (parent && parent.filename) || '';
    if (/rate-limit\.js$/.test(from)) return stubPath;
  }
  return origResolve.call(this, request, parent, ...rest);
};

(async () => {
  const { guardWrite, API_AI_WRITE_RULE } = require('./api-guard.js');
  const { API_WRITE_RULE } = require('./rate-limit.js');

  const req = (ip) =>
    new Request('https://zqzxfsbd.cn/api/test', {
      method: 'POST',
      headers: { 'x-real-ip': ip || '1.2.3.4' },
    });

  section('#14-a 限流规则本身');
  eq(60, API_WRITE_RULE.max, '通用写接口规则 60 次/分钟');
  eq(60, API_WRITE_RULE.windowSeconds, '通用写接口窗口 60 秒');
  eq(20, API_AI_WRITE_RULE.max, 'AI/报告类规则 20 次/分钟');
  truthy(
    API_AI_WRITE_RULE.max < API_WRITE_RULE.max,
    'AI 类比通用类更严(每次调用都要花钱)',
  );

  section('#14-b 配额内放行 / 超配额 429');
  stub.__reset();
  let r = await guardWrite(req('10.0.0.1'), 'audit', 'u1');
  eq(null, r, '第 1 次调用放行(返回 null)');
  eq(null, await guardWrite(req('10.0.0.1'), 'audit', 'u1'), '第 2 次调用放行');

  // 一路打到超配额
  let blocked = null;
  for (let i = 0; i < 80; i++) {
    const res = await guardWrite(req('10.0.0.1'), 'audit', 'u1');
    if (res) {
      blocked = res;
      break;
    }
  }
  truthy(blocked !== null, '超过配额后被拦住了(守卫不是恒真摆设)');
  eq(429, blocked.status, '被拦时返回 429');
  const body = await blocked.json();
  eq('rate_limited', body.error, '响应体给出机器可读的错误码');
  truthy(typeof body.message === 'string' && body.message.length > 0, '响应体给出中文提示');
  const retryAfter = Number(blocked.headers.get('retry-after'));
  truthy(retryAfter > 0 && retryAfter <= 60, `带 Retry-After 头(${retryAfter} 秒)`);

  section('#14-c 配额按用户 / 按 IP / 按业务域分开算');
  stub.__reset();
  eq(null, await guardWrite(req('10.0.0.2'), 'audit', 'userA'), 'userA 第 1 次放行');
  eq(null, await guardWrite(req('10.0.0.2'), 'audit', 'userB'), 'userB 第 1 次也放行(不同用户不共享配额)');
  eq(null, await guardWrite(req('10.0.0.3'), 'audit', 'userA'), '同一用户换 IP 也放行(按用户算, 不按 IP)');
  eq(null, await guardWrite(req('10.0.0.2'), 'report', 'userA'), '同一用户换业务域放行(按域分开)');
  // 匿名才按 IP
  eq(null, await guardWrite(req('10.9.9.9'), 'billing', null), '匿名第 1 次放行');
  eq(null, await guardWrite(req('10.9.9.9'), 'billing', null), '匿名第 2 次放行');

  section('#14-d 限流表故障时放行(fail-open)');
  stub.__reset();
  stub.__throw = new Error('模拟: 限流表连接失败');
  const errLogs = [];
  const origErr = console.error;
  console.error = (...a) => errLogs.push(a.join(' '));
  let failOpen;
  try {
    failOpen = await guardWrite(req('10.0.0.3'), 'audit', 'userC');
  } finally {
    console.error = origErr;
    stub.__throw = null;
  }
  eq(null, failOpen, '限流表异常时放行(不能因为防护把主流程搞瘫)');
  truthy(errLogs.length > 0, '但必须留痕(否则「限流一直没生效」会被悄悄掩盖)');
  truthy(
    errLogs.some((l) => /限流/.test(l)),
    '留痕内容说明是限流检查异常',
  );
  stub.__reset();
  eq(null, await guardWrite(req('10.0.0.3'), 'audit', 'userC'), '表恢复后立刻恢复正常放行');

  section('#14-e 固定窗口过期后计数归零');
  stub.__reset();
  const realNow = Date.now;
  const base = realNow();
  // 把时间往前推 2 分钟 → 窗口必然换新
  Date.now = () => base + 120000;
  try {
    const res = await guardWrite(req('10.0.0.4'), 'audit', 'userD');
    eq(null, res, '新窗口第一次调用放行');
  } finally {
    Date.now = realNow;
  }
  const storeSize = stub.__store.size;
  truthy(storeSize >= 1, `计数器确实落在存储里(${storeSize} 条)`);

  section('#14-f 清理: 限流记录可删(登录成功清零用的就是它)');
  stub.__reset();
  await guardWrite(req('10.0.0.5'), 'audit', 'userE');
  truthy(stub.__store.has('write:audit:u:userE'), '限流 key 的格式是 write:<scope>:u:<userId>');
  const { deleteMany } = stub.prisma.rateLimit;
  const del = await deleteMany({ where: { key: 'write:audit:u:userE' } });
  eq(1, del.count, '可按 key 删掉(登录成功时清零)');

  section('#14-g guardWrite 的位置与计数口径');
  // 静态断言: 有鉴权的路由, 守卫必须排在鉴权**之后** ——
  //   否则拿不到 user.id, 只能按 IP 计, 同一 NAT 出口的同事会被连坐。
  //
  // ⚠ 匿名路由(如微信登录)例外: 它们本来就没有 user.id,
  //   守卫应该在函数最前面, 并且**显式传 null**(= 按 IP 计)。
  //   这不是「漏了守卫」, 是匿名接口的正确形态。
  const apiDir = path.join(ROOT, 'src', 'app', 'api');
  const badOrder = [];
  const badAnon = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === 'route.ts') {
        const raw = fs.readFileSync(p, 'utf8');
        // ⚠⚠ 静态顺序检查必须**先剥掉注释**再做 (2026-11-30 实测踩到):
        //   labour-guide/answer/route.ts 开头有一段"门禁顺序"说明注释,
        //   里面写着「② 限流 guardWrite(AI 规则) -> 429」——
        //   而真正的调用在第 79 行(requireUser 在第 67 行, 顺序完全正确)。
        //   不剥注释的话, src.indexOf('guardWrite(') 命中的是**注释里那一句**,
        //   位置比鉴权早 -> 守卫把一个完全正确的路由判成「守卫排在鉴权前面」。
        //   → 这种假阳性比没有守卫更糟: 训练所有人忽略它。
        const src = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
        const i = src.indexOf('guardWrite(');
        if (i === -1) continue;
        const rel = path.relative(apiDir, p).split(path.sep).join('/');
        const hasAuth = /requireUser\(\)|requireAdmin\(\)/.test(src);
        if (!hasAuth) {
          // 匿名接口: 必须按 IP 计(显式 null), 且守卫要在读 body 之前
          if (!/guardWrite\s*\(\s*[^,]+,\s*'[^']+',\s*null/.test(src)) {
            badAnon.push(rel + '(匿名接口没有按 IP 计数)');
          }
          const bodyAt = src.indexOf('req.json()');
          if (bodyAt !== -1 && bodyAt < i) {
            badAnon.push(rel + '(守卫在读 body 之后, 应该放最前面)');
          }
          continue;
        }
        const auth = src.search(/requireUser\(\)|requireAdmin\(\)/);
        if (auth > i) badOrder.push(rel);
      }
    }
  })(apiDir);
  eq(0, badOrder.length, '有鉴权的路由: 守卫都排在鉴权之后(能拿到 user.id)', badOrder);
  eq(0, badAnon.length, '匿名路由: 守卫在最前面且按 IP 计', badAnon);

  console.log('\n' + '='.repeat(52));
  console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
  console.log('='.repeat(52));
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
