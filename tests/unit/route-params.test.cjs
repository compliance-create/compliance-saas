/**
 * 路由动态段解码守卫 —— 2026-12-04(第二十七版补修)
 *
 * ⚠⚠ 为什么必须有这个守卫:
 *   2026-12-04 用户报: 要素式诉状「上传已有诉状 → 自动填写要素」,
 *   识别都对了, 点「去生成要素式诉状」直接跳 **404**。
 *
 *   根因(踩了整整一轮才定位到, 别再怀疑是「路由没匹配」):
 *     Next.js 14.2 的 **页面组件**拿到的动态段参数是被 encodeURIComponent
 *     **再编码过**的(源码 next/dist/esm/server/app-render/app-render.js 的
 *     makeGetDynamicParamFromSegment(): `value = encodeURIComponent(value)`)。
 *     → URL 里的 slug「civil-0-买卖合同纠纷」到了页面里变成
 *       「civil-0-%E4%B9%B0%E5%8D%96...」→ prisma.findUnique 查不到
 *       → notFound() → 404。
 *     → 而同一段代码在 **API 路由(route handler)** 里是好的:
 *       route handler 的 params 不经过这层再编码。
 *
 *   为什么以前没人发现:
 *     全站**只有**「要素式诉状」这一条动态路由的 slug 里带中文
 *     (63 个模板 slug 形如 civil-0-买卖合同纠纷), 也**只有它**坏;
 *     [id] 段是 cuid、[chapterId] 是 ASCII —— encodeURIComponent 对它们是恒等。
 *
 *   → 机械保障:
 *     ① decodeRouteParam 的行为(真跑转译后的模块);
 *     ② **所有 [slug] 段的页面**必须先解码再用 —— 少一处就等于埋雷;
 *     ③ 解码工具的注释里必须写明这个坑(否则后人会当成无用代码删掉);
 *     反证: 去掉页面的解码 → 报红; 把解码改成恒等 → 报红。
 *
 * 用法: node tests/unit/route-params.test.cjs [项目根目录]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-route-params-' + process.pid);

let passed = 0;
let failed = 0;
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

const REL = { lib: 'src/lib/route-param.ts' };

// ============================================================
// 1. 载入(转译真实的 TS 模块并 require)
// ============================================================
console.log('▶ 1 载入: 转译真实的 TS 模块并 require');
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const TS = require(path.join(ROOT, 'node_modules', 'typescript'));

function loadTs(root, rel) {
  const abs = path.join(root, rel);
  const src = fs.readFileSync(abs, 'utf8');
  const out = TS.transpileModule(src, {
    compilerOptions: { module: TS.ModuleKind.CommonJS, target: TS.ScriptTarget.ES2020 },
  }).outputText;
  const m = { exports: {} };
  const localRequire = (req) => {
    if (req.startsWith('.')) {
      const base = path.resolve(path.dirname(abs), req);
      for (const c of [base + '.ts', path.join(base, 'index.ts')]) {
        if (fs.existsSync(c)) return loadTs(root, path.relative(root, c).split(path.sep).join('/'));
      }
      return {};
    }
    return require(path.join(ROOT, 'node_modules', req));
  };
  new Function('require', 'exports', 'module', out)(localRequire, m.exports, m);
  return m.exports;
}

let RP = null;
try {
  RP = loadTs(ROOT, REL.lib);
  ok('载入真实模块', 'decodeRouteParam=' + typeof RP.decodeRouteParam);
} catch (e) {
  bad('载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}
if (!RP) {
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
  console.log('════════════════════════════════');
  rmrf(WORK);
  process.exit(1);
}

// ============================================================
// 2. 检查项
// ============================================================
console.log('');
console.log('▶ 2 检查项');

/**
 * 2.1 decodeRouteParam 的行为
 */
function checkDecode(RP) {
  const errs = [];
  const d = RP.decodeRouteParam;

  // ASCII slug: 恒等
  if (d('labour') !== 'labour') errs.push('ASCII slug 被改了: ' + JSON.stringify(d('labour')));
  if (d('civil-1-人身保险合同纠纷') !== 'civil-1-人身保险合同纠纷') {
    errs.push('已经是原值的中文 slug 被改了');
  }
  // Next 再编码后的值 → 解一次还原
  const encoded = encodeURIComponent('civil-0-买卖合同纠纷');
  if (d(encoded) !== 'civil-0-买卖合同纠纷') {
    errs.push('被再编码的 slug 没解回来: ' + JSON.stringify(d(encoded)));
  }
  // 非法百分号序列不能崩
  let threw = false;
  let val = '';
  try {
    val = d('bad%zz%');
  } catch {
    threw = true;
  }
  if (threw) errs.push('非法百分号序列把页面搞崩了(必须原样返回)');
  else if (val !== 'bad%zz%') errs.push('非法百分号序列没原样返回: ' + JSON.stringify(val));
  // 空值
  if (d('') !== '') errs.push('空串处理不对');
  if (d(undefined) !== '') errs.push('undefined 处理不对');
  if (d(null) !== '') errs.push('null 处理不对');
  return errs;
}

/**
 * 2.2 所有 [slug] 段的页面都必须先解码
 *   —— 少一处就等于给「将来某个 slug 改成中文」埋雷。
 */
function collectSlugPages(root) {
  const out = [];
  const appDir = path.join(root, 'src', 'app');
  if (!fs.existsSync(appDir)) return out;
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      const st = fs.statSync(p);
      if (!st.isDirectory()) continue;
      if (f === '[slug]') {
        const page = path.join(p, 'page.tsx');
        if (fs.existsSync(page)) out.push(page);
      }
      walk(p);
    }
  };
  walk(appDir);
  return out;
}

function checkSlugPagesDecoded(root) {
  const errs = [];
  const pages = collectSlugPages(root);
  if (pages.length === 0) {
    errs.push('没找到任何 [slug] 页面 —— 守卫的扫描范围变了, 确认一下');
    return errs;
  }
  for (const page of pages) {
    const rel = path.relative(root, page).split(path.sep).join('/');
    const src = fs.readFileSync(page, 'utf8');
    if (!/import\s*{[^}]*\bdecodeRouteParam\b[^}]*}\s*from/.test(src)) {
      errs.push(rel + ': 没有 import decodeRouteParam');
      continue;
    }
    if (!/decodeRouteParam\s*\(/.test(src)) {
      errs.push(rel + ': import 了 decodeRouteParam 但没用它');
      continue;
    }
    // 「解出来的值」必须真的被用上, 而不是解完扔一边
    if (!/await\s+params/.test(src)) {
      errs.push(rel + ': 没有 await params, 扫描规则可能过时了');
    }
  }
  return errs;
}

/**
 * 2.3 解码工具的注释里必须写明这个坑
 *   —— 否则后人会当成「多余的一层」删掉, 404 再回来一次。
 */
function checkToolDocumented(root) {
  const errs = [];
  const p = path.join(root, REL.lib);
  if (!fs.existsSync(p)) return ['缺少 ' + REL.lib];
  const src = fs.readFileSync(p, 'utf8');
  if (!src.includes('encodeURIComponent')) {
    errs.push('解码工具的注释里没提 encodeURIComponent(后人看不懂就会删掉)');
  }
  if (!src.includes('makeGetDynamicParamFromSegment')) {
    errs.push('解码工具的注释里没指出 Next 的具体函数(后人无从判断真假)');
  }
  if (!src.includes('notFound') && !src.includes('404')) {
    errs.push('解码工具的注释里没写「不解就 404」的后果');
  }
  return errs;
}

const groups = [
  ['decodeRouteParam 的行为', () => checkDecode(RP)],
  ['所有 [slug] 页面必须先解码再用', () => checkSlugPagesDecoded(ROOT)],
  ['解码工具必须写明这个坑', () => checkToolDocumented(ROOT)],
];

for (const [label, fn] of groups) {
  let errs = [];
  try {
    errs = fn();
  } catch (e) {
    errs = ['检查执行异常: ' + String((e && e.message ? e.message : e)).slice(0, 200)];
  }
  if (errs.length === 0) ok(label);
  else for (const e of errs.slice(0, 8)) bad(label, e);
}

// ============================================================
// 3. 反证: 改坏的副本必须被抓出来
// ============================================================
console.log('');
console.log('▶ 3 反证: 改坏的副本必须被抓出来');

function stageSrc(tag) {
  const dir = path.join(WORK, 'stage-' + tag);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  return dir;
}

function mutateIn(root, rel, find, replace) {
  const p = path.join(root, rel);
  const src = fs.readFileSync(p, 'utf8');
  const hits = src.split(find).length - 1;
  if (hits !== 1) {
    throw new Error(`变异锚点在 ${rel} 里命中 ${hits} 次(应为 1 次): ${find.slice(0, 60)}`);
  }
  fs.writeFileSync(p, src.split(find).join(replace), 'utf8');
}

function expectCaught(label, rel, find, replace, run) {
  let root;
  try {
    root = stageSrc('m-' + label.replace(/\W+/g, ''));
    mutateIn(root, rel, find, replace);
  } catch (e) {
    bad(label, '改坏副本失败: ' + (e && e.message ? e.message : String(e)));
    return;
  }
  const errs = run(root);
  errs.length
    ? ok(label, errs[0].slice(0, 110))
    : bad(label, '检查没有报错: ' + JSON.stringify(errs.slice(0, 3)));
}

const YAOSU_PAGE = 'src/app/(dashboard)/dashboard/legal/yaosu/[slug]/page.tsx';

// 反证1: 页面去掉解码 → 机械检查必须报红
expectCaught(
  '反证1 页面去掉解码时报红',
  YAOSU_PAGE,
  '  const slug = decodeRouteParam(rawSlug);',
  '  const slug = rawSlug;',
  (root) => checkSlugPagesDecoded(root),
);

// 反证2: 解码实现改成恒等 → 行为检查必须报红(真跑转译后的模块)
expectCaught(
  '反证2 解码实现改成恒等时报红',
  REL.lib,
  '  if (!/%[0-9a-fA-F]{2}/.test(s)) return s;',
  '  return s;',
  (root) => {
    const mod = loadTs(root, REL.lib);
    return checkDecode(mod);
  },
);

// 反证3: 把工具的注释删掉 → 文档检查必须报红
expectCaught(
  '反证3 解码工具的说明被删掉时报红',
  REL.lib,
  'makeGetDynamicParamFromSegment() 里明确写着:',
  '某个函数里写着:',
  (root) => checkToolDocumented(root),
);

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed === 0 ? 0 : 1);
