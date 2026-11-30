// ============================================================
// 获客落地页 · 服务端渲染冒烟回归
// ============================================================
// 为什么测: 行业页 / 场景页 / 核查页是**对外的落地页**, 一旦 500 就是
// 投放费白花(渠道还没开, 但链接一旦发出去就收不回来)。
// tsc 和 next build 只能查出类型和编译错误, 查不出运行期崩溃
// (比如在服务端组件里读了一个 undefined)。
//
// 本机没有 PostgreSQL, 但这几个页面**不查库**(数据都在 src/lib 的静态文件里),
// 所以可以用 react-dom/server 直接渲染。
//
// 用法: node marketing-pages-render.test.cjs <项目根目录> <编译输出目录>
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
  if (request === 'next/navigation') {
    return path.join(__dirname, 'stub-next-navigation-throw.cjs');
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
const { NOT_FOUND } = require(path.join(__dirname, 'stub-next-navigation-throw.cjs'));

function load(rel) {
  const p = path.join(OUT, rel);
  if (!fs.existsSync(p)) throw new Error('找不到编译产物: ' + p);
  return require(p).default;
}

async function render(Page, props) {
  const element = await Page(props || {});
  return renderToStaticMarkup(element);
}

async function expectNotFound(Page, props) {
  try {
    await render(Page, props);
    return false;
  } catch (e) {
    return !!(e && e.__notFound);
  }
}

(async () => {
  console.log('▶ 行业页');
  const IndustriesIndex = load('app/(marketing)/industries/page.js');
  const IndustryDetail = load('app/(marketing)/industries/[slug]/page.js');
  const industries = require(path.join(OUT, 'lib', 'industries.js'));

  const idxHtml = await render(IndustriesIndex);
  ok(idxHtml.includes('餐饮门店'), '总览页有餐饮门店');
  ok(idxHtml.includes('制造加工'), '总览页有制造加工');
  ok(industries.listIndustries().length === 6, '行业数据是 6 个', industries.listIndustries().length);
  ok(idxHtml.includes('/industries/catering'), '总览页有到详情页的链接');
  ok(idxHtml.includes('众泉咨询法商宝典'), '总览页有站名');
  ok(!/undefined|NaN/.test(idxHtml), '总览页没有 undefined / NaN');

  const detailHtml = await render(IndustryDetail, { params: Promise.resolve({ slug: 'catering' }) });
  ok(detailHtml.includes('餐饮门店'), '详情页渲染出行业名');
  ok(detailHtml.includes('/register'), '详情页有注册 CTA');
  ok(detailHtml.includes('行业方案'), '详情页有面包屑/站内导航');
  ok(!/undefined|NaN/.test(detailHtml), '详情页没有 undefined / NaN');

  // params 传普通对象也要能渲染(Next 14 的 params 不是 Promise)
  const detailPlain = await render(IndustryDetail, { params: { slug: 'retail' } });
  ok(detailPlain.includes('商贸零售'), 'params 传普通对象也能渲染(Next 14 风格)', detailPlain.slice(0, 60));

  ok(await expectNotFound(IndustryDetail, { params: Promise.resolve({ slug: 'not-a-real-industry' }) }),
    '未知行业 slug 走 notFound(不会渲染出一个空页面)');

  console.log('\n▶ 典型场景页');
  const CasesIndex = load('app/(marketing)/cases/page.js');
  const CaseDetail = load('app/(marketing)/cases/[slug]/page.js');
  const cases = require(path.join(OUT, 'lib', 'cases.js'));

  const casesHtml = await render(CasesIndex);
  ok(casesHtml.includes('非真实客户案例'), '场景页顶部有免责说明(防虚假宣传)', '');
  ok(cases.listCases().length >= 6, '场景数据够 6 条以上', cases.listCases().length);
  ok(casesHtml.includes('/register'), '场景页有注册 CTA');
  ok(!/undefined|NaN/.test(casesHtml), '场景页没有 undefined / NaN');

  const firstCase = cases.listCases()[0];
  const caseHtml = await render(CaseDetail, { params: Promise.resolve({ slug: firstCase.slug }) });
  ok(caseHtml.includes(firstCase.title.slice(0, 8)), '详情页渲染出场景标题', firstCase.title);
  ok(caseHtml.includes('/register'), '详情页有注册 CTA');
  ok(!/undefined|NaN/.test(caseHtml), '详情页没有 undefined / NaN');
  ok(await expectNotFound(CaseDetail, { params: Promise.resolve({ slug: 'not-a-real-case' }) }),
    '未知场景 slug 走 notFound');

  console.log('\n▶ 对方背景核查页(从 /cases 挪过来的老功能)');
  const PartnerCheck = load('app/(marketing)/partner-check/page.js');
  const pcHtml = await render(PartnerCheck);
  ok(pcHtml.includes('对方背景核查'), '核查页渲染出标题');
  ok(pcHtml.includes('裁判文书网'), '核查页有 6 个官方数据源里的一个');
  ok(!/undefined|NaN/.test(pcHtml), '核查页没有 undefined / NaN');

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
  console.log('════════════════════════════════');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('渲染测试异常:', e);
  process.exit(1);
});
