// ============================================================
// 后台信息架构 · 守卫单测
// ============================================================
// 测什么:
//   1. 「合规模块」页**只**放合规模块 —— 里面不许出现财务模型
//      (它是独立工具, 侧边栏一级直达, 在合规模块页再放一份就是两个入口)
//   2. 侧边栏里**不许**有点了没反应的项(死链 / 「即将」占位)
//   3. 侧边栏「合规模块」分组下的模块 = 模块注册表里的审核型模块
//      (注册表里非审核型的那条, 不能混进这个分组)
//   4. 侧边栏每一项的 href 都**真的对应一个路由**
//
// 为什么要有这个:
//   2026-11-15 用户看生产截图指出「目前网站页面还是混乱, 财务模型仍然在合规模块里」——
//   合规模块页底部挂着一个「财务模型」区, 还标着「独立工具 · 不属于合规模块」的牌子,
//   同一个东西在侧边栏已有一级入口, 页面自己都自相矛盾;
//   同时侧边栏「工作软件」下挂着 3 条 href=null 的灰字, 点了没反应。
//   这类问题 tsc / next build / E2E 全都查不出来, 只能拿「导航结构 ↔ 路由表 ↔ 页面内容」
//   对着查, 所以钉成测试。
//
// 用法: node dashboard-ia.test.cjs <项目根目录> <编译输出目录>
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
  if (request === '@/lib/auth-helpers') {
    return path.join(__dirname, 'stub-auth-helpers.cjs');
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

// ------------------------------------------------------------
// 1) 「合规模块」页 SSR 渲染
// ------------------------------------------------------------
console.log('▶ 合规模块页: 只放合规模块');
const PAGE = path.join(OUT, 'app', '(dashboard)', 'dashboard', 'modules', 'page.js');
if (!fs.existsSync(PAGE)) {
  console.error('找不到编译产物: ' + PAGE);
  process.exit(1);
}
const ModulesPage = require(PAGE).default;

global.__MODULE_ROWS__ = [
  {
    id: 'm1', slug: 'labour', name: '劳动用工合规',
    description: '按用工全生命周期 12 章 79 项审核点逐条对照',
    iconName: 'Users', _count: { items: 79 },
  },
  {
    id: 'm2', slug: 'contract', name: '合同合规审核',
    description: '覆盖合同主体、形式、条款、效力、违约、争议六大维度',
    iconName: 'FileSignature', _count: { items: 118 },
  },
  {
    id: 'm3', slug: 'tax', name: '税务合规',
    description: '5 章 20 项审核点 + 3 个计算器',
    iconName: 'Landmark', _count: { items: 20 },
  },
  // 财务模型是独立工具 —— 页面查询本来就要排除它, 这里也放一行做反证
  {
    id: 'm4', slug: 'finance', name: '财务模型',
    description: '独立工具',
    iconName: 'TrendingUp', _count: { items: 0 },
  },
];

(async () => {
  const element = await ModulesPage({});
  const html = renderToStaticMarkup(element);

  ok(html.includes('合规模块'), '标题在');
  ok(html.includes('劳动用工合规'), '劳动模块卡片在');
  ok(html.includes('合同合规审核'), '合同模块卡片在');
  ok(html.includes('税务合规'), '税务模块卡片在');

  ok(!html.includes('财务模型'), '★ 合规模块页里没有「财务模型」', html.slice(0, 120));
  ok(!html.includes('独立工具'), '★ 没有「独立工具」这类自我矛盾的标签');
  ok(!html.includes('Excel 导入'), '★ 没有 Excel 导入入口');
  ok(!html.includes('手动录入数字'), '★ 没有手动录入入口');
  ok(!html.includes('/dashboard/finance'), '★ 没有任何指向财务模型的链接');
  ok(!html.includes('79 项审核点') === false, '审核点数量正常渲染');
  ok(!/undefined|NaN/.test(html), '没有 undefined / NaN');

  // 查询本身也要把财务模型排除掉(不只是页面不渲染它)
  const calls = global.__PRISMA_CALLS__ || [];
  const moduleCall = calls.find((c) => c && c.where && c.where.slug);
  ok(!!moduleCall, '查了模块表');
  ok(
    !!moduleCall &&
      Array.isArray(moduleCall.where.slug.notIn) &&
      moduleCall.where.slug.notIn.indexOf('finance') !== -1,
    '★ 查询条件把 finance 排除在外',
    JSON.stringify(moduleCall && moduleCall.where),
  );

  // ------------------------------------------------------------
  // 2) 侧边栏静态检查
  // ------------------------------------------------------------
  console.log('\n▶ 侧边栏: 不许有死链');
  const sidebarPath = path.join(ROOT, 'src', 'components', 'layout', 'DashboardSidebar.tsx');
  const sidebar = fs.readFileSync(sidebarPath, 'utf8');
  // 剥注释(注释里提到「href=null」不该被当成真的死链)
  const code = sidebar.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

  ok(!/href:\s*null/.test(code), '★ 侧边栏没有 href: null 的死链');
  ok(!/badge:\s*'soon'/.test(code), '★ 侧边栏没有「即将」占位项');
  ok(!/cursor-not-allowed/.test(code), '★ 没有「不可点击」的渲染分支');

  // ------------------------------------------------------------
  // 3) 分组内容 = 模块注册表
  // ------------------------------------------------------------
  console.log('\n▶ 侧边栏分组与模块注册表一致');
  const registry = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'modules', 'registry.ts'), 'utf8');
  const regSlugs = [];
  const regRe = /slug:\s*'([a-z]+)'/g;
  let m;
  while ((m = regRe.exec(registry)) !== null) regSlugs.push(m[1]);
  ok(regSlugs.length === 4, '注册表里有 4 个模块', JSON.stringify(regSlugs));

  // 合规模块分组下的子项 slug
  const groupMatch = code.match(/href:\s*'\/dashboard\/modules'[\s\S]*?children:\s*\[([\s\S]*?)\]/);
  ok(!!groupMatch, '侧边栏有「合规模块」分组');
  const childSlugs = [];
  if (groupMatch) {
    const childRe = /href:\s*'\/dashboard\/modules\/([a-z]+)'/g;
    let cm;
    while ((cm = childRe.exec(groupMatch[1])) !== null) childSlugs.push(cm[1]);
  }
  ok(childSlugs.length === 3, '合规模块分组下有 3 个子项', JSON.stringify(childSlugs));
  ok(
    !childSlugs.includes('finance'),
    '★ 财务模型不在「合规模块」分组里(它是独立工具, 一级直达)',
    JSON.stringify(childSlugs),
  );
  ok(
    childSlugs.slice().sort().join(',') === ['labour', 'contract', 'tax'].sort().join(','),
    '分组下的模块 = labour / contract / tax',
    JSON.stringify(childSlugs),
  );
  ok(
    /href:\s*'\/dashboard\/finance',\s*label:\s*'财务模型'/.test(code),
    '★ 财务模型是侧边栏一级入口',
  );

  // ------------------------------------------------------------
  // 4) 侧边栏每一项都有真实路由
  // ------------------------------------------------------------
  console.log('\n▶ 侧边栏每一项都指向真实路由');
  const APP_DIR = path.join(ROOT, 'src', 'app');
  const routes = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (name === 'page.tsx') {
        let p = path.relative(ROOT, full).replace(/\\/g, '/');
        p = p.replace(/^src\/app\//, '').replace(/(^|\/)page\.tsx$/, '');
        const segs = p.split('/').filter(Boolean).filter((s) => !/^\(.+\)$/.test(s));
        routes.push('/' + segs.join('/'));
      }
    }
  })(APP_DIR);

  const navHrefs = [];
  const navRe = /href:\s*'(\/[^']*)'/g;
  let nh;
  while ((nh = navRe.exec(code)) !== null) navHrefs.push(nh[1]);
  ok(navHrefs.length >= 8, '侧边栏解析出若干导航项', navHrefs.length + ' 个');

  const dangling = navHrefs.filter((h) => {
    if (h === '/dashboard') return false;
    const rs = h.split('/').filter(Boolean);
    return !routes.some((r) => {
      const rr = r.split('/').filter(Boolean);
      if (rr.length !== rs.length) return false;
      return rr.every((seg, i) => seg.startsWith('[') || seg === rs[i]);
    });
  });
  ok(dangling.length === 0, '没有指向 404 的导航项', dangling.join(','));

  // ------------------------------------------------------------
  // 5) 反证: 检查逻辑本身能抓到问题
  // ------------------------------------------------------------
  console.log('\n▶ 守卫本身有效性(反证)');
  ok(
    /href:\s*null/.test('const x = { href: null, label: "y" };'),
    '死链能被这套检查抓到',
  );
  ok(
    /href:\s*'\/dashboard\/modules'[\s\S]*?children:\s*\[([\s\S]*?)\]/.test(
      "href: '/dashboard/modules', children: [{ href: '/dashboard/modules/finance' }]",
    ) && /\/dashboard\/modules\/([a-z]+)/.exec("href: '/dashboard/modules/finance'")[1] === 'finance',
    '分组里混进 finance 能被抓到',
  );

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
  console.log('════════════════════════════════');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('守卫测试异常:', e);
  process.exit(1);
});
