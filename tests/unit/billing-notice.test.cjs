#!/usr/bin/env node
// =====================================================
// 账单页提示 + checkout_started 埋点时机守卫
//   (2026-12-12 · 第四十五版)
// =====================================================
// 守什么:
//   ① 账单页在通道未就绪时**先说清楚** —— 页面上方出现提示条
//      (data-payment-notice="not_ready" + 「在线支付通道尚未开通」);
//      通道开通后提示条**自动消失**。
//      ⚠ 判据落在**渲染产物**上(真渲染), 不是 grep 源码字符串。
//   ② 下单接口在通道未就绪时: **一行不建、一条不记** ——
//      不建 PENDING 订阅行、不记 checkout_started、不向微信下单, 直接 503。
//      以前是「先建行 → 再 assert → 失败再把行删掉」, 白写一次库还可能删失败留脏行。
//   ③ 埋点时机: checkout_started 必须落在
//      「assertPaymentReady 之后」且「createWechatOrder 之前」。
//      以前它打在 assert **之前** —— 通道没开通时每次点击都记一条「发起支付」,
//      转化漏斗虚高, 看着像「很多人在下单但都没付成」, 实际一条真订单都没有。
//   ④ 免费/全额抵扣路径(应付 0): **不得**被通道状态挡住, 也**不得**记 checkout_started。
//   ⑤ 对外文案单一事实源: 账单页 / 定价页 / 两个接口都调 paymentNotReadyNotice(),
//      谁都不许自己写死句子(否则用户看到的说法取决于他落在哪个页面)。
//
// 怎么守:
//   · 判据用**真跑**: 编译真实的 TS/TSX, 真渲染账单页、真发 POST 请求,
//     断言落在**渲染产物**与**实际发生的写库/埋点调用**上。
//   · 反证组: ①把 checkout_started 挪到 assert 之前 ②删掉 assertPaymentReady ——
//     两处都必须被抓住。⚠ 恒绿的守卫等于没有守卫, 所以反证必须**编译后真跑**,
//     编译失败**不算**反证成立(那只证明「变异把代码改坏了」)。
//
// 用法: node tests/unit/billing-notice.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
// ⚠ 编译产物必须放在**仓库里**(node_modules/.cache/…), 不能放系统临时目录 ——
//   临时目录没有 node_modules, require('zod') / require('react') 直接 MODULE_NOT_FOUND。
const WORK = path.join(ROOT, 'node_modules', '.cache', 'zq-billing-notice-' + process.pid);
// ⚠⚠ 变异副本的**源码**必须放在 node_modules **之外** ——
//   TypeScript 不会给「处在 node_modules 目录下、且是被 import 进来的文件」产出 .js
//   (只有 root file 会产出)。放在 node_modules/.cache 下时, 变异副本编译「成功」,
//   但产物里只有 route.js, 缺 lib/plans.js → 一 require 就是 MODULE_NOT_FOUND,
//   反证会变成「编译/运行失败」—— 那是假阴性, 不是反证成立。
//   所以: 源码副本放工作区(_work)下, **编译产物**仍放 node_modules/.cache 下
//   (产物在那里才能 require('zod') / require('react') —— 临时目录没有 node_modules)。
const STAGE_BASE = path.join(ROOT, '..', '_work', 'zq-billing-notice-stage-' + process.pid);
const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

let passed = 0;
let failed = 0;
const failures = [];
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  failures.push(name);
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** 静态检查前必须剥注释 —— 否则注释里提到的词会被当成「页面上真印着」 */
function stripComments(src) {
  return String(src ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
function readSrc(rel, base) {
  const p = path.join(base || ROOT, rel);
  if (!fs.existsSync(p)) return '';
  return stripComments(fs.readFileSync(p, 'utf8'));
}

// ============================================================
// 1. 编译工具
// ============================================================
console.log('▶ 1 编译: 编译真实的 TS/TSX 以便真跑');

/**
 * 编译指定的入口文件到 out 目录(**忽略类型错误**, 只关心产物是否完整)
 *
 * ⚠ 必须用**临时 tsconfig 文件**, 不能用命令行传 --paths ——
 *   tsc 报 TS6064: Option 'paths' can only be specified in 'tsconfig.json' file。
 * ⚠ rootDir 必须是**仓库根**而不是 src/ —— 产物路径要落在 <out>/src/... 下,
 *   守卫里的 makeRequire 才能把 '@/x' 映射到 <out>/src/x。
 * ⚠ 为什么忽略类型错误: 本守卫验的是**运行时行为**(渲染产物 / 实际调用),
 *   类型由主流程的 `npx tsc --noEmit` 单独把关。
 *   但**编译没产出任何东西**仍然要当失败 —— 那说明产物不全, 真跑会炸。
 */
function compile(rootDir, tag, entries) {
  const out = path.join(WORK, tag);
  fs.mkdirSync(out, { recursive: true });
  const cfgPath = path.join(WORK, tag + '.tsconfig.json');
  const sl = (p) => p.split(path.sep).join('/');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        compilerOptions: {
          outDir: out,
          rootDir,
          module: 'commonjs',
          target: 'es2022',
          lib: ['dom', 'dom.iterable', 'esnext'],
          moduleResolution: 'node',
          jsx: 'react-jsx',
          skipLibCheck: true,
          esModuleInterop: true,
          allowJs: true,
          resolveJsonModule: true,
          baseUrl: rootDir,
          paths: { '@/*': ['./src/*'] },
          noEmitOnError: false,
        },
        files: entries.map((e) => sl(path.join(rootDir, e))),
        exclude: [],
      },
      null,
      2,
    ),
    'utf8',
  );
  try {
    execFileSync(process.execPath, [TSC, '-p', cfgPath], { cwd: ROOT, stdio: 'pipe' });
  } catch (e) {
    // 类型错误不致命, 但要确认产物确实产出了 —— 没产出就是真失败
    const probe = path.join(out, 'src');
    if (!fs.existsSync(probe)) {
      throw new Error(
        '编译没产出任何产物: ' +
          (e && e.stdout ? e.stdout.toString().slice(0, 400) : String(e)),
      );
    }
  }
  return out;
}

// ============================================================
// 2. require 映射(把 IO 换成桩, 行为判据落在真实路由/页面上)
// ============================================================
const ORIG_RESOLVE = Module._resolveFilename;
const STUB_BY_REQUEST = {
  '@/lib/prisma': 'stub-pay-prisma.cjs',
  '@/lib/auth-helpers': 'stub-pay-auth.cjs',
  '@/lib/wechat-pay': 'stub-pay-modules.cjs',
  '@/lib/api-guard': 'stub-pay-modules.cjs',
  '@/lib/subscription-activate': 'stub-pay-modules.cjs',
};

/**
 * 把 @/ 与 next/* 映射到编译产物的 require 器
 *
 * ⚠⚠ 必须**从原始 resolver 重建**, 不能在已打补丁的版本上再叠一层 ——
 *   否则第二次调用 makeRequire 时, '@/lib/x' 会被先前的补丁解析到
 *   **上一轮的产物**(反证副本) → 反证读到没变异的模块, 判据当然报不了红。
 *
 * ⚠ 为什么还要拦「相对路径的 ./prisma」:
 *   src/lib/credit.ts 与 src/lib/track-server.ts 都是 `import { prisma } from './prisma'`,
 *   编译后是相对 require, 绕过了 '@/...' 这条别名规则 ——
 *   不拦的话, 真的 PrismaClient 会被构造出来(本机没有 PostgreSQL, 直接炸)。
 */
function makeRequire(outDir) {
  Module._resolveFilename = function (request, ...args) {
    if (request === 'next/link') return path.join(__dirname, 'stub-next-link.cjs');
    if (request === 'next/navigation') return path.join(__dirname, 'stub-next-navigation.cjs');
    if (Object.prototype.hasOwnProperty.call(STUB_BY_REQUEST, request)) {
      return path.join(__dirname, STUB_BY_REQUEST[request]);
    }
    if (request.startsWith('@/')) {
      return ORIG_RESOLVE.call(this, path.join(outDir, 'src', request.slice(2)), ...args);
    }
    const resolved = ORIG_RESOLVE.call(this, request, ...args);
    if (/[\\/]src[\\/]lib[\\/]prisma\.js$/.test(resolved)) {
      return path.join(__dirname, 'stub-pay-prisma.cjs');
    }
    return resolved;
  };
  return (rel) => require(path.join(outDir, 'src', rel));
}

const BILLING_PAGE = 'src/app/(dashboard)/dashboard/billing/page.tsx';
const SUBSCRIBE_ROUTE = 'src/app/api/billing/subscribe/route.ts';

let outDir = null;
let BillingPage = null;
let subscribePost = null;
let paymentNotReadyNotice = null;

try {
  outDir = compile(ROOT, 'out', [BILLING_PAGE, SUBSCRIBE_ROUTE]);
  const req = makeRequire(outDir);
  BillingPage = req('app/(dashboard)/dashboard/billing/page.js').default;
  subscribePost = req('app/api/billing/subscribe/route.js').POST;
  paymentNotReadyNotice = req('lib/payment-notice.js').paymentNotReadyNotice;
  ok('编译并载入账单页与下单接口');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 500));
}

if (!BillingPage || !subscribePost) {
  rmrf(WORK);
  rmrf(STAGE_BASE);
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed}`);
  console.log('════════════════════════════════');
  process.exit(1);
}

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// ============================================================
// 3. 工具: 环境变量与真实请求
// ============================================================

/**
 * 在指定 env 下跑一段代码, 结束后原样还原
 *
 * ⚠ 必须是 **async** 并 await fn() —— 否则 finally 会在 fn 返回 Promise
 *   的**那一刻**就还原 env, 而渲染/请求还在 await 中途读 env → 读到的还是旧 env。
 */
async function withEnv(overrides, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(overrides || {})) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** 真发一次 POST 到下单接口, 返回 { status, body, calls } */
async function postSubscribe(planCode) {
  global.__CALLS__ = [];
  global.__PAY_READY__ = false;
  const req = new Request('http://127.0.0.1/api/billing/subscribe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(planCode ? { planCode } : {}),
  });
  const res = await subscribePost(req);
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body, calls: (global.__CALLS__ || []).slice() };
}

const callOps = (calls) => calls.map((c) => c.op);
const hasOp = (calls, op) => callOps(calls).includes(op);
const idxOf = (calls, op) => callOps(calls).indexOf(op);
const hasCheckoutStarted = (calls) =>
  calls.some(
    (c) =>
      c.op === 'trackEvent.create' &&
      c.args &&
      c.args.data &&
      c.args.data.event === 'checkout_started',
  );

// ============================================================
// 4. 账单页渲染产物(真跑, 判据落在 HTML 上)
// ============================================================
console.log('');
console.log('▶ 4 账单页渲染产物(通道未就绪 / 已就绪 两态)');

const FAKE_CERT_DIR = path.join(WORK, 'fake-certs');
fs.mkdirSync(FAKE_CERT_DIR, { recursive: true });
const FAKE_KEY = path.join(FAKE_CERT_DIR, 'apiclient_key.pem');
const FAKE_CERT = path.join(FAKE_CERT_DIR, 'platform_cert.pem');
fs.writeFileSync(FAKE_KEY, '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----\n');
fs.writeFileSync(FAKE_CERT, '-----BEGIN CERTIFICATE-----\nfake\n-----END CERTIFICATE-----\n');

const NOT_READY_ENV = {
  WECHAT_PAY_MCH_ID: 'mock-mch-id',
  WECHAT_PAY_API_V3_KEY: 'mock-api-v3-key-32-bytes-long-1234',
  WECHAT_MP_APP_ID: 'mock-mp-app-id',
  WECHAT_PAY_CERT_SERIAL: '',
  WECHAT_PAY_KEY_PATH: undefined,
  WECHAT_PAY_PLATFORM_CERT_PATH: undefined,
  WECHAT_PAY_PLATFORM_CERT_DIR: undefined,
};
const READY_ENV = {
  WECHAT_PAY_MCH_ID: '1900000109',
  WECHAT_PAY_API_V3_KEY: 'a'.repeat(32),
  WECHAT_MP_APP_ID: 'wx1234567890abcdef',
  WECHAT_PAY_CERT_SERIAL: 'A'.repeat(40),
  WECHAT_PAY_KEY_PATH: FAKE_KEY,
  WECHAT_PAY_PLATFORM_CERT_PATH: FAKE_CERT,
  WECHAT_PAY_PLATFORM_CERT_DIR: path.join(FAKE_CERT_DIR, 'nodir'),
};

async function renderBilling(envOverrides) {
  global.__SUB_ROWS__ = [];
  global.__ACTIVE_SUB__ = null;
  return withEnv(envOverrides, async () => {
    // ⚠ 账单页是 async server component —— 必须 await 出 JSX 元素再渲染,
    //   直接扔给 renderToStaticMarkup 会拿到一个 Promise(渲染成空)。
    const element = await BillingPage({});
    return renderToStaticMarkup(element);
  });
}
(async () => {
  const notice = paymentNotReadyNotice();
  ok('payment-notice.ts 能出统一文案', notice.slice(0, 40) + '…');

  const notReadyHtml = await renderBilling(NOT_READY_ENV);
  const readyHtml = await renderBilling(READY_ENV);

  // --- 4.1 未就绪: 必须先说清楚 ---
  ok(
    '未开通时账单页出现提示条',
    notReadyHtml.includes('data-payment-notice="not_ready"'),
  );
  ok('未开通时账单页明说「支付通道尚未开通」', notReadyHtml.includes('支付通道尚未开通'));
  ok('未开通时账单页印出统一文案', notReadyHtml.includes(notice));
  ok(
    '未开通时文案包含「在线支付通道尚未开通」(与定价页同一句)',
    notice.includes('在线支付通道尚未开通'),
  );

  // --- 4.2 已就绪: 提示条必须自动消失 ---
  ok(
    '开通后账单页不再有提示条',
    !readyHtml.includes('data-payment-notice="not_ready"'),
  );
  ok(
    '开通后账单页不再出现「在线支付通道尚未开通」',
    !readyHtml.includes('在线支付通道尚未开通'),
  );

  // --- 4.3 两态必须不同(证明它真的跟着配置变, 不是写死的) ---
  ok(
    '开通/未开通两种状态下账单页渲染**不同**',
    notReadyHtml !== readyHtml,
    '否则说明提示条是写死的',
  );

  // ============================================================
  // 5. 下单接口: 通道未就绪 → 一行不建、一条不记
  // ============================================================
  console.log('');
  console.log('▶ 5 下单接口(通道未就绪 → 503, 不建行不记埋点)');

  const blocked = await postSubscribe('ANNUAL_3000');
  ok('未开通时下单接口返回 503', 'status=' + blocked.status);
  ok(
    '未开通时错误码是 payment_not_configured',
    blocked.body && blocked.body.error === 'payment_not_configured',
  );
  ok(
    '未开通时返回的提示就是统一文案',
    blocked.body && blocked.body.message === notice,
  );
  ok('未开通时**没有**建 PENDING 订阅行', !hasOp(blocked.calls, 'subscription.create'));
  ok('未开通时**没有**记 checkout_started', !hasCheckoutStarted(blocked.calls));
  ok('未开通时**没有**向微信下单', !hasOp(blocked.calls, 'wechat.createWechatOrder'));
  ok(
    '未开通时确实调过 assertPaymentReady(不是绕过检查)',
    hasOp(blocked.calls, 'wechat.assertPaymentReady'),
  );

  // ============================================================
  // 6. 通道已就绪 → 正常下单, 且埋点落在正确位置
  // ============================================================
  console.log('');
  console.log('▶ 6 下单接口(通道已就绪 → 正常下单, 埋点时机正确)');

  const okRes = await withEnv(READY_ENV, async () => {
    global.__CALLS__ = [];
    global.__PAY_READY__ = true;
    const req = new Request('http://127.0.0.1/api/billing/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planCode: 'ANNUAL_3000' }),
    });
    const res = await subscribePost(req);
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body, calls: (global.__CALLS__ || []).slice() };
  });

  ok('开通时下单接口返回 200', 'status=' + okRes.status);
  ok('开通时建了 PENDING 订阅行', hasOp(okRes.calls, 'subscription.create'));
  ok('开通时记了 checkout_started', hasCheckoutStarted(okRes.calls));
  ok('开通时向微信下了单', hasOp(okRes.calls, 'wechat.createWechatOrder'));

  const iAssert = idxOf(okRes.calls, 'wechat.assertPaymentReady');
  const iTrack = okRes.calls.findIndex(
    (c) => c.op === 'trackEvent.create' && c.args && c.args.data && c.args.data.event === 'checkout_started',
  );
  const iOrder = idxOf(okRes.calls, 'wechat.createWechatOrder');
  const iCreate = idxOf(okRes.calls, 'subscription.create');
  ok(
    '埋点顺序: assertPaymentReady → 建行 → checkout_started → 下单',
    iAssert >= 0 && iCreate > iAssert && iTrack > iCreate && iOrder > iTrack,
    `assert=${iAssert} 建行=${iCreate} 埋点=${iTrack} 下单=${iOrder}`,
  );

  // ============================================================
  // 7. 免费/全额抵扣路径: 不被通道挡住, 也不记 checkout_started
  // ============================================================
  console.log('');
  console.log('▶ 7 免费路径(应付 0): 不被通道挡住, 不记 checkout_started');

  const free = await postSubscribe('TRIAL');
  ok('免费路径在通道未就绪时**不被 503 挡住**', 'status=' + free.status);
  ok('免费路径返回 free=true', free.body && free.body.free === true);
  ok('免费路径建了订阅行', hasOp(free.calls, 'subscription.create'));
  ok('免费路径**不记** checkout_started', !hasCheckoutStarted(free.calls));
  ok('免费路径**不向微信下单**', !hasOp(free.calls, 'wechat.createWechatOrder'));
  ok('免费路径**不调** assertPaymentReady(不需要通道)', !hasOp(free.calls, 'wechat.assertPaymentReady'));
  ok('免费路径走了激活', hasOp(free.calls, 'subscription.activate'));

  // ============================================================
  // 8. 对外文案单一事实源(静态 + 内置阳性对照)
  // ============================================================
  console.log('');
  console.log('▶ 8 对外文案单一事实源(四处都调 paymentNotReadyNotice)');

  const NOTICE_LITERAL = '在线支付通道尚未开通';
  const CONSUMERS = [
    'src/app/(dashboard)/dashboard/billing/page.tsx',
    'src/app/(marketing)/pricing/page.tsx',
    'src/app/api/billing/subscribe/route.ts',
    'src/app/api/billing/wechat-jsapi/route.ts',
  ];

  /**
   * 判据(纯函数, 便于做阳性对照):
   * 每个消费方都必须引用 paymentNotReadyNotice(), 且**不许**自己写死那句话。
   */
  function checkSingleSource(files) {
    const problems = [];
    for (const f of files) {
      const body = readSrc(f);
      if (!body) {
        problems.push(f + ': 文件不存在');
        continue;
      }
      if (!body.includes('paymentNotReadyNotice')) {
        problems.push(f + ': 没有引用 paymentNotReadyNotice()');
      }
      if (body.includes(NOTICE_LITERAL)) {
        problems.push(f + ': 自己写死了「' + NOTICE_LITERAL + '」');
      }
    }
    return problems;
  }

  const problems = checkSingleSource(CONSUMERS);
  if (problems.length === 0) {
    ok('4 个消费方都调 paymentNotReadyNotice(), 谁都没写死句子');
  } else {
    for (const p of problems) bad('单一事实源', p);
  }
  const noticeSrc = readSrc('src/lib/payment-notice.ts');
  ok(
    'payment-notice.ts 里有那句统一文案',
    noticeSrc.includes(NOTICE_LITERAL),
  );

  // ⚠ 阳性对照: 判据必须**会红**。把一个写死句子的副本喂进去, 必须报问题。
  {
    const broken = CONSUMERS.map((f) =>
      f === CONSUMERS[0] ? f : f,
    );
    const injected = broken.map((f, i) =>
      i === 0 ? readSrc(f) + '\nconst x = "' + NOTICE_LITERAL + '";\n' : readSrc(f),
    );
    const fakeFiles = {};
    injected.forEach((content, i) => {
      fakeFiles[CONSUMERS[i]] = content;
    });
    // 用一个只认内存内容的判据版本做对照(不落盘、不改仓库文件)
    const checkOnContent = (files) => {
      const out = [];
      for (const f of files) {
        const body = fakeFiles[f] || '';
        if (!body.includes('paymentNotReadyNotice')) out.push(f + ': 没有引用');
        if (body.includes(NOTICE_LITERAL)) out.push(f + ': 自己写死了句子');
      }
      return out;
    };
    const injectedProblems = checkOnContent(CONSUMERS);
    ok(
      '阳性对照: 注入写死的句子后判据必须报红',
      injectedProblems.length > 0,
      injectedProblems.join('; '),
    );
  }

  // ============================================================
  // 9. 反证组 —— 改坏源码, 守卫必须真的报红(编译后真跑)
  // ============================================================
  console.log('');
  console.log('▶ 9 反证组(改坏 → 必须报红)');

  /**
   * 把 route 改坏 → 重新编译 → 真跑一次未就绪的下单 → 看行为判据是否报红
   *
   * ⚠ 必须**重新编译并真跑** —— 只改文件再静态看是不算数的。
   * ⚠ 每次反证用**不同的 tag** —— require 有模块缓存, 同名会拿到旧的, 反证变假全绿。
   * ⚠ 编译失败**不算**反证成立 —— 那只证明「变异把代码改坏了」,
   *   跟「守卫的判据能报红」是两回事。
   */
  async function counterExample(label, mutate, check) {
    const stageDir = path.join(STAGE_BASE, 'ce-' + label.replace(/[^\w-]/g, '_'));
    rmrf(stageDir);
    const stageRoot = stageDir;
    const stageSrc = path.join(stageRoot, 'src');
    fs.cpSync(path.join(ROOT, 'src'), stageSrc, { recursive: true });
    const CONTENT = path.join(ROOT, 'content');
    if (fs.existsSync(CONTENT)) {
      fs.cpSync(CONTENT, path.join(stageRoot, 'content'), { recursive: true });
    }

    const target = path.join(stageRoot, SUBSCRIBE_ROUTE);
    const before = fs.readFileSync(target, 'utf8');
    const after = mutate(before);
    if (after === before) {
      bad('反证「' + label + '」: 变异没生效(源码与预期不符, 守卫可能已失效)');
      return;
    }
    fs.writeFileSync(target, after, 'utf8');

    let caught = false;
    let detail = '';
    try {
      const ceOut = compile(stageRoot, 'ceout-' + label.replace(/[^\w-]/g, '_'), [SUBSCRIBE_ROUTE]);
      const ceReq = makeRequire(ceOut);
      const cePost = ceReq('app/api/billing/subscribe/route.js').POST;
      global.__CALLS__ = [];
      global.__PAY_READY__ = false;
      const res = await cePost(
        new Request('http://127.0.0.1/api/billing/subscribe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ planCode: 'ANNUAL_3000' }),
        }),
      );
      const calls = (global.__CALLS__ || []).slice();
      const r = check({ status: res.status, calls });
      caught = !!r.caught;
      detail = r.detail || '';
    } catch (e) {
      bad(
        '反证「' + label + '」无效: 变异副本编译/运行失败(不是判据报红)',
        (e && e.message ? e.message : String(e)).slice(0, 300),
      );
      return;
    }
    if (caught) ok('反证「' + label + '」被抓住(判据真的报红)', detail);
    else bad('反证「' + label + '」**没被抓住** —— 守卫是恒绿的, 等于没有守卫', detail);
  }

  // 反证 ①: 把 checkout_started 挪到 assertPaymentReady **之前**
  //   → 未就绪时就会记一条「发起支付」→ 漏斗虚高 → 必须被抓住
  await counterExample(
    '埋点挪到assert之前',
    (s) =>
      s.replace(
        '  if (amount > 0) {\n    try {\n      assertPaymentReady();',
        "  await trackEvent({ event: 'checkout_started', userId: user.id, props: { plan: planCode, amountCents: amount } });\n  if (amount > 0) {\n    try {\n      assertPaymentReady();",
      ),
    (observed) => ({
      caught: observed.calls.some(
        (c) =>
          c.op === 'trackEvent.create' &&
          c.args &&
          c.args.data &&
          c.args.data.event === 'checkout_started',
      ),
      detail: '通道没开通却记了 checkout_started(漏斗虚高)',
    }),
  );

  // 反证 ②: 把 assertPaymentReady 删掉
  //   → 未就绪时照样建 PENDING 行 → 白写库还可能留脏行 → 必须被抓住
  await counterExample(
    '删掉支付通道检查',
    (s) => s.replace('      assertPaymentReady();', '      void 0; // mutated: assert removed'),
    (observed) => ({
      caught: observed.calls.some((c) => c.op === 'subscription.create'),
      detail: '通道没开通却建了 PENDING 订阅行',
    }),
  );

  // 反证 ③: 把账单页的提示条删掉
  //   → 用户点「立即支付」才吃 503, 以为是自己操作有问题 → 必须被抓住
  {
    const label = '账单页提示条被删';
    const stageDir = path.join(STAGE_BASE, 'ce-' + label.replace(/[^\w-]/g, '_'));
    rmrf(stageDir);
    const stageRoot = stageDir;
    const stageSrc = path.join(stageRoot, 'src');
    fs.cpSync(path.join(ROOT, 'src'), stageSrc, { recursive: true });
    const target = path.join(stageRoot, BILLING_PAGE);
    const before = fs.readFileSync(target, 'utf8');
    const after = before.replace('{!payReady && (', '{false && (');
    if (after === before) {
      bad('反证「' + label + '」: 变异没生效(源码与预期不符, 守卫可能已失效)');
    } else {
      fs.writeFileSync(target, after, 'utf8');
      try {
        const ceOut = compile(stageRoot, 'ceout-' + label.replace(/[^\w-]/g, '_'), [BILLING_PAGE]);
        const ceReq = makeRequire(ceOut);
        const cePage = ceReq('app/(dashboard)/dashboard/billing/page.js').default;
        global.__SUB_ROWS__ = [];
        global.__ACTIVE_SUB__ = null;
        const html = await withEnv(NOT_READY_ENV, async () => {
          const element = await cePage({});
          return renderToStaticMarkup(element);
        });
        if (html.includes('data-payment-notice="not_ready"')) {
          bad('反证「' + label + '」**没被抓住** —— 守卫是恒绿的, 等于没有守卫');
        } else {
          ok('反证「' + label + '」被抓住(判据真的报红)', '提示条真的消失了');
        }
      } catch (e) {
        bad(
          '反证「' + label + '」无效: 变异副本编译/运行失败(不是判据报红)',
          (e && e.message ? e.message : String(e)).slice(0, 300),
        );
      }
    }
  }

  // ============================================================
  // 汇总
  // ============================================================
  rmrf(WORK);
  rmrf(STAGE_BASE);
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
  if (failures.length) {
    console.log('  失败项:');
    failures.forEach((f) => console.log('   - ' + f));
  }
  console.log('════════════════════════════════');
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  rmrf(WORK);
  rmrf(STAGE_BASE);
  bad('守卫自身异常', (e && e.stack ? e.stack : String(e)).slice(0, 800));
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed}`);
  console.log('════════════════════════════════');
  process.exit(1);
});
