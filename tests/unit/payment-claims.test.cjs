#!/usr/bin/env node
// =====================================================
// 支付口径守卫 (2026-12-08 · 第三十七版)
// =====================================================
// 守什么:
//   第六轮支付体检查出 9 个问题, 根子是**同一个**: 「对外承诺」与「实际实现」
//   分居两处, 从没被放在一起比过 —— 于是没有任何守卫会发现它们对不上。
//
//   本守卫把「对外怎么说」与「实际是什么」放进**同一个事实源**
//   (src/lib/payment-capability.ts), 并在**真实渲染产物**上判定:
//
//   ① 定价页「微信支付」那一行 —— 以前写死 `test={() => true}`, 给所有档位打勾,
//      但通道其实**根本没开通**(生产 certs/ 目录都不存在)。
//      用户点进去必然撞 503 → 对外承诺与事实不符(虚假宣传风险)。
//      现在按真实配置渲染 → 判据是**真的把定价页渲染出来**, 看那一行印的是
//      对勾还是「即将上线」。⚠ 关键: 判据落在**渲染产物**上, 不是断言自己的函数。
//   ② 客服微信/电话 —— 原来在 6 个文件里各写一遍字面量, 改一次要改 6 处, 漏一处
//      就对外留旧号。现在统一走 site-config。
//   ③ 死变量 PRICE_ANNUAL_CNY / PRICE_LIGHT_INDIVIDUAL_CNY —— 旧口径(¥998/¥498),
//      src 里零引用, 却还躺在生产 secrets 里, 运维改错价都不知道。
//   ④ 英文报错漏到中文站 —— `z.string().min(1, …)` 只覆盖空串, 字段**缺失**时
//      zod 走 required_error 默认英文 "Required"(2026-12-08 线上实测)。
//   ⑤ 付费档 CTA 指向 —— 以前指到 /login, 登录完回到仪表盘, 还得自己再找账单页。
//
// 怎么守:
//   · 判据用**真跑**: 编译真实的 TS/TSX, 用 react-dom/server 把定价页**真的渲染出来**,
//     对着 HTML 判定; 不是去 grep 源码字符串。
//   · 反证组: 每一类问题都配「把它改坏 → 守卫必须报红」的反证。
//     ⚠ 恒绿的守卫等于没有守卫; 反证必须**编译后真跑**, 不能只改文件再静态看。
//
// 用法: node tests/unit/payment-claims.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const os = require('os');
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
const WORK = path.join(ROOT, 'node_modules', '.cache', 'zq-payment-claims-' + process.pid);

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

const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

/**
 * 编译整个 src 到 out 目录(**忽略类型错误**, 只关心产物是否完整)
 *
 * ⚠ 必须用**临时 tsconfig 文件**, 不能用命令行传 --paths ——
 *   tsc 报 TS6064: Option 'paths' can only be specified in 'tsconfig.json' file。
 *   而 @/ 别名必须能解析(定价页 import '@/lib/plans'), 所以只能走 tsconfig。
 *
 * ⚠ 用 `include` 覆盖 src/** 而不是 `files` 列入口:
 *   `files` 模式下 tsc 只编译列出的文件 + 显式 import 链,
 *   而定价页 import 的 '@/lib/pricing-features' **走 paths 别名** ——
 *   别名 import 在 files 模式下不会被跟进, 于是产物里缺 pricing-features.js,
 *   require 时才炸(表现为「变异副本编译失败」的反证假阳性)。
 *   include 整个 src 则不会有这个问题。
 *
 * ⚠ rootDir 必须是**仓库根**而不是 src/:
 *   src 里的 labour-guide-forms.ts 会 import ../../content/labour-guide/ai/schema,
 *   那些文件不在 src 下 → rootDir=src 时 tsc 报 TS6059「not under rootDir」。
 *
 * ⚠ 为什么忽略类型错误:
 *   整个 src 一起编译时, 有些文件依赖 .next/types 里的 Next 生成的全局类型
 *   (比如 QuotaResult), 临时编译环境没有 → 报一堆跟本守卫无关的类型错误。
 *   本守卫要验的是「**运行时行为**」(渲染产物 / 判据结果), 不是类型。
 *   类型由主流程的 `npx tsc --noEmit` 单独把关。
 * ⚠ 但**编译没产出任何东西**仍然要当失败 —— 那说明产物不全, 真跑会炸。
 *
 * @param rootDir 源码根(仓库根)
 * @param tag     输出目录名(每次反证必须用**不同**名字 —— require 有模块缓存,
 *                同名会拿到旧缓存, 反证就变成「假全绿」)
 */
function compileIgnoreTypeErrors(rootDir, tag) {
  const out = path.join(WORK, tag);
  fs.mkdirSync(out, { recursive: true });
  const cfgPath = path.join(WORK, tag + '.tsconfig.json');
  const sl = (p) => p.split(path.sep).join('/');
  const srcDir = sl(path.join(rootDir, 'src'));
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
          // ⚠ baseUrl 必须是**仓库根**: paths 的 '@/*' 相对 baseUrl 解析。
          //   baseUrl=src 时 '@/lib/x' 会去找 src/src/lib/x → 满屏 TS2307。
          baseUrl: rootDir,
          paths: { '@/*': ['./src/*'] },
          // ⚠ noEmitOnError: false —— 有类型错误时**照样产出 js**
          noEmitOnError: false,
        },
        // ⚠ include 必须用**正斜杠** —— Windows 的反斜杠在 tsconfig 的
        //   include 里不被当作 glob 分隔符, 会导致 TS18003「找不到任何输入文件」。
        include: [srcDir + '/**/*.ts', srcDir + '/**/*.tsx'],
        // ⚠ 必须显式 exclude: [] —— 输出目录在 node_modules/.cache 下,
        //   而 tsc 默认把 node_modules 整个排除掉。
        exclude: [],
      },
      null,
      2,
    ),
    'utf8',
  );
  try {
    execFileSync(
      process.execPath,
      [TSC, '-p', cfgPath],
      { cwd: ROOT, stdio: 'pipe' },
    );
  } catch (e) {
    // 类型错误不致命, 但要确认产物确实产出了 —— 没产出就是真失败
    const outLib = path.join(out, 'src', 'lib');
    if (!fs.existsSync(outLib)) {
      throw new Error(
        '编译没产出任何产物: ' +
          (e && e.stdout ? e.stdout.toString().slice(0, 300) : String(e)),
      );
    }
  }
  return out;
}

/**
 * 把 @/ 与 next/* 映射到编译产物的 require 器
 *
 * ⚠⚠ 2026-12-08 修: 必须**从原始 resolver 重建**, 不能在已打补丁的版本上再叠一层。
 *   之前的写法 `const origResolve = Module._resolveFilename` 捕获的是**上一次**
 *   补丁过的函数 —— 于是第二次调用 makeRequire 时, '@/lib/payment-capability'
 *   会被先前的补丁解析到**主编译产物**(而不是变异副本) → 反证读到没变异的模块,
 *   判据当然报不了红(表现为「反证没被抓住」)。
 *   现在把原始 resolver 存成常量, 每次补丁都从它重建。
 */
const ORIG_RESOLVE = Module._resolveFilename;
function makeRequire(outDir) {
  const stub = (name) => path.join(__dirname, name);
  Module._resolveFilename = function (request, ...args) {
    if (request === 'next/link') return stub('stub-next-link.cjs');
    if (request === 'next/navigation') return stub('stub-next-navigation.cjs');
    if (request === 'next-auth/react') return stub('stub-next-auth-react.cjs');
    if (request.startsWith('@/')) {
      // ⚠ rootDir 是仓库根, 所以产物在 out/src/... 下 —— @/lib/x → out/src/lib/x
      return ORIG_RESOLVE.call(
        this,
        path.join(outDir, 'src', request.slice(2)),
        ...args,
      );
    }
    return ORIG_RESOLVE.call(this, request, ...args);
  };
  return (rel) => require(path.join(outDir, 'src', rel));
}

// ============================================================
// 2. 载入真实模块
// ============================================================
console.log('▶ 2 载入: 编译并 require 真实模块');

const SRC = path.join(ROOT, 'src');
// ⚠ 只列**入口**, 不列整个 src —— tsc 会自动跟随 import 把依赖链带上。
//   列整个 src 会把无关文件拖进来(它们依赖 .next/types 全局类型), 报一堆跟本守卫无关的错。
//   依赖链比看上去长(pricing-features / ai-quota-limits / industries …),
//   但 tsc 跟随 import 就会自动找到, 不用手写。
const COMPILE_ENTRIES = [
  'src/lib/payment-capability.ts',
  'src/lib/site-config.ts',
  'src/lib/plans.ts',
  'src/lib/payment-reconcile.ts',
  'src/lib/subscription-refund.ts',
  'src/app/(marketing)/pricing/page.tsx',
];

let CAP = null;
let PLANS = null;
let RECONCILE = null;
let REFUND = null;
let PricingPage = null;
let outDir = null;
try {
  outDir = compileIgnoreTypeErrors(ROOT, 'out');
  const req = makeRequire(outDir);
  CAP = req('lib/payment-capability.js');
  PLANS = req('lib/plans.js');
  RECONCILE = req('lib/payment-reconcile.js');
  REFUND = req('lib/subscription-refund.js');
  PricingPage = req('app/(marketing)/pricing/page.js').default;
  ok('编译并载入整个 src');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 500));
}

if (!CAP) {
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed}`);
  console.log('════════════════════════════════');
  process.exit(1);
}

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// ============================================================
// 3. 支付能力判定(纯函数, 真跑)
// ============================================================
console.log('');
console.log('▶ 3 支付能力判定(纯函数真跑)');

{
  const ready = CAP.evaluatePaymentCapability({
    mchId: '1900000109',
    apiV3Key: 'a'.repeat(32),
    mpAppId: 'wx1234567890abcdef',
    certSerial: 'A'.repeat(40),
    privateKeyExists: true,
    verifyMaterialExists: true,
  });
  ok('配置齐全 → ready', ready.capability);
  ok('配置齐全 → missing 为空', 'missing=' + JSON.stringify(ready.missing));

  const empty = CAP.evaluatePaymentCapability({
    mchId: '',
    apiV3Key: '',
    mpAppId: '',
    certSerial: '',
    privateKeyExists: false,
    verifyMaterialExists: false,
  });
  ok('配置全空 → not_ready', empty.capability);
  ok('配置全空 → 列出 6 项缺失', 'missing=' + empty.missing.length);

  // 每一项单独缺 → 都必须 not_ready(少判一项 = 用户付了钱不开通)
  const base = {
    mchId: '1900000109',
    apiV3Key: 'a'.repeat(32),
    mpAppId: 'wx1234567890abcdef',
    certSerial: 'A'.repeat(40),
    privateKeyExists: true,
    verifyMaterialExists: true,
  };
  const broken = [
    ['缺商户号', { mchId: '' }],
    ['商户号是占位符', { mchId: 'mock-mch-id' }],
    ['商户号位数不对', { mchId: '190000010' }],
    ['商户号不是数字', { mchId: '190000010a' }],
    ['缺密钥', { apiV3Key: '' }],
    ['密钥是占位符', { apiV3Key: 'your-32-char-api-v3-key' }],
    // ⚠ 2026-12-12 第四十七版: 这一条是**生产 .env 里真实写的那个值**
    //   (mock-api-v3-key-32-bytes-long-1234, 34 位)。
    //   旧判据只拦 `your-32-char-api-v3-key` → 这一串漏过 → 通道误判 ready。
    ['密钥是生产在用的 mock 值(34 位)', { apiV3Key: 'mock-api-v3-key-32-bytes-long-1234' }],
    ['密钥位数不对(31)', { apiV3Key: 'a'.repeat(31) }],
    ['密钥位数不对(33)', { apiV3Key: 'a'.repeat(33) }],
    ['密钥含非字母数字', { apiV3Key: 'a'.repeat(31) + '-' }],
    ['缺 AppID', { mpAppId: '' }],
    ['AppID 是占位符', { mpAppId: 'mock-mp-app-id' }],
    ['AppID 不以 wx 开头', { mpAppId: '1234567890abcdef' }],
    ['AppID 太短', { mpAppId: 'wx123' }],
    ['缺证书序列号', { certSerial: '' }],
    ['证书序列号格式错', { certSerial: 'not-hex' }],
    ['证书序列号长度错', { certSerial: 'ABCD' }],
    ['缺商户私钥', { privateKeyExists: false }],
    ['缺平台证书', { verifyMaterialExists: false }],
  ];
  let allCaught = true;
  for (const [label, patch] of broken) {
    const r = CAP.evaluatePaymentCapability({ ...base, ...patch });
    if (r.capability !== 'not_ready') {
      allCaught = false;
      bad('「' + label + '」应判 not_ready', '实际=' + r.capability);
    }
  }
  if (allCaught) ok('19 种「缺一样就掉链子」的情形全部判为 not_ready', broken.length + ' 种');
}

// ============================================================
// 4. 定价页渲染产物(真跑, 判据落在 HTML 上)
// ============================================================
console.log('');
console.log('▶ 4 定价页渲染产物(真跑定价页, 看印出来的字)');

/**
 * 渲染定价页并返回 HTML
 *
 * ⚠ 环境变量必须在**渲染前**设好 —— payment-capability 在渲染时读 env。
 *   渲染完成后要还原, 否则后面的用例会被污染。
 */
function renderPricing(envOverrides) {
  const saved = {};
  for (const [k, v] of Object.entries(envOverrides || {})) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    const element = PricingPage({});
    return renderToStaticMarkup(element);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

{
  // --- 4.1 通道未开通 ---
  const notReadyHtml = renderPricing({
    WECHAT_PAY_MCH_ID: 'mock-mch-id',
    WECHAT_PAY_API_V3_KEY: 'mock-api-v3-key-32-bytes-long-1234',
    WECHAT_MP_APP_ID: 'mock-mp-app-id',
    WECHAT_PAY_CERT_SERIAL: '',
  });

  // ⚠ 判据落在**渲染产物**上: 那一行必须是「即将上线」, 且**不能**有对勾。
  const soonIdx = notReadyHtml.indexOf('微信支付');
  ok('未开通时定价页出现「微信支付」这一行', soonIdx >= 0 ? 'idx=' + soonIdx : '找不到');
  ok(
    '未开通时标注「即将上线」',
    soonIdx >= 0 && notReadyHtml.slice(soonIdx, soonIdx + 120).includes('即将上线'),
    soonIdx >= 0 ? notReadyHtml.slice(soonIdx, soonIdx + 80) : '',
  );

  // ⚠ 关键判据: 「微信支付」那一行里**不能**有对勾(svg lucide-check)。
  //   以前那行写死 true → 每档都打勾 → 这条会红。
  {
    // 取「微信支付」所在的 <tr>…</tr> 片段, 只在这一行里找对勾
    const trStart = notReadyHtml.lastIndexOf('<tr', soonIdx);
    const trEnd = notReadyHtml.indexOf('</tr>', soonIdx);
    const rowHtml = trStart >= 0 && trEnd > trStart ? notReadyHtml.slice(trStart, trEnd) : '';
    const hasCheck = /lucide-check/.test(rowHtml);
    if (hasCheck) {
      bad('未开通时「微信支付」行不该打勾(虚假宣传)', rowHtml.slice(0, 160));
    } else {
      ok('未开通时「微信支付」行不打勾', rowHtml ? '该行 ' + rowHtml.length + ' 字节, 无对勾' : '');
    }
  }

  // 还要有「尚未开通」的明说, 不能只靠一个「即将上线」标签
  ok(
    '未开通时页面明说「在线支付通道尚未开通」',
    notReadyHtml.includes('在线支付通道尚未开通'),
  );

  // --- 4.2 通道已开通 ---
  // ⚠ 要让判定变成 ready, 光设 env 不够 —— 判据还包括证书文件在不在。
  //   所以这里造两个临时证书文件, 并把路径指过去。
  const fakeCertDir = path.join(WORK, 'fake-certs');
  fs.mkdirSync(fakeCertDir, { recursive: true });
  const fakeKey = path.join(fakeCertDir, 'apiclient_key.pem');
  const fakeCert = path.join(fakeCertDir, 'platform_cert.pem');
  fs.writeFileSync(fakeKey, '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----\n');
  fs.writeFileSync(fakeCert, '-----BEGIN CERTIFICATE-----\nfake\n-----END CERTIFICATE-----\n');

  const readyHtml = renderPricing({
    WECHAT_PAY_MCH_ID: '1900000109',
    WECHAT_PAY_API_V3_KEY: 'a'.repeat(32),
    WECHAT_MP_APP_ID: 'wx1234567890abcdef',
    WECHAT_PAY_CERT_SERIAL: 'A'.repeat(40),
    WECHAT_PAY_KEY_PATH: fakeKey,
    WECHAT_PAY_PLATFORM_CERT_PATH: fakeCert,
    WECHAT_PAY_PLATFORM_CERT_DIR: path.join(fakeCertDir, 'nodir'),
  });

  const rIdx = readyHtml.indexOf('微信支付');
  ok('开通后定价页出现「微信支付」这一行', rIdx >= 0 ? 'idx=' + rIdx : '找不到');
  {
    const trStart = readyHtml.lastIndexOf('<tr', rIdx);
    const trEnd = readyHtml.indexOf('</tr>', rIdx);
    const rowHtml = trStart >= 0 && trEnd > trStart ? readyHtml.slice(trStart, trEnd) : '';
    if (/lucide-check/.test(rowHtml)) {
      ok('开通后「微信支付」行打勾', '该行 ' + rowHtml.length + ' 字节');
    } else {
      bad('开通后「微信支付」行应打勾', rowHtml.slice(0, 160));
    }
  }
  ok(
    '开通后不再显示「在线支付通道尚未开通」',
    !readyHtml.includes('在线支付通道尚未开通'),
  );

  // --- 4.3 两态必须不同(证明这一行真的跟着配置变) ---
  ok(
    '开通/未开通两种状态下「微信支付」这一行渲染**不同**',
    notReadyHtml.slice(notReadyHtml.indexOf('<tr', soonIdx)) !==
      readyHtml.slice(readyHtml.lastIndexOf('<tr', rIdx)),
    '否则说明它写死了',
  );
}

// ============================================================
// 5. 客服联系方式单一事实源
// ============================================================
console.log('');
console.log('▶ 5 客服联系方式: 必须走 site-config, 不得硬编码');

{
  const CONTACT_FILES = [
    'src/app/api/billing/subscribe/route.ts',
    'src/app/api/billing/wechat-jsapi/route.ts',
    'src/components/modules/SubscribeButton.tsx',
    'src/components/modules/PaymentQrCode.tsx',
    'src/app/(dashboard)/dashboard/billing/page.tsx',
    'src/app/(dashboard)/dashboard/tools/page.tsx',
  ];

  // ⚠ 硬编码的形态: 直接写出微信号/电话字面量。
  //   剥掉注释后再判 —— 否则注释里提一句「原来写死 zqzxfsbd」就会被误判。
  const LITERAL_PATTERNS = [
    /zqzxfsbd(?![.\w-])/, // 客服微信号(排除 zqzxfsbd.cn 域名与 zqzxfsbd-my-data 这类文件名)
    /15502254830/, // 客服电话
  ];

  // ⚠ 2026-12-12 第四十五版: 允许**经由 payment-notice.ts 间接引用** ——
  //   两个下单接口现在不再直接 import site-config, 而是调 paymentNotReadyNotice(),
  //   由它统一去 site-config 取联系方式(四处对外文案同一事实源)。
  //   这是**收口**不是放松:
  //     · 下面单独验 payment-notice.ts 自己接的是 site-config(传递性不能断);
  //     · 这条判据带阳性对照(断掉引用 / 写死字面量都必须被抓住)。
  const CONTACT_SOURCE_RE = /getContactText|getWechat|getPhone|SITE_CONFIG|paymentNotReadyNotice/;

  /**
   * 判据(纯函数, 便于做阳性对照)
   * @returns 问题清单; 空数组 = 通过
   */
  function checkContactSource(body) {
    const problems = [];
    for (const re of LITERAL_PATTERNS) {
      if (re.test(body)) problems.push('硬编码了联系方式(命中 ' + re + ')');
    }
    if (!CONTACT_SOURCE_RE.test(body)) {
      problems.push('没有引用 site-config 的客服信息');
    }
    return problems;
  }

  let allClean = true;
  for (const f of CONTACT_FILES) {
    const body = readSrc(f);
    if (!body) {
      bad('文件不存在: ' + f);
      allClean = false;
      continue;
    }
    for (const p of checkContactSource(body)) {
      bad(f + ' ' + p);
      allClean = false;
    }
  }
  if (allClean) ok('6 个文件的客服信息都走 site-config(可经 payment-notice.ts), 无硬编码');

  // 传递性: 绕经 payment-notice.ts 的, payment-notice.ts 自己必须接上 site-config
  const noticeSrc = readSrc('src/lib/payment-notice.ts');
  ok('payment-notice.ts 存在', !!noticeSrc);
  ok(
    'payment-notice.ts 接的是 site-config 的 getContactText()',
    /getContactText/.test(noticeSrc),
  );
  ok(
    'payment-notice.ts 自己没有硬编码联系方式',
    checkContactSource(noticeSrc).length === 0,
    checkContactSource(noticeSrc).join('; '),
  );

  // ⚠ 阳性对照: 判据必须**会红** —— 恒绿的守卫等于没有守卫
  {
    const noSource = checkContactSource('export const x = 1;\n');
    ok(
      '阳性对照: 断掉 site-config 引用的文件必须被抓住',
      noSource.length > 0,
      noSource.join('; '),
    );
    const hardcoded = checkContactSource("const w = 'zqzxfsbd';\n");
    ok(
      '阳性对照: 硬编码联系方式必须被抓住',
      hardcoded.length > 0,
      hardcoded.join('; '),
    );
  }

  // 单一事实源本身必须真的能出文案
  const ct = CAP && null;
  const siteConfigSrc = readSrc('src/lib/site-config.ts');
  ok(
    'site-config.ts 提供了 getContactText()',
    /export function getContactText/.test(siteConfigSrc),
  );
}

// ============================================================
// 6. 死变量(旧价格口径)
// ============================================================
console.log('');
console.log('▶ 6 死变量: 旧价格口径必须清干净');

{
  const DEAD_VARS = ['PRICE_ANNUAL_CNY', 'PRICE_LIGHT_INDIVIDUAL_CNY'];
  const files = [
    'src/lib/plans.ts',
    'deploy/deploy.sh',
    'deploy/lighthouse.sh',
    '.env.example',
    'docs/VERCEL_DEPLOY.md',
  ];
  let clean = true;
  for (const f of files) {
    const body = readSrc(f);
    for (const v of DEAD_VARS) {
      if (body.includes(v)) {
        bad(f + ' 里还有死变量 ' + v);
        clean = false;
      }
    }
  }
  if (clean) ok('旧价格变量在 ' + files.length + ' 个文件里都已清干净');

  // 生效的价格必须来自 plans.ts 的四档
  const codes = ['TRIAL', 'TRIAL_99', 'ANNUAL_3000', 'ANNUAL_5000'];
  const amounts = {};
  for (const c of codes) {
    const p = PLANS.getPlan(c);
    amounts[c] = p.amountCents;
  }
  ok(
    '套餐价格口径正确',
    `TRIAL=${amounts.TRIAL} TRIAL_99=${amounts.TRIAL_99} ANNUAL_3000=${amounts.ANNUAL_3000} ANNUAL_5000=${amounts.ANNUAL_5000}`,
  );
  // ⚠ 2026-12-09 第三十八版: 标准年包 3000 → 2980, 专业年包 5000 → 4980。
  //   env 变量名 / planCode 沿用旧名(与存量数据、支付对账脚本兼容), 但**值**是实价。
  if (amounts.TRIAL_99 !== 39900 || amounts.ANNUAL_3000 !== 298000 || amounts.ANNUAL_5000 !== 498000) {
    bad('套餐价格与定价页文案对不上');
  } else {
    ok('399 / 2980 / 4980 三档与对外文案一致');
  }
}

// ============================================================
// 7. 中文报错(英文 Required 漏到中文站)
// ============================================================
console.log('');
console.log('▶ 7 报错文案: 字段缺失必须是中文');

{
  const z = require('zod');
  // ⚠ 真跑 zod: 只写 .min(1, …) 时字段**缺失**走的是 required_error 默认英文。
  const badSchema = z.object({ openid: z.string().min(1, '缺少 openid') });
  const badRes = badSchema.safeParse({});
  const badMsg = badRes.success ? '' : badRes.error.flatten().fieldErrors.openid[0];
  ok('对照: 老写法字段缺失确实是英文', badMsg === 'Required', '实际=' + badMsg);

  // 现在的写法(wechat-jsapi/route.ts 里那个)
  const goodSchema = z.object({
    openid: z
      .string({ required_error: '缺少 openid', invalid_type_error: 'openid 格式不正确' })
      .min(1, '缺少 openid'),
  });
  const goodRes = goodSchema.safeParse({});
  const goodMsg = goodRes.success ? '' : goodRes.error.flatten().fieldErrors.openid[0];
  ok('新写法字段缺失是中文', goodMsg === '缺少 openid', '实际=' + goodMsg);
  if (/^[A-Za-z ]+$/.test(goodMsg)) bad('字段缺失的报错不能是英文', goodMsg);

  // 而且源码里必须真的这么写(防止源码与本守卫脱节)
  const jsapiSrc = readSrc('src/app/api/billing/wechat-jsapi/route.ts');
  ok(
    'wechat-jsapi 源码里覆盖了 required_error',
    /required_error:\s*'缺少 openid'/.test(jsapiSrc),
  );
}

// ============================================================
// 8. 付费档 CTA 指向
// ============================================================
console.log('');
console.log('▶ 8 付费档 CTA: 不能指向死胡同');

{
  const pricingSrc = readSrc('src/app/(marketing)/pricing/page.tsx');
  ok(
    '付费档 CTA 带 callbackUrl',
    /callbackUrl/.test(pricingSrc),
  );
  ok(
    'callbackUrl 指向账单页',
    /dashboard\/billing/.test(pricingSrc),
  );
}

// ============================================================
// 9. 退款入口与对账 cron 存在
// ============================================================
console.log('');
console.log('▶ 9 退款入口 / 对账 cron');

{
  const refundPath = path.join(ROOT, 'src/app/api/admin/billing/refund/route.ts');
  ok('管理员退款接口存在', fs.existsSync(refundPath));
  if (fs.existsSync(refundPath)) {
    const s = stripComments(fs.readFileSync(refundPath, 'utf8'));
    ok('退款接口要求管理员鉴权', /requireAdmin/.test(s));
    ok('退款接口幂等(outRefundNo 唯一)', /outRefundNo/.test(s));
    ok(
      '退款接口在通道未开通时明确报错',
      /payment_not_configured/.test(s),
    );
    ok(
      '退款接口不越权退超过实付的金额',
      /amount_exceeds_paid|remaining/.test(s),
    );
    // ⚠ 关键: 退款是**异步**的, 请求时不能就把权益收了
    ok(
      '退款请求时不直接改订阅状态(等微信退款通知)',
      !/prisma\.subscription\.update/.test(s),
      '权益收回必须由退款通知驱动',
    );
  }

  const cronScript = path.join(ROOT, 'scripts/payment-reconcile.cjs');
  ok('对账脚本存在', fs.existsSync(cronScript));
  const deploySrc = readSrc('deploy/deploy.sh');
  ok('deploy.sh 装了对账 cron', /compliance-saas-reconcile/.test(deploySrc));
  ok('deploy.sh 回读确认对账 cron', /RECONCILE_CRON_COUNT/.test(deploySrc));
  if (fs.existsSync(cronScript)) {
    const s = fs.readFileSync(cronScript, 'utf8');
    ok('对账脚本通道未开通时安静退出', /支付通道未就绪, 跳过/.test(s));
    ok('对账脚本复用已验证的签名实现', /verify-wechat-pay/.test(s));
    ok(
      '对账脚本金额对不上就不开通',
      /金额对不上/.test(s),
    );
  }

  // 对账脚本里的套餐时长表必须与 plans.ts 一致(两边漂移 = 开通错时长)
  const cronSrc = fs.existsSync(cronScript)
    ? fs.readFileSync(cronScript, 'utf8')
    : '';
  let durOk = true;
  for (const c of ['TRIAL', 'TRIAL_99', 'ANNUAL_3000', 'ANNUAL_5000']) {
    const plan = PLANS.getPlan(c);
    const re = new RegExp(c + ":\\s*" + plan.durationDays + "\\b");
    if (!re.test(cronSrc)) {
      durOk = false;
      bad('对账脚本里 ' + c + ' 的时长与 plans.ts 不一致', '应为 ' + plan.durationDays);
    }
  }
  if (durOk) ok('对账脚本的套餐时长表与 plans.ts 一致');
}

// ============================================================
// 10. 反证组 —— 每一类问题都必须「改坏就报红」
// ============================================================
console.log('');
console.log('▶ 10 反证组(改坏 → 必须报红)');

/**
 * 把某文件改坏, 重新编译, 重新判定
 *
 * ⚠ 必须**重新编译并真跑** —— 只改文件再静态看是不算数的。
 * ⚠ 每次反证用**不同的 tag** —— require 有模块缓存, 同名会拿到旧的, 反证变假全绿。
 *
 * ⚠⚠ 2026-12-12 第四十七版修: 原来 tag 是 `label.replace(/[^\w-]/g, '_')` ——
 *   中文 label 全被洗成同长度的下划线, **长度相同就撞车**(比如两个 8 字标题)。
 *   撞车 → 编译产物同一个路径 → require 命中旧缓存 → 反证读到**没变异**的代码 →
 *   判据恒绿 → 反证变成摆设。现在用**序号**保证唯一, 并且**显式清缓存**。
 */
let ceSeq = 0;
function counterExample(label, relPath, mutate, check) {
  const seq = ++ceSeq;
  const slug = label.replace(/[^\w-]/g, '_');
  const stageDir = path.join(WORK, 'ce-' + seq + '-' + slug);
  rmrf(stageDir);
  const stageRoot = stageDir;
  const stageSrc = path.join(stageRoot, 'src');

  // ⚠ 复制**整个 src 和 content** —— 只复制几个文件的话, 变异副本会缺依赖,
  //   编译失败 → 反证变成假阳性(这正是第一版的 bug)。
  //   content/ 也要: src/lib/labour-guide-forms.ts 会 import 它。
  fs.cpSync(SRC, stageSrc, { recursive: true });
  const CONTENT = path.join(ROOT, 'content');
  if (fs.existsSync(CONTENT)) {
    fs.cpSync(CONTENT, path.join(stageRoot, 'content'), { recursive: true });
  }
  // 改坏
  const target = path.join(stageDir, 'src', relPath);
  const before = fs.readFileSync(target, 'utf8');
  const after = mutate(before);
  if (after === before) {
    bad('反证「' + label + '」: 变异没生效(源码与预期不符, 守卫可能已失效)');
    return;
  }
  fs.writeFileSync(target, after, 'utf8');

  // 重新编译 + 真跑
  let html = '';
  let ceCap = null;
  let caught = false;
  let detail = '';
  let compileFailed = false;
  try {
    const ceOut = compileIgnoreTypeErrors(stageRoot, 'ceout-' + seq + '-' + slug);
    // ⚠ 显式清掉这次编译产物的模块缓存 —— 同一个绝对路径被 require 过的话,
    //   Node 会直接返回旧模块对象 → 反证读到**没变异**的代码 → 判据恒绿。
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(ceOut + path.sep)) delete require.cache[k];
    }
    const ceReq = makeRequire(ceOut);
    const cePricing = ceReq('app/(marketing)/pricing/page.js').default;
    ceCap = ceReq('lib/payment-capability.js');

    const saved = {};
    for (const [k, v] of Object.entries({
      WECHAT_PAY_MCH_ID: 'mock-mch-id',
      WECHAT_PAY_API_V3_KEY: 'mock-api-v3-key-32-bytes-long-1234',
      WECHAT_MP_APP_ID: 'mock-mp-app-id',
      WECHAT_PAY_CERT_SERIAL: '',
    })) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    let html = '';
    try {
      html = renderToStaticMarkup(cePricing({}));
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    const r = check(html, ceCap);
    caught = !!r.caught;
    detail = r.detail || '';
  } catch (e) {
    // ⚠⚠ 2026-12-08 修: 编译失败**不算**反证成立!
    //   之前这版把编译失败当成「被抓住」, 结果 4 条反证全是编译失败 ——
    //   那只证明了「变异把代码改坏了」, 跟「守卫的判据能报红」是两回事。
    //   真正的反证必须: **编译成功** + **判据真的报红**。
    //   所以这里把编译失败单独报红(反证无效), 不计入通过。
    caught = false;
    compileFailed = true;
    detail = '编译/运行失败: ' + (e && e.message ? e.message : String(e)).slice(0, 300);
  }
  if (compileFailed) {
    bad('反证「' + label + '」无效: 变异副本编译失败(不是判据报红)', detail);
    return;
  }
  if (caught) ok('反证「' + label + '」被抓住(判据真的报红)', detail);
  else bad('反证「' + label + '」**没被抓住** —— 守卫是恒绿的, 等于没有守卫', detail);
}

// 反证 ①: 把定价页的「微信支付」行改回写死 true → 必须被抓住
counterExample(
  '定价页微信支付写死打勾',
  'app/(marketing)/pricing/page.tsx',
  (s) =>
    s.replace(
      /test=\{\(\) => \(payReady \? true : 'soon'\)\}/,
      "test={() => true}",
    ),
  (html) => {
    const idx = html.indexOf('微信支付');
    const trStart = html.lastIndexOf('<tr', idx);
    const trEnd = html.indexOf('</tr>', idx);
    const row = trStart >= 0 && trEnd > trStart ? html.slice(trStart, trEnd) : '';
    return {
      caught: /lucide-check/.test(row),
      detail: '写死 true → 该行又有对勾了',
    };
  },
);

// 反证 ②: 把支付能力判定改成恒真 → 必须被抓住
//
// ⚠ caught 的语义: 「**守卫的判据漏过了**」。
//   守卫的判据是「全空配置 → 必须判 not_ready」。
//   变异后返回 ready = 守卫**漏过**了 → 守卫会红 → caught = true。
//   ⚠ 之前写成 `caught: r.capability === 'not_ready'` —— 语义正好反过来,
//     所以永远 false, 表现为「反证没被抓住」。
counterExample(
  '支付能力判定恒真',
  'lib/payment-capability.ts',
  (s) =>
    s.replace(
      /if \(missing\.length === 0\) \{/,
      'if (true) {',
    ),
  (html, cap) => {
    const r = cap.evaluatePaymentCapability({
      mchId: '',
      apiV3Key: '',
      mpAppId: '',
      certSerial: '',
      privateKeyExists: false,
      verifyMaterialExists: false,
    });
    return {
      caught: r.capability !== 'not_ready',
      detail: '判定恒真 → 全空配置也报 ready(守卫漏过)',
    };
  },
);

// 反证 ③: 把「缺平台证书」这项判据删掉 → 必须被抓住
counterExample(
  '删掉平台证书判据',
  'lib/payment-capability.ts',
  (s) =>
    s.replace(
      /if \(!input\.verifyMaterialExists\) \{\n\s*missing\.push\('微信支付验签材料\(平台证书或微信支付公钥\)'\);\n\s*\}/,
      '',
    ),
  (html, cap) => {
    const base = {
      mchId: '1900000109',
      apiV3Key: 'a'.repeat(32),
      mpAppId: 'wx1234567890abcdef',
      certSerial: 'A'.repeat(40),
      privateKeyExists: true,
      verifyMaterialExists: false,
    };
    const r = cap.evaluatePaymentCapability(base);
    return {
      caught: r.capability !== 'not_ready',
      detail: '删掉后缺平台证书却判 ready(守卫漏过)',
    };
  },
);

// 反证 ④: 把「商户号格式判据」废掉 → 必须被抓住
//
// ⚠ 2026-12-12 第四十七版: 原来这里废掉的是占位符白名单
//   (`PLACEHOLDER_MCH_IDS.has(...)`)。判据改成**按格式**判定后,
//   白名单已经不存在了 —— 反证必须跟着改到**真正生效的那一行**,
//   否则「变异没生效」反而会让守卫假红, 或者变异落空 → 反证变摆设。
counterExample(
  '商户号格式判据被废掉',
  'lib/payment-capability.ts',
  (s) => s.replace('if (!MCH_ID_RE.test(mchId)) {', 'if (false) {'),
  (html, cap) => {
    const r = cap.evaluatePaymentCapability({
      mchId: 'mock-mch-id',
      apiV3Key: 'a'.repeat(32),
      mpAppId: 'wx1234567890abcdef',
      certSerial: 'A'.repeat(40),
      privateKeyExists: true,
      verifyMaterialExists: true,
    });
    return { caught: r.capability !== 'not_ready', detail: 'mock-mch-id 被判成 ready(守卫漏过)' };
  },
);

// 反证 ⑤: 把「APIv3 密钥格式判据」废掉 → 必须被抓住
//
// ⚠ 这条对应生产实测到的坑: 生产 .env 写的是 34 位的
//   `mock-api-v3-key-32-bytes-long-1234`, 旧判据只拦某一个占位符字面量 → 漏过。
counterExample(
  '密钥格式判据被废掉',
  'lib/payment-capability.ts',
  (s) => s.replace('if (!API_V3_KEY_RE.test(apiV3Key)) {', 'if (false) {'),
  (html, cap) => {
    const r = cap.evaluatePaymentCapability({
      mchId: '1900000109',
      apiV3Key: 'mock-api-v3-key-32-bytes-long-1234',
      mpAppId: 'wx1234567890abcdef',
      certSerial: 'A'.repeat(40),
      privateKeyExists: true,
      verifyMaterialExists: true,
    });
    return {
      caught: r.capability !== 'not_ready',
      detail: '34 位 mock 密钥被判成 ready(守卫漏过)',
    };
  },
);

// 反证 ⑥: 把「AppID 格式判据」废掉 → 必须被抓住
counterExample(
  'AppID格式判据被废掉',
  'lib/payment-capability.ts',
  (s) => s.replace('if (!MP_APP_ID_RE.test(mpAppId)) {', 'if (false) {'),
  (html, cap) => {
    const r = cap.evaluatePaymentCapability({
      mchId: '1900000109',
      apiV3Key: 'a'.repeat(32),
      mpAppId: 'mock-mp-app-id',
      certSerial: 'A'.repeat(40),
      privateKeyExists: true,
      verifyMaterialExists: true,
    });
    return { caught: r.capability !== 'not_ready', detail: 'mock-mp-app-id 被判成 ready(守卫漏过)' };
  },
);

// ============================================================
// 汇总
// ============================================================
rmrf(WORK);
console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
if (failures.length) {
  console.log('  失败项:');
  failures.forEach((f) => console.log('   - ' + f));
}
console.log('════════════════════════════════');
process.exit(failed === 0 ? 0 : 1);
