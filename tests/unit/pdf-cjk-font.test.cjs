#!/usr/bin/env node
// =====================================================
// 导出 PDF 的中文字体 · 单测 + 守卫 (2026-11-21)
// =====================================================
// 守什么:
//   1. 判定逻辑(实跑): 只认**静态 .ttf / .otf**, 字体集(.ttc)必须被跳过 ——
//      @react-pdf/renderer 传 .ttc 会直接抛 "Font collection is not supported";
//      可变字体(.ttf + fvar/gvar)也会在渲染时炸(fontkit/restructure 不兼容)。
//   2. 交付包**自带字体**: assets/fonts/ 下必须有静态字体 + OFL 许可证,
//      而且字体文件不能是 .ttc(magic 必须是 'OTTO' 或 0x00010000)。
//   3. PDF 生成器: 必须注册中文字体, 而且**四个变体都注册**
//      (normal/italic × 400/700) —— 只注册 normal 的话, 一句斜体页脚就能
//      让整份 PDF 渲染失败("Could not resolve font for CJK ... fontStyle italic")。
//   4. PDF 生成器: 粗体必须用**另一个字体源**, 不能四个变体全指同一个文件。
//   5. PDF 生成器: 字体渲染失败时必须退回兜底字体, **不许让导出接口 500**。
//   6. PDF 里不许出现 emoji(嵌入的中文字体没有 emoji 字形 → 豆腐块)。
//   7. 部署脚本: 必须当场检查自带字体, 缺了要有明确提示。
//
// 反证: 每条检查都有对应的「改坏的副本」—— 改坏后必须报错。
//
// 用法: node tests/unit/pdf-cjk-font.test.cjs <编译产物目录> <项目根目录>
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const OUT_ARG = process.argv[2] || __dirname;
const ROOT_ARG = process.argv[3] || path.join(__dirname, '..', '..');
const WORK = path.join(os.tmpdir(), 'zq-pdf-cjk-test-work');

/** 定位根目录/编译产物(不同终端传进来的路径格式不一样, 挨个试) */
function resolveRoot() {
  for (const c of [process.argv[3], ROOT_ARG, path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return process.argv[3] || ROOT_ARG;
}
function resolveOut() {
  for (const c of [process.argv[2], OUT_ARG, __dirname]) {
    if (c && fs.existsSync(path.join(c, 'pdf-font.js'))) return c;
  }
  return process.argv[2] || OUT_ARG;
}
const ROOT = resolveRoot();
const OUT = resolveOut();

const REL = {
  font: 'src/lib/pdf-font.ts',
  gen: 'src/lib/pdf-report.tsx',
  route: 'src/app/api/reports/[id]/pdf/route.ts',
  deploy: 'deploy/deploy.sh',
};
const FILES = Object.values(REL);

/** 交付包自带的字体资产(反证时要能改坏) */
const ASSET_FILES = [
  'assets/fonts/NotoSansSC-Regular.otf',
  'assets/fonts/NotoSansSC-Bold.otf',
  'assets/fonts/OFL.txt',
];

let PASS = 0,
  FAIL = 0;
const ok = (m) => {
  PASS++;
  console.log('  PASS  ' + m);
};
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d).slice(0, 400));
};
const assert = (cond, m, d) => (cond ? ok(m) : bad(m, d));

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

/** 剥注释(本项目反复踩过的坑: 注释里的旧写法会让守卫恒真) */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let quote = null;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') {
        out += src[i + 1] || '';
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && c2 === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && c2 === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function readSrc(root, rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) return null;
  return stripComments(fs.readFileSync(p, 'utf8'));
}

function makeRoot() {
  rmrf(WORK);
  for (const rel of FILES) {
    const src = path.join(ROOT, rel);
    const dest = path.join(WORK, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  for (const rel of ASSET_FILES) {
    const src = path.join(ROOT, rel);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(WORK, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return WORK;
}

function mutate(root, rel, fn) {
  const p = path.join(root, rel);
  const before = fs.readFileSync(p, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error('改坏副本没有生效: ' + rel);
  fs.writeFileSync(p, after);
  return after;
}

function replaceAll(str, from, to) {
  return str.split(from).join(to);
}

// =====================================================
// 静态检查
// =====================================================

/** PDF 生成器: 注册字体 + 四变体 + 动态字体族 + 失败兜底 + 粗体独立源 */
function checkGenerator(root) {
  const errors = [];
  const src = readSrc(root, REL.gen);
  if (src === null) return ['缺少 ' + REL.gen];
  if (!/Font,/.test(src) && !src.includes('Font }')) {
    errors.push('PDF 生成器没有从 @react-pdf/renderer 引入 Font');
  }
  if (!src.includes('Font.register(')) errors.push('PDF 生成器没有注册字体');
  // ⚠ 四个变体都要注册: 只注册 normal 的话, 一句斜体页脚就会让整份 PDF 渲染失败
  const variants = src.match(/fontStyle:\s*'(normal|italic)'/g) || [];
  const weights = src.match(/fontWeight:\s*(400|700)/g) || [];
  if (variants.length < 4) {
    errors.push('中文字体只注册了 ' + variants.length + ' 个变体(至少要 normal/italic × 400/700 四个)');
  }
  if (weights.length < 4) {
    errors.push('中文字体只注册了 ' + weights.length + '个字重(至少要 400 与 700)');
  }
  // ⚠ 粗体必须来自**另一个字体源**, 不能四个变体全指同一个文件
  //   (全指同一个 → 标题根本不粗, 但不报错, 属于静默降级)
  const fontsBlock = (src.match(/fonts:\s*\[[\s\S]{0,600}?\],/) || [''])[0];
  const srcs = [...fontsBlock.matchAll(/src:\s*([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
  const distinct = new Set(srcs);
  if (distinct.size < 2) {
    errors.push('粗体与常规体用的是同一个字体源(' + JSON.stringify([...distinct]) + ') —— PDF 标题不会加粗');
  }
  // 页面样式必须用动态字体族, 不能写死
  if (!src.includes('{ fontFamily }')) {
    errors.push('PDF 页面样式没有使用动态字体族(写死 Helvetica → 中文乱码)');
  }
  if (src.includes('style={styles.page}')) {
    errors.push('PDF 页面样式写死了 styles.page(没有动态字体族)');
  }
  // 渲染失败必须兜底, 不许让导出接口 500
  if (!src.includes('PDF_FALLBACK_FONT_FAMILY')) {
    errors.push('PDF 生成器没有兜底字体(字体渲染失败会把导出接口打成 500)');
  }
  if (!/catch\s*\(/.test(src)) errors.push('PDF 生成器没有 catch(字体渲染失败会 500)');
  // emoji 在嵌入的中文字体里没有字形
  for (const e of ['🔴', '🟡', '🟢', '✅', '❌']) {
    if (src.includes(e)) errors.push('PDF 生成器里出现 emoji「' + e + '」——中文字体没有 emoji 字形, 会变豆腐块');
  }
  return errors;
}

/** PDF 导出路由: 现场结论不许用 emoji */
function checkRoute(root) {
  const errors = [];
  const src = readSrc(root, REL.route);
  if (src === null) return ['缺少 ' + REL.route];
  for (const e of ['✅', '❌', '🔴', '🟡', '🟢']) {
    if (src.includes(e)) errors.push('PDF 导出路由里出现 emoji「' + e + '」——PDF 里会变豆腐块');
  }
  if (!src.includes('detailNotice')) errors.push('PDF 导出路由没有明细缺失提示');
  return errors;
}

/** 部署脚本: 当场检查自带字体, 没有就明确告诉运维 */
function checkDeploy(root) {
  const errors = [];
  const src = readSrc(root, REL.deploy);
  if (src === null) return ['缺少 ' + REL.deploy];
  // ⚠ 自带字体是首选 —— 必须检查它
  if (!src.includes('assets/fonts/NotoSansSC-Regular.otf')) {
    errors.push('deploy.sh 没有检查交付包自带的中文字体');
  }
  // 系统字体兜底 + 安装提示(留着: 自带字体被删时还能用)
  if (!src.includes('DroidSansFallbackFull.ttf')) {
    errors.push('deploy.sh 没有检查中文字体(.ttf)');
  }
  if (!src.includes('fonts-droid-fallback')) {
    errors.push('deploy.sh 没有告诉运维装哪个字体包');
  }
  if (!src.includes('apt-get install -y fonts-droid-fallback')) {
    errors.push('deploy.sh 的提示里没有可直接复制的安装命令');
  }
  if (!/warn "[^"]*中文字体|warn "[^"]*字体/.test(src)) {
    errors.push('deploy.sh 没有用 warn 提示缺字体(字体缺失不该阻断部署)');
  }
  return errors;
}

/** 交付包自带的字体资产: 文件在不在、格式对不对、许可证在不在 */
function checkBundledFonts(root) {
  const errors = [];
  const dir = path.join(root, 'assets', 'fonts');
  const fonts = [
    ['NotoSansSC-Regular.otf', 1000000],
    ['NotoSansSC-Bold.otf', 1000000],
  ];
  for (const [name, minBytes] of fonts) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) {
      errors.push('缺少交付包自带的中文字体: assets/fonts/' + name);
      continue;
    }
    const st = fs.statSync(p);
    if (st.size < minBytes) {
      errors.push(
        '自带字体 assets/fonts/' + name + ' 太小(' + st.size + ' 字节) —— 可能是下载失败或空文件',
      );
      continue;
    }
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(4);
    try {
      fs.readSync(fd, buf, 0, 4, 0);
    } finally {
      fs.closeSync(fd);
    }
    const magic = buf.toString('latin1');
    if (magic === 'ttcf') {
      errors.push(
        '自带字体 assets/fonts/' + name + ' 是字体集(.ttc) —— 渲染器不支持, 必须换成静态 .ttf/.otf',
      );
    } else if (magic !== 'OTTO' && buf.readUInt32BE(0) !== 0x00010000) {
      errors.push(
        '自带字体 assets/fonts/' + name + ' 不是合法字体文件(magic=' + JSON.stringify(magic) + ')',
      );
    }
  }
  const lic = path.join(dir, 'OFL.txt');
  if (!fs.existsSync(lic)) {
    errors.push('缺少字体许可证 assets/fonts/OFL.txt —— OFL 要求字体随附许可证');
  } else {
    const t = fs.readFileSync(lic, 'utf8');
    if (!/SIL OPEN FONT LICENSE/i.test(t)) {
      errors.push('assets/fonts/OFL.txt 里没有 SIL OPEN FONT LICENSE 字样 —— 可能不是 OFL 许可证');
    }
  }
  return errors;
}

function checkAll(root) {
  return [
    ...checkGenerator(root),
    ...checkRoute(root),
    ...checkDeploy(root),
    ...checkBundledFonts(root),
  ];
}

// =====================================================
// 用例
// =====================================================
console.log('项目根目录:', ROOT);
console.log('');

// ---- 1. 判定逻辑(实跑编译后的模块) ----
console.log('▶ 1 字体选择逻辑(编译后真跑)');
let F = null;
if (fs.existsSync(path.join(OUT, 'pdf-font.js'))) {
  F = require(path.join(OUT, 'pdf-font.js'));
} else {
  const tmpOut = path.join(WORK, 'compile');
  rmrf(tmpOut);
  fs.mkdirSync(tmpOut, { recursive: true });
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir',
      tmpOut,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--skipLibCheck',
      '--esModuleInterop',
      path.join(ROOT, REL.font),
    ],
    { stdio: 'pipe' },
  );
  F = require(path.join(tmpOut, 'pdf-font.js'));
}
{
  const existing = new Set(['/f/a.ttf', '/f/b.ttf']);
  const exists = (p) => existing.has(p);
  assert(F.pickCjkFontPath(['/f/a.ttf', '/f/b.ttf'], exists) === '/f/a.ttf', '1.1 取第一个存在的 .ttf');
  assert(
    F.pickCjkFontPath(['/f/ttc.ttc', '/f/a.ttf'], exists) === '/f/a.ttf',
    '1.2 字体集(.ttc)被跳过, 不管它在不在',
  );
  const existingTtc = new Set(['/f/ttc.ttc']);
  assert(
    F.pickCjkFontPath(['/f/ttc.ttc'], (p) => existingTtc.has(p)) === null,
    '1.3 只有 .ttc 时不选(渲染器不支持字体集)',
  );
  assert(F.pickCjkFontPath(['/f/none.ttf'], () => false) === null, '1.4 文件不存在 → null');
  assert(F.pickCjkFontPath([], () => true) === null, '1.5 候选为空 → null');
  let threw = false;
  F.pickCjkFontPath(['/f/a.ttf'], () => {
    throw new Error('权限不足');
  });
  assert(!threw, '1.6 探测字体时抛异常不会影响导出');

  // ⚠ .otf(CFF) 是本项目实际使用的格式 —— 必须被认
  assert(
    F.pickCjkFontPath(['/f/NotoSansSC-Regular.otf'], (p) => p.endsWith('.otf')) ===
      '/f/NotoSansSC-Regular.otf',
    '1.7 静态 .otf 被认(自带字体就是它)',
  );
  assert(F.isSupportedFontFile('/f/a.OTF'), '1.8 扩展名大小写不敏感(.OTF 也认)');
  assert(!F.isSupportedFontFile('/f/a.ttc'), '1.9 .ttc 不被认作可用字体');
  assert(!F.isSupportedFontFile('/f/a.ttf.gz'), '1.10 伪装成字体的其它扩展名不被认');

  const cands = F.getPdfCjkFontCandidates({ PDF_CJK_FONT_PATH: '/custom/my.ttf' }, '/opt/app');
  assert(cands[0] === '/custom/my.ttf', '1.11 环境变量指定的字体排在最前', cands[0]);
  assert(
    cands.some((c) => c.includes('DroidSansFallbackFull.ttf')),
    '1.12 候选里有 Ubuntu 的 fonts-droid-fallback 路径(兜底)',
  );
  assert(
    cands.some((c) => c.includes('/opt/app/assets/fonts/NotoSansSC-Regular.otf')),
    '1.13 候选里有「交付包自带字体」的位置',
  );
  assert(
    cands.indexOf('/opt/app/assets/fonts/NotoSansSC-Regular.otf') <
      cands.findIndex((c) => c.includes('DroidSansFallbackFull.ttf')),
    '1.14 自带字体排在系统字体前面(字体自带, 不依赖服务器环境)',
  );

  const boldCands = F.getPdfCjkBoldCandidates({}, '/opt/app');
  assert(
    boldCands.some((c) => c.includes('/opt/app/assets/fonts/NotoSansSC-Bold.otf')),
    '1.15 粗体候选里有自带粗体字体的位置',
  );

  // pickCjkFontPair: 粗体缺失时退回常规体, 绝不返回 null 粗体
  const pair1 = F.pickCjkFontPair(['/f/r.otf'], ['/f/b.otf'], (p) => p === '/f/r.otf');
  assert(
    pair1.regular === '/f/r.otf' && pair1.bold === '/f/r.otf',
    '1.16 粗体缺失时退回常规体(标题不粗, 但不渲染失败)',
    JSON.stringify(pair1),
  );
  const pair2 = F.pickCjkFontPair(['/f/r.otf'], ['/f/b.otf'], (p) => p === '/f/r.otf' || p === '/f/b.otf');
  assert(
    pair2.bold === '/f/b.otf',
    '1.17 粗体存在时用粗体(标题真的加粗)',
    JSON.stringify(pair2),
  );
  const pair3 = F.pickCjkFontPair(['/f/none.otf'], ['/f/none.otf'], () => false);
  assert(pair3.regular === null && pair3.bold === null, '1.18 一个字体都没有 → 都为 null(退回兜底族)');
}

// =====================================================
console.log('');
console.log('▶ 2 静态守卫(真实仓库必须全绿)');
{
  const root = ROOT;
  const errs = checkAll(root);
  assert(errs.length === 0, '2.1 真实仓库通过全部静态检查', errs.join(' | '));
}

console.log('');
console.log('▶ 3 反证: 改坏的副本必须被抓出来(恒真的检查等于没有检查)');

function expectCaught(label, mutateFn, mustMention) {
  const root = makeRoot();
  try {
    mutateFn(root);
  } catch (e) {
    bad(label, '改坏副本失败: ' + e.message);
    return;
  }
  const errs = checkAll(root);
  const hit = errs.some((e) => e.includes(mustMention));
  assert(hit, label, '检查没有报错: ' + JSON.stringify(errs));
}

// 3.1 不注册字体 → 必须被抓出来
expectCaught(
  '3.1 PDF 生成器不注册字体 → 报错',
  (root) => mutate(root, REL.gen, (s) => replaceAll(s, 'Font.register(', 'noopRegister(')),
  '没有注册字体',
);

// 3.2 只注册一个变体 → 必须被抓出来(斜体页脚会让整份 PDF 渲染失败)
expectCaught(
  '3.2 中文字体只注册一个变体 → 报错',
  (root) =>
    mutate(root, REL.gen, (s) =>
      replaceAll(
        s,
        /fonts:\s*\[[\s\S]{0,400}?\],/,
        "fonts: [{ src: regular, fontStyle: 'normal', fontWeight: 400 }],",
      ),
    ),
  '个变体',
);

// 3.3 页面样式写死 → 必须被抓出来
expectCaught(
  '3.3 PDF 页面写死字体族 → 报错',
  (root) => mutate(root, REL.gen, (s) => replaceAll(s, '{ fontFamily }', "'Helvetica'")),
  '没有使用动态字体族',
);

// 3.4 去掉兜底 → 必须被抓出来
expectCaught(
  '3.4 去掉兜底字体 → 报错',
  (root) => mutate(root, REL.gen, (s) => replaceAll(s, 'PDF_FALLBACK_FONT_FAMILY', "'Helvetica'")),
  '没有兜底字体',
);

// 3.5 emoji 回到 PDF 里 → 必须被抓出来
expectCaught(
  '3.5 PDF 里出现 emoji → 报错',
  (root) => mutate(root, REL.gen, (s) => replaceAll(s, '高风险 · 建议立即整改', '🔴 高风险 · 建议立即整改')),
  '会变豆腐块',
);

// 3.6 部署脚本不查字体 → 必须被抓出来
expectCaught(
  '3.6 deploy.sh 不检查中文字体 → 报错',
  (root) => mutate(root, REL.deploy, (s) => replaceAll(s, 'DroidSansFallbackFull.ttf', 'none.ttf')),
  '没有检查中文字体',
);

// 3.7 部署脚本不查自带字体 → 必须被抓出来
expectCaught(
  '3.7 deploy.sh 不检查交付包自带字体 → 报错',
  (root) =>
    mutate(root, REL.deploy, (s) =>
      replaceAll(s, 'assets/fonts/NotoSansSC-Regular.otf', 'assets/fonts/none.otf'),
    ),
  '没有检查交付包自带的中文字体',
);

// 3.8 自带字体被删 → 必须被抓出来
expectCaught(
  '3.8 交付包缺自带字体 → 报错',
  (root) => rmrf(path.join(root, 'assets', 'fonts', 'NotoSansSC-Regular.otf')),
  '缺少交付包自带的中文字体',
);

// 3.9 自带字体是 .ttc → 必须被抓出来(渲染器不支持字体集)
expectCaught(
  '3.9 自带字体是字体集(.ttc) → 报错',
  (root) => {
    const p = path.join(root, 'assets', 'fonts', 'NotoSansSC-Regular.otf');
    const buf = Buffer.alloc(1200000);
    buf.write('ttcf', 0, 'latin1');
    fs.writeFileSync(p, buf);
  },
  '是字体集(.ttc)',
);

// 3.10 自带字体被截断成空文件 → 必须被抓出来
expectCaught(
  '3.10 自带字体是空文件 → 报错',
  (root) => {
    const p = path.join(root, 'assets', 'fonts', 'NotoSansSC-Bold.otf');
    fs.writeFileSync(p, Buffer.alloc(0));
  },
  '太小',
);

// 3.11 许可证缺失 → 必须被抓出来
expectCaught(
  '3.11 缺字体许可证 → 报错',
  (root) => rmrf(path.join(root, 'assets', 'fonts', 'OFL.txt')),
  '缺少字体许可证',
);

// 3.12 粗体与常规体同源 → 必须被抓出来(标题不粗, 属于静默降级)
expectCaught(
  '3.12 粗体与常规体用同一个字体源 → 报错',
  (root) =>
    mutate(root, REL.gen, (s) =>
      replaceAll(s, /\{ src: bold, fontStyle: '(normal|italic)', fontWeight: 700 \}/g, "{ src: regular, fontStyle: '$1', fontWeight: 700 }"),
    ),
  '同一个字体源',
);

console.log('');
console.log('▶ 4 反证: 判定逻辑改坏后, 实跑结果必须真的变');
{
  const root = makeRoot();
  mutate(root, REL.font, (s) => replaceAll(s, 'if (!isSupportedFontFile(c)) continue;', ''));
  const tmpOut = path.join(WORK, 'compile-bad');
  rmrf(tmpOut);
  fs.mkdirSync(tmpOut, { recursive: true });
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  let compiled = false;
  try {
    execFileSync(
      process.execPath,
      [
        tsc,
        '--outDir',
        tmpOut,
        '--module',
        'commonjs',
        '--target',
        'es2020',
        '--skipLibCheck',
        '--esModuleInterop',
        path.join(root, REL.font),
      ],
      { stdio: 'pipe' },
    );
    compiled = true;
  } catch (e) {
    console.log('        (编译失败: ' + String(e.message).slice(0, 200) + ')');
  }
  assert(compiled, '4.1 改坏后的模块能编译');
  if (compiled) {
    const Bad = require(path.join(tmpOut, 'pdf-font.js'));
    const picked = Bad.pickCjkFontPath(['/f/ttc.ttc'], () => true);
    assert(picked === '/f/ttc.ttc', '4.2 去掉字体格式过滤后真的会挑字体集(1.2 不是恒真)', String(picked));
  }
}

console.log('');
console.log('════════════════════════════════');
console.log('  通过 ' + PASS + ' / 失败 ' + FAIL + ' / 共 ' + (PASS + FAIL));
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(FAIL === 0 ? 0 : 1);
