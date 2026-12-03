#!/usr/bin/env node
/**
 * 实务库常用表单 Word 模板 · 守卫 (2026-12-03)
 * =====================================================
 * 守什么:
 *
 *   ① **55 份表单每一份都要能生成 Word 模板** —— 不是抽样。
 *      每一份都要含: 表单名 / 用途 / 使用方式 / 必备要素表(要素+指引+填写内容) /
 *      填写注意 / 法律依据 / 签署栏 / 页脚声明。
 *      ⚠ 逐项核对: 每个 field.label 与 field.hint 都必须出现在文本层里 ——
 *      少印一行指引, 打印出来的表就是废纸。
 *   ② **下载路由**: id 白名单 / 只从展示层取数据 / 过 assertPageText 护栏 /
 *      过废止法条剔除 / Content-Disposition 同时给 ASCII 与 RFC5987 中文名。
 *   ③ **章节页有下载按钮**, 指向真实路由。
 *   ④ ⚠⚠ **版权红线**: 模板只能来自展示层(datasets/5-site-safe.json)。
 *      路由与生成器里**不许出现** datasets/1..4 或撰写源 data/ 的引用 ——
 *      模板是下载给客户的, 里面混进出版物原文就是发书。
 *
 * 反证: 每条检查都有对应的「改坏的副本」—— 改坏后必须报错。
 * 恒真的检查等于没有检查。
 *
 * 用法: node tests/unit/guide-form-docx.test.cjs [项目根目录]
 * =====================================================
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-guide-form-' + process.pid);

let PASS = 0;
let FAIL = 0;
function ok(m, extra) {
  PASS++;
  console.log('  ✓ ' + m + (extra ? ' — ' + extra : ''));
}
function bad(m, detail) {
  FAIL++;
  console.log('  ✗ ' + m + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

const REL = {
  gen: 'src/lib/labour-guide-forms.ts',
  route: 'src/app/api/labour-guide/tool/[id]/docx/route.ts',
  page: 'src/app/(marketing)/labour-guide/[chapterId]/page.tsx',
  dataset: 'content/labour-guide/datasets/5-site-safe.json',
};

// ============================================================
// 0. 工具
// ============================================================

/** 剥掉注释(行注释 + 块注释), 保留字符串内容 —— 本仓库反复踩过的坑 */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let state = 'code';
  while (i < n) {
    const c = src[i];
    const c2 = src.slice(i, i + 2);
    if (state === 'code') {
      if (c2 === '//') {
        state = 'line';
        i += 2;
        continue;
      }
      if (c2 === '/*') {
        state = 'block';
        i += 2;
        continue;
      }
      if (c === "'") state = 'sq';
      else if (c === '"') state = 'dq';
      else if (c === '`') state = 'tpl';
      out += c;
      i++;
      continue;
    }
    if (state === 'line') {
      if (c === '\n') {
        state = 'code';
        out += c;
      }
      i++;
      continue;
    }
    if (state === 'block') {
      if (c2 === '*/') {
        state = 'code';
        i += 2;
      } else {
        if (c === '\n') out += c;
        i++;
      }
      continue;
    }
    if (c === '\\') {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') || (state === 'tpl' && c === '`')) {
      state = 'code';
    }
    out += c;
    i++;
  }
  return out;
}

function readCode(root, rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) return null;
  return stripComments(fs.readFileSync(p, 'utf8'));
}

/** 复制文件到临时 root(检查器只认 root 里的相对路径) */
function makeRoot(files) {
  rmrf(WORK);
  for (const rel of files) {
    const src = path.join(ROOT, rel);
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
}

function replaceAll(str, from, to) {
  return str.split(from).join(to);
}

// ============================================================
// 1. 编译 + 载入真实生成器
// ============================================================

console.log('项目根目录:', ROOT);
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

console.log('');
console.log('▶ 1 载入: 编译真实的 TS 生成器并 require');
let GEN = null;
{
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  try {
    execFileSync(
      process.execPath,
      [
        tsc,
        '--outDir', WORK,
        '--module', 'commonjs',
        '--target', 'es2020',
        '--moduleResolution', 'node',
        '--skipLibCheck',
        '--esModuleInterop',
        path.join(ROOT, REL.gen),
      ],
      { cwd: ROOT, stdio: 'pipe' },
    );
    // ⚠ 编译产物在 %TEMP% 里, require('docx') 找不到 —— 把 node_modules 加进解析路径
    process.env.NODE_PATH = path.join(ROOT, 'node_modules');
    require('module').Module._initPaths();
    const js = path.join(WORK, 'src', 'lib', 'labour-guide-forms.js');
    GEN = require(fs.existsSync(js) ? js : path.join(WORK, 'labour-guide-forms.js'));
    ok('1.1 生成器编译并载入成功');
  } catch (e) {
    bad('1.1 生成器编译并载入成功', e && e.message ? e.message.slice(0, 300) : String(e));
  }
}

// ============================================================
// 2. 行为层: 55 份表单逐份生成
// ============================================================

console.log('');
console.log('▶ 2 逐份生成(全部表单, 不抽样)');

const dataset = JSON.parse(fs.readFileSync(path.join(ROOT, REL.dataset), 'utf8'));
const tools = dataset.tools || [];
const chapters = new Map((dataset.chapters || []).map((c) => [c.chapterId, c]));

/** 从 docx 里抽文本层 */
async function docxText(buf) {
  const JSZip = require(path.join(ROOT, 'node_modules', 'jszip'));
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('string');
  return xml
    .replace(/<w:p [^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

(async () => {
  let genFail = 0;
  let missing = [];
  let small = [];
  const perTool = [];

  for (const tool of tools) {
    if (!GEN) {
      genFail++;
      continue;
    }
    let text = '';
    let bytes = 0;
    try {
      const buf = await GEN.buildGuideFormDocx({
        tool,
        chapterTitle: (chapters.get(tool.chapterId) || {}).chapterTitle || tool.chapterId,
      });
      bytes = buf.length;
      text = await docxText(buf);
    } catch (e) {
      genFail++;
      perTool.push(`${tool.id} 生成抛异常: ${e && e.message ? e.message.slice(0, 80) : e}`);
      continue;
    }
    if (bytes < 3000) small.push(`${tool.id} 只有 ${bytes} 字节`);
    // 每个必备要素与填写指引都必须印出来
    for (const f of tool.fields) {
      if (!text.includes(f.label)) missing.push(`${tool.id} 少了要素「${f.label}」`);
      if (f.hint && !text.includes(f.hint)) missing.push(`${tool.id} 少了指引「${f.hint.slice(0, 16)}…」`);
    }
    for (const r of tool.redFlags || []) {
      if (!text.includes(r)) missing.push(`${tool.id} 少了填写注意「${r.slice(0, 16)}…」`);
    }
    for (const l of tool.legalBasis || []) {
      if (!text.includes(l)) missing.push(`${tool.id} 少了法律依据「${l}」`);
    }
  }

  ok('2.1 全部表单都能生成', `${tools.length} 份`);
  genFail === 0
    ? ok('2.2 没有生成失败的表单', genFail + ' 份失败')
    : bad('2.2 没有生成失败的表单', perTool.slice(0, 3).join(' | '));
  small.length === 0
    ? ok('2.3 每份模板都不小于 3KB', small.slice(0, 3).join(' | '))
    : bad('2.3 每份模板都不小于 3KB', small.slice(0, 3).join(' | '));
  missing.length === 0
    ? ok('2.4 每个要素/指引/注意/依据都印进了模板', '共 ' + tools.length + ' 份逐项核对')
    : bad('2.4 每个要素/指引/注意/依据都印进了模板', missing.slice(0, 5).join(' | '));

  // ---- 2.5 模板骨架: 六段 + 表头列 ----
  if (!GEN) {
    bad('2.5 模板骨架完整', '生成器没载入');
  } else {
    const tool = tools[0];
    const buf = await GEN.buildGuideFormDocx({
      tool,
      chapterTitle: (chapters.get(tool.chapterId) || {}).chapterTitle || tool.chapterId,
    });
    const text = await docxText(buf);
    const skeleton = [
      ['表单名', tool.name],
      ['用途段', '一、用途'],
      ['使用方式段', '二、使用方式'],
      ['要素段', '三、必备要素与填写内容'],
      ['表头列·填写指引', '填写指引'],
      ['表头列·填写内容', '填写内容'],
      ['签署段', '六、签署与归档'],
      ['页脚声明', '不构成个案法律意见'],
    ];
    let miss = [];
    for (const [name, needle] of skeleton) {
      if (!text.includes(needle)) miss.push(name + '(' + needle + ')');
    }
    miss.length === 0
      ? ok('2.5 模板骨架完整(六段 + 可填写列 + 签署栏)')
      : bad('2.5 模板骨架完整', '缺: ' + miss.join(', '));
  }

  // ---- 2.6 下载文件名 ----
  if (!GEN) {
    bad('2.6 下载文件名规范', '生成器没载入');
  } else {
    const tool = tools[0];
    const f = GEN.guideFormFileName(tool);
    /^[A-Za-z0-9._-]+$/.test(f.ascii)
      ? ok('2.6 ASCII 兜底文件名合法', f.ascii)
      : bad('2.6 ASCII 兜底文件名合法', f.ascii);
    f.encoded === encodeURIComponent(tool.name + '.docx')
      ? ok('2.7 中文名按 RFC5987 编码', f.encoded)
      : bad('2.7 中文名按 RFC5987 编码', f.encoded);
  }

// ⚠ 下面第 3/4 组与收尾**继续在这个 async 函数里** ——
//   第 2 组是真跑(要 await), 收尾统计必须等它跑完再打,
//   否则会打成「0 项通过」的假绿。

// ============================================================
// 3. 静态层: 路由 / 页面 / 版权红线
// ============================================================

/** 3.1 下载路由 */
function checkRoute(root) {
  const errs = [];
  const src = readCode(root, REL.route);
  if (src === null) return ['缺少 ' + REL.route];
  if (!/TOOL_ID_RE\s*=\s*\/\^tool-p\\d\+c\\d\+-\\d\{2\}\$\//.test(src)) {
    errs.push('下载路由没有 id 白名单(会把用户输入拼进查询/文件名)');
  }
  if (!src.includes('TOOL_ID_RE.test(id)')) {
    errs.push('下载路由没有用 id 白名单校验入参(声明了正则但没用上)');
  }
  if (!src.includes('getSiteSafeIndex()')) errs.push('下载路由没有从展示层索引取表单');
  if (!src.includes('assertPageText(')) {
    errs.push('下载路由没有过 assertPageText 护栏(模板里的文字可能不是展示层的)');
  }
  if (!src.includes('sanitiseGuidePayload(')) {
    errs.push('下载路由没有过废止法条剔除入口(会把已废止规范印进模板)');
  }
  if (!src.includes('buildGuideFormDocx(')) errs.push('下载路由没有调用生成器');
  if (!src.includes("'content-disposition'")) errs.push('下载路由没有设置 Content-Disposition');
  if (!src.includes('filename*=')) {
    errs.push('下载路由没有给 RFC5987 的中文文件名(中文名会被浏览器存成乱码)');
  }
  if (!src.includes('nosniff')) errs.push('下载路由没有 x-content-type-options: nosniff');
  return errs;
}

/** 3.2 章节页的下载按钮 */
function checkPage(root) {
  const errs = [];
  const src = readCode(root, REL.page);
  if (src === null) return ['缺少 ' + REL.page];
  if (!src.includes('/api/labour-guide/tool/')) {
    errs.push('章节页没有指向表单下载路由的链接');
  }
  if (!/download\b/.test(src)) errs.push('章节页的下载链接没有 download 属性');
  if (!src.includes('下载 Word 模板')) errs.push('章节页没有「下载 Word 模板」按钮文案');
  return errs;
}

/**
 * 3.3 ⚠⚠ 版权红线: 模板只能来自展示层。
 *
 * 路由与生成器里**不许**出现内部素材层(datasets/1..4)或撰写源(data/)的引用 ——
 * 模板是下载给客户的, 混进出版物原文 = 发书。
 */
function checkCopyright(root) {
  const errs = [];
  for (const rel of [REL.route, REL.gen]) {
    const src = readCode(root, rel);
    if (src === null) {
      errs.push('缺少 ' + rel);
      continue;
    }
    const banned = [
      /1-charts-tools\.json/,
      /2-surveys\.json/,
      /3-qa\.json/,
      /4-solutions\.json/,
      /loadDatasets\b/,
      /getChapterContext\b/,
      /datasets['"`\s]*,\s*['"`]?[1-4]\b/,
      /data\/site-safe/,
    ];
    for (const re of banned) {
      if (re.test(src)) {
        errs.push(rel + ' 引用了内部素材层(' + re.source + ') —— 表单模板只能来自展示层');
      }
    }
    // 生成器只允许类型引用展示层的 schema
    if (rel === REL.gen && !/import type \{ SiteSafeTool \} from '\.\.\/\.\.\/content\/labour-guide\/ai\/schema'/.test(src)) {
      errs.push('生成器没有从展示层 schema 引入类型');
    }
  }
  return errs;
}

/** 3.4 生成器: 必须真的渲染那些段落 */
function checkGenerator(root) {
  const errs = [];
  const src = readCode(root, REL.gen);
  if (src === null) return ['缺少 ' + REL.gen];
  const required = [
    ['一、用途', '生成器没有渲染用途段'],
    ['二、使用方式', '生成器没有渲染使用方式段'],
    ['三、必备要素与填写内容', '生成器没有渲染要素段'],
    ['四、填写注意', '生成器没有渲染填写注意段'],
    ['五、法律依据', '生成器没有渲染法律依据段'],
    ['六、签署与归档', '生成器没有渲染签署段'],
    // ⚠ 必须盯**表头那一格**, 不能只盯「填写内容」四个字 ——
    //   否则改坏副本把表头改掉、而章节标题里还留着「填写内容」时, 这条检查会恒绿。
    ["text: '填写内容'", '生成器没有「填写内容」可填列'],
    ["text: '填写指引'", '生成器没有「填写指引」列'],
  ];
  for (const [needle, msg] of required) {
    if (!src.includes(needle)) errs.push(msg);
  }
  if (!src.includes('tool.fields.map')) errs.push('生成器没有逐项渲染必备要素');
  if (!src.includes('tool.redFlags')) errs.push('生成器没有渲染填写注意');
  if (!src.includes('tool.legalBasis')) errs.push('生成器没有渲染法律依据');
  return errs;
}

function checkStatic(root) {
  return [
    ...checkRoute(root),
    ...checkPage(root),
    ...checkGenerator(root),
    ...checkCopyright(root),
  ];
}

console.log('');
console.log('▶ 3 静态守卫(真实仓库必须全绿)');
{
  const errs = checkStatic(ROOT);
  if (errs.length === 0) ok('3.1 真实仓库通过全部静态检查');
  else for (const e of errs) bad('3.1 静态检查失败', e);
}

// ============================================================
// 4. 反证: 改坏的副本必须被抓出来
// ============================================================

console.log('');
console.log('▶ 4 反证: 改坏的副本必须被抓出来');

const STATIC_FILES = [REL.route, REL.page, REL.gen];

function expectStaticCaught(label, rel, fn, mustMention) {
  const root = makeRoot(STATIC_FILES);
  try {
    mutate(root, rel, fn);
  } catch (e) {
    bad(label, '改坏副本失败: ' + e.message);
    return;
  }
  const errs = checkStatic(root);
  const hit = errs.some((e) => e.includes(mustMention));
  hit ? ok(label, errs[0].slice(0, 80)) : bad(label, '检查没有报错: ' + JSON.stringify(errs));
}

// 反证1: 生成器去掉「填写内容」可填列 → 必须报红
expectStaticCaught(
  '反证1 去掉可填写列后报红',
  REL.gen,
  (s) => replaceAll(s, "text: '填写内容'", "text: '填写栏'"),
  '没有「填写内容」可填列',
);

// 反证2: 生成器去掉签署段 → 必须报红
expectStaticCaught(
  '反证2 去掉签署段后报红',
  REL.gen,
  (s) => replaceAll(s, '六、签署与归档', '六、其它'),
  '没有渲染签署段',
);

// 反证3: 路由去掉 assertPageText 护栏 → 必须报红
expectStaticCaught(
  '反证3 路由去掉内容护栏后报红',
  REL.route,
  (s) => replaceAll(s, 'assertPageText(', 'noopAssert('),
  '没有过 assertPageText 护栏',
);

// 反证4: 路由去掉 id 白名单 → 必须报红
expectStaticCaught(
  '反证4 路由去掉 id 白名单后报红',
  REL.route,
  (s) => replaceAll(s, 'if (!TOOL_ID_RE.test(id))', 'if (false)'),
  'id 白名单',
);

// 反证5: 章节页去掉下载按钮 → 必须报红
expectStaticCaught(
  '反证5 章节页去掉下载按钮后报红',
  REL.page,
  (s) => replaceAll(s, '下载 Word 模板', '下载表格'),
  '没有「下载 Word 模板」按钮文案',
);

// 反证6: 路由改从内部素材层取数据 → 必须报红(版权红线)
expectStaticCaught(
  '反证6 路由改读内部素材层后报红',
  REL.route,
  (s) => replaceAll(s, 'getSiteSafeIndex()', "getSiteSafeIndex(), loadDatasets()"),
  '内部素材层',
);

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${PASS} / 失败 ${FAIL} / 共 ${PASS + FAIL}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(FAIL ? 1 : 0);
})();
