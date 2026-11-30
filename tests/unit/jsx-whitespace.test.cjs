#!/usr/bin/env node
// =====================================================
// JSX 空白子节点守卫 (2026-11-27)
// =====================================================
// 守什么:
//   react-pdf 有一条硬规则: **字符串子节点只能出现在 <Text> 里**。
//   <View> / <Page> / <Document> 下出现裸字符串 → 渲染时告警
//   `Invalid '        ' string child outside <Text> component`。
//
//   怎么产生的: JSX 注释写成 `{/* 说明 */}        <View` ——
//   注释和下一个标签**挤在同一行**, 中间那 8 个空格就成了
//   **纯空白 JSXText**(不含换行 → 编译器**不删**它),
//   于是它变成 <Page> 的直接 string child。
//   ⚠ 换行版本 `{/* 说明 */}\n        <View` **不会**有问题 ——
//   含换行的纯空白 JSXText 会被编译器整段丢弃。所以问题只出在「同一行」。
//
//   为什么值得单独守: 2026-11-27 之前一直以为这条告警是
//   「项目符号 ■ 后有多余空格」—— **猜错了**。
//   真正修法是补一个换行, 而不是去动 bullet 样式。
//   **告警原文必须抓下来看, 不能凭印象猜**(同 AGENTS.md 第 67 条的精神)。
//
// 三组检查:
//   1. 静态: 扫 src/**/*.tsx, 找「JSX 注释后面同一行还有标签/标识符」的写法
//   2. 真跑: 编译真实 pdf-report.tsx → 渲染一份报告 → 断言**没有**该告警
//   3. 反证: ① 静态判定在「注入同样写法的源码文本」上必须命中
//             ② 手工构造一个坏元素树 → 渲染 → 断言**必须出现**该告警
//      (第 3 组是重点: 证明这条守卫真的在看, 不是恒绿)
//
// ⚠ 反证为什么不「改坏源码再编译」: 坏副本放在别处会断掉相对 import
//   (./file-storage / ./pdf-font), 放在 src/lib/ 下又会污染仓库(可能进包)。
//   所以改成「① 纯文本层验证静态规则 ② 元素树层验证告警真的会出现」——
//   两段各自闭合, 且**不留任何残留文件**。
//
// 用法: node tests/unit/jsx-whitespace.test.cjs [编译产物目录] [项目根目录]
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT_ARG = process.argv[3] || process.argv[2] || path.join(__dirname, '..', '..');
const WORK = path.join(os.tmpdir(), 'zq-jsx-ws-test-work');

function resolveRoot() {
  for (const c of [process.argv[3], process.argv[2], ROOT_ARG, path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return ROOT_ARG;
}
const ROOT = resolveRoot();

let passed = 0;
let failed = 0;
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* ignore */ }
}

// ------------------------------------------------------------
// 判定: 「JSX 注释后面同一行还有东西」→ 空白会泄漏成非 Text 的 string child
// ------------------------------------------------------------
// ⚠ 必须是 `{/* ... */}` 这种**带花括号**的 JSX 注释 ——
//   普通 JS 块注释 `/* c */ }` 结尾没有花括号, 不能误报。
const LEAK_RE = /\{\s*\/\*[\s\S]*?\*\/\}[ \t]+(?=[<A-Za-z_$])/g;

/** 找出一行里「JSX 注释后面还有标签/标识符」的命中 */
function findLeaks(src) {
  const hits = [];
  LEAK_RE.lastIndex = 0;
  let m;
  while ((m = LEAK_RE.exec(src)) !== null) {
    const before = src.slice(0, m.index);
    const line = before.split(/\r?\n/).length;
    const tail = src.slice(m.index + m[0].length).split(/\r?\n/)[0].trim();
    hits.push({ line, snippet: tail.slice(0, 60) });
  }
  return hits;
}

/** 递归列出 src 下的 .ts / .tsx */
function listTsx(dir, out) {
  out = out || [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      listTsx(full, out);
    } else if (/\.tsx?$/.test(e.name)) {
      out.push(full);
    }
  }
  return out;
}

// ============================================================
// 1. 静态扫描
// ============================================================
console.log('▶ 1 静态: JSX 注释后面同一行还有标签/标识符');
{
  const files = listTsx(path.join(ROOT, 'src'));
  let total = 0;
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const h of findLeaks(src)) {
      total++;
      bad(
        path.relative(ROOT, f).replace(/\\/g, '/') + ':' + h.line,
        'JSX 注释后面同一行还有 `' + h.snippet + '` → 中间的空格会变成 <Page>/<View> 的 string child, react-pdf 会告警。补一个换行即可。',
      );
    }
  }
  if (total === 0) ok('src 下 ' + files.length + ' 个 ts/tsx 文件没有这种写法');
}

// ============================================================
// 2. 真跑: 编译真实 pdf-report.tsx 并渲染, 断言没有空白子节点告警
// ============================================================
console.log('▶ 2 真跑: 编译真实 pdf-report.tsx 并渲染, 断言没有空白子节点告警');

const REPORT_SRC = path.join(ROOT, 'src', 'lib', 'pdf-report.tsx');

function compile(srcFile, outDir) {
  rmrf(outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir', outDir,
      '--module', 'commonjs',
      '--target', 'es2020',
      '--moduleResolution', 'node',
      '--jsx', 'react-jsx',
      '--skipLibCheck',
      '--esModuleInterop',
      srcFile,
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  return outDir;
}

/** 渲染真实报告, 返回 { warns, bytes, error } */
function renderRealReport(outDir) {
  const runner = path.join(WORK, 'runner-real.cjs');
  fs.writeFileSync(runner, `
const path = require('path');
const outDir = process.argv[2];
const projRoot = process.argv[3];
// ⚠ cwd 决定 assets/fonts/ 的相对路径 → 必须切到项目根
process.chdir(projRoot);

const captured = [];
for (const lvl of ['warn', 'error']) {
  const orig = console[lvl].bind(console);
  console[lvl] = (...a) => {
    captured.push(a.map((x) => (x && x.message) ? x.message : String(x)).join(' '));
    orig(...a);
  };
}

const { generateReportPdf } = require(path.join(outDir, 'pdf-report.js'));

(async () => {
  const buf = await generateReportPdf({
    title: '劳动用工 · 高管摘要',
    subtitle: '——基于《行业分析方法论》量化呈现',
    companyName: '某某科技有限公司',
    moduleName: '劳动用工',
    rating: 'RED',
    generatedAt: new Date('2026-08-28T00:00:00Z'),
    totals: {
      totalImpactCents: 65970842,
      revenueImpactPct: 0.0731,
      profitImpactPct: 0.412,
      high: 54, mid: 24, low: 1, quantified: true,
    },
    sections: [],
    summaryBullets: [
      '本报告共识别 54 项高风险 / 24 项中风险 / 1 项低风险事项。',
      '按《行业分析方法论》折算, 年化现金流损失约 ¥659,708, 占公司年度净利润约 41.20%。',
    ],
    aiAdvice: '建议优先处理未签书面劳动合同与违法解除两项。',
    detailNotice: {
      title: '明细数据缺失',
      body: '说明: 本报告的逐项审核明细已缺失。文件仅包含生成于 2026-08-28 的汇总结论, 不含逐项审核记录, 不可作为逐项整改依据。',
    },
  });
  console.log('__WARNINGS__' + JSON.stringify(captured));
  console.log('__BYTES__' + buf.length);
})().catch((e) => {
  console.log('__ERROR__' + ((e && e.message) ? e.message : String(e)));
  process.exit(1);
});
`, 'utf8');

  return runNode(runner, outDir);
}

/** 渲染一个「手工构造的坏元素树」, 用来证明 react-pdf 真的会报这个告警 */
function renderBadTree() {
  const runner = path.join(WORK, 'runner-bad.cjs');
  fs.writeFileSync(runner, `
const { jsx, jsxs } = require('react/jsx-runtime');
const { Document, Page, View, Text, renderToBuffer } = require('@react-pdf/renderer');

const captured = [];
for (const lvl of ['warn', 'error']) {
  const orig = console[lvl].bind(console);
  console[lvl] = (...a) => {
    captured.push(a.map((x) => (x && x.message) ? x.message : String(x)).join(' '));
    orig(...a);
  };
}

// ⚠ 这就是源码里「{/* 注释 */}        <Text>」编译出来的结构:
//   「        」这个纯空白字符串是 <View> 的**直接** string child, 不是 <Text> 的
const tree = jsx(Document, {
  children: jsxs(Page, {
    children: jsxs(View, {
      children: ['        ', jsx(Text, { children: '测试' })],
    }),
  }),
});

(async () => {
  const buf = await renderToBuffer(tree);
  console.log('__WARNINGS__' + JSON.stringify(captured));
  console.log('__BYTES__' + buf.length);
})().catch((e) => {
  console.log('__ERROR__' + ((e && e.message) ? e.message : String(e)));
  process.exit(1);
});
`, 'utf8');

  return runNode(runner);
}

function runNode(runner, outDir) {
  const args = ['--experimental-require-module', runner];
  if (outDir) args.push(outDir, ROOT);
  let stdout = '';
  try {
    stdout = execFileSync(process.execPath, args, {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    stdout = (e.stdout || '') + (e.stderr || '');
  }
  const m = stdout.match(/__WARNINGS__(.*)/);
  const b = stdout.match(/__BYTES__(\d+)/);
  const err = stdout.match(/__ERROR__(.*)/);
  return {
    warns: m ? JSON.parse(m[1]) : [],
    bytes: b ? Number(b[1]) : 0,
    error: err ? err[1].trim() : null,
    raw: stdout,
  };
}

const BLANK_RE = /Invalid\s+.*string child outside <Text>/;
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

try {
  const outDir = compile(REPORT_SRC, path.join(WORK, 'compile-good'));
  const good = renderRealReport(outDir);
  if (good.error) {
    bad('渲染失败', good.error);
  } else {
    const leaked = good.warns.filter((w) => BLANK_RE.test(w));
    if (leaked.length > 0) {
      bad('真实渲染出现空白子节点告警', leaked[0].slice(0, 160));
    } else if (good.bytes <= 0) {
      bad('渲染出来的 PDF 是空的', 'bytes=' + good.bytes);
    } else {
      ok('真实渲染无空白子节点告警', 'PDF ' + good.bytes + ' 字节, 另有 ' + good.warns.length + ' 条其它输出');
    }
  }
} catch (e) {
  bad('编译/渲染抛异常', (e && e.message ? e.message : String(e)).slice(0, 200));
}

// ============================================================
// 3. 反证
// ============================================================
console.log('▶ 3 反证: 静态规则必须能抓到坏写法, 且该写法必须真的产生告警');

{
  // 3a. 静态判定在「注入了同样写法的源码文本」上必须命中
  const src = fs.readFileSync(REPORT_SRC, 'utf8');
  const anchor = /\{\/\*([\s\S]*?)\*\/\}\n(\s*)<Text/.exec(src);
  if (!anchor) {
    bad('找不到可注入的锚点', 'pdf-report.tsx 里没有「JSX 注释 + 换行 + <Text」的样本');
  } else {
    const broken = src.replace(
      anchor[0],
      '{/*' + anchor[1] + '*/}        ' + anchor[2] + '<Text',
    );
    const staticHits = findLeaks(broken);
    if (staticHits.length === 0) {
      bad('静态判定在坏副本上没命中', '守卫第 1 组可能已经失效(恒绿)');
    } else {
      ok('静态判定在坏副本上命中', '坏副本第 ' + staticHits[0].line + ' 行: ' + staticHits[0].snippet);
    }
  }

  // 3b. 同样的结构必须真的让 react-pdf 报出告警
  try {
    const r = renderBadTree();
    if (r.error) {
      bad('坏元素树渲染抛异常', r.error);
    } else {
      const leaked = r.warns.filter((w) => BLANK_RE.test(w));
      if (leaked.length === 0) {
        bad('坏元素树渲染后没有出现告警', '说明 react-pdf 不报这个 → 守卫第 2 组是恒绿的');
      } else {
        ok('坏元素树确实报出告警', leaked[0].slice(0, 100));
      }
    }
  } catch (e) {
    bad('坏元素树渲染抛异常', (e && e.message ? e.message : String(e)).slice(0, 200));
  }
}

console.log('');
console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
process.exit(failed === 0 ? 0 : 1);
