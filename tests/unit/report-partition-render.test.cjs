#!/usr/bin/env node
// =====================================================
// 报告分区 · 真实渲染守卫 (2026-11-27)
// =====================================================
// 守什么:
//   「行业专属风险 / 通用合规清单」这个分区, 光有静态接线断言不够 ——
//   接线断言只证明「代码里提到了 blockTitle」, 不证明**它真的被印出来**。
//   这条守卫**真跑** PDF 与 DOCX 的生成器, 断言:
//   1. PDF 渲染**没有** react-pdf 告警(空白子节点之类)
//   2. PDF 带区块标题时**比不带的大**(区块标题真的多印了内容)
//   3. PDF 里**确实出现了区块标题那一行文字**
//      ⚠ 这里用 **ASCII 哨兵**, 不是中文 —— 见下面的「为什么不能用中文」
//   4. DOCX 的 word/document.xml 里**含**两个中文区块标题(用 jszip 解包, 不依赖外部 unzip)
//   5. 反证: 把 blockTitle 去掉后, DOCX 里就**不该**再有区块标题
//      (证明第 4 条不是恒绿)
//
// ⚠⚠⚠ 为什么 PDF 不能直接用中文断言:
//   react-pdf 把中文写进**子集字体**里, 且不带 ToUnicode CMap ——
//   pdftotext 抽出来的中文全是替换符(实测: 数字、ASCII 正常, 中文全乱)。
//   所以:
//   · PDF 这一侧用 **ASCII 哨兵**(BLOCK_ALPHA / BLOCK_BETA)做文本断言,
//     证明「blockTitle 那一行确实被渲染成文字了」—— 这才是要验的东西;
//   · 中文文案本身在 **DOCX 那一侧**断言(Word 的 document.xml 是明文 UTF-8)。
//   两边合起来覆盖了「中文标题确实在文档里」+「PDF 确实渲染了标题行」。
//
// ⚠ 为什么 DOCX 用 jszip 而不是 unzip 命令:
//   unzip 在 Git bash 里有, 但 Windows 上不一定在 PATH 里, 路径还不稳。
//   jszip 是仓库自己的依赖(财务导出在用), 直接 require 就行。
//
// 用法: node tests/unit/report-partition-render.test.cjs [项目根目录]
// =====================================================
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
const WORK = path.join(os.tmpdir(), 'zq-report-partition-' + process.pid);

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
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------
// 找 pdftotext —— 找不到就降级, 但要**明说**
// ⚠ pdftotext 的 -v 返回 99(非 0), 不能靠退出码判断有没有
// ------------------------------------------------------------
function findPdftotext() {
  const candidates = [
    process.env.PDFTOTEXT,
    'C:/Program Files/Git/mingw64/bin/pdftotext.exe',
    'C:/Program Files/Git/usr/bin/pdftotext.exe',
    'pdftotext',
  ].filter(Boolean);
  for (const c of candidates) {
    if (/[\\/]/.test(c)) {
      if (fs.existsSync(c)) return c;
      continue;
    }
    try {
      const out = execFileSync(c, ['-v'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      if (/pdftotext/i.test(out)) return c;
    } catch (e) {
      const s = String((e && e.stdout) || '') + String((e && e.stderr) || '');
      if (/pdftotext/i.test(s)) return c;
    }
  }
  return null;
}

rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

// ============================================================
// 1. 编译真实的渲染器 + 分区函数
// ============================================================
console.log('▶ 1 编译: pdf-report.tsx / doc-generator.ts / industry-scope.ts');
const OUT = path.join(WORK, 'out');
let scopeMod = null;
try {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir',
      OUT,
      '--rootDir',
      path.join(ROOT, 'src'),
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--moduleResolution',
      'node',
      '--jsx',
      'react-jsx',
      '--skipLibCheck',
      '--esModuleInterop',
      path.join(ROOT, 'src', 'lib', 'pdf-report.tsx'),
      path.join(ROOT, 'src', 'lib', 'doc-generator.ts'),
      path.join(ROOT, 'src', 'lib', 'industry-scope.ts'),
      path.join(ROOT, 'src', 'lib', 'industry-codes.ts'),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  // ⚠ 只在**父进程**里载入 industry-scope —— 它没有外部依赖。
  //   pdf-report / doc-generator 依赖 react/jsx-runtime 与 docx,
  //   而编译产物在临时目录里, 裸模块名解析不到(必须靠子进程的 NODE_PATH)。
  //   所以它们一律放到子进程里渲染 —— 这也是 jsx-whitespace 守卫的做法。
  scopeMod = require(path.join(OUT, 'lib', 'industry-scope.js'));
  ok('编译并载入 industry-scope(渲染器在子进程里跑)');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}

if (!scopeMod) {
  console.log('');
  console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
  rmrf(WORK);
  process.exit(1);
}

// ------------------------------------------------------------
// 合成数据 —— 走**真实**的 buildReportSections
// ------------------------------------------------------------
const ROWS = [
  { chapter: '13', chapterTitle: '餐饮门店专属 · 用工形态与身份认定', orderIndex: 1, industryScope: 'catering', title: '钟点工/兼职/实习生的用工形式认定' },
  { chapter: '13', chapterTitle: '餐饮门店专属 · 用工形态与身份认定', orderIndex: 2, industryScope: 'catering', title: '灵活用工平台人员的现场管理与责任边界' },
  { chapter: '14', chapterTitle: '餐饮门店专属 · 排班工时与加班计薪', orderIndex: 1, industryScope: 'catering', title: '营业时段跨越标准工时时的加班认定与审批' },
  { chapter: '1', chapterTitle: '招聘与入职', orderIndex: 1, industryScope: '', title: '用工主体资格与设立登记' },
  { chapter: '2', chapterTitle: '劳动合同订立', orderIndex: 1, industryScope: '', title: '书面劳动合同的订立时限' },
];

// ASCII 哨兵 —— PDF 文本抽取只认它(中文被子集字体吃掉了)
const SENTINEL_A = 'ZZBLOCKALPHAZZ';
const SENTINEL_B = 'ZZBLOCKBETAZZ';

function buildSections(industryLabel) {
  return scopeMod.buildReportSections(ROWS, industryLabel).map((g) => ({
    chapterTitle: g.chapterTitle,
    blockTitle: g.blockTitle,
    items: g.rows.map((r) => ({
      chapter: r.chapter,
      chapterTitle: r.chapterTitle,
      title: r.title,
      riskLevel: 'HIGH',
      keyPoints: '合成测试数据',
      legalBasis: '《劳动合同法》',
      answer: '合规',
      impactCents: 0,
    })),
  }));
}

// ============================================================
// 2. 子进程: 真渲染 PDF(三种) + DOCX(两种)
// ============================================================
console.log('▶ 2 真跑渲染: PDF 三份(中文区块 / 无区块 / ASCII 哨兵) + DOCX 两份');

const runner = path.join(WORK, 'runner.cjs');
fs.writeFileSync(
  runner,
  `
const path = require('path');
const fs = require('fs');
const outDir = process.argv[2];
const projRoot = process.argv[3];
const workDir = process.argv[4];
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

const { generateReportPdf } = require(path.join(outDir, 'lib', 'pdf-report.js'));
const { generateSummaryDocx } = require(path.join(outDir, 'lib', 'doc-generator.js'));
const scope = require(path.join(outDir, 'lib', 'industry-scope.js'));

const ROWS = ${JSON.stringify(ROWS)};
const SENTINEL_A = ${JSON.stringify(SENTINEL_A)};
const SENTINEL_B = ${JSON.stringify(SENTINEL_B)};

function buildSections(label) {
  return scope.buildReportSections(ROWS, label).map((g) => ({
    chapterTitle: g.chapterTitle,
    blockTitle: g.blockTitle,
    items: g.rows.map((r) => ({
      chapter: r.chapter, chapterTitle: r.chapterTitle, title: r.title,
      riskLevel: 'HIGH', keyPoints: '合成测试数据', legalBasis: '《劳动合同法》',
      answer: '合规', impactCents: 0,
    })),
  }));
}

function baseInput(sections) {
  return {
    title: '劳动用工 · 高管摘要',
    subtitle: '——基于《行业分析方法论》量化呈现',
    companyName: '某某餐饮管理有限公司',
    moduleName: '劳动用工',
    rating: 'YELLOW',
    generatedAt: new Date('2026-11-27T00:00:00Z'),
    totals: {
      totalImpactCents: 12340000, revenueImpactPct: 0.0247, profitImpactPct: 0.3085,
      high: 5, mid: 0, low: 0, quantified: true,
    },
    sections,
    summaryBullets: ['本报告共识别 5 项高风险 / 0 项中风险 / 0 项低风险事项。'],
  };
}

/** 把 blockTitle 换成 ASCII 哨兵(第一块 / 第二块) */
function withSentinels(sections) {
  let n = 0;
  return sections.map((s) => {
    if (!s.blockTitle) return s;
    n++;
    return { chapterTitle: s.chapterTitle, blockTitle: n === 1 ? SENTINEL_A : SENTINEL_B, items: s.items };
  });
}

function stripBlocks(sections) {
  return sections.map((s) => ({ chapterTitle: s.chapterTitle, items: s.items }));
}

(async () => {
  const zh = buildSections('餐饮门店');
  const withBlock = await generateReportPdf(baseInput(zh));
  fs.writeFileSync(path.join(workDir, 'with-block.pdf'), withBlock);
  const noBlock = await generateReportPdf(baseInput(stripBlocks(zh)));
  fs.writeFileSync(path.join(workDir, 'no-block.pdf'), noBlock);
  const sentinel = await generateReportPdf(baseInput(withSentinels(zh)));
  fs.writeFileSync(path.join(workDir, 'sentinel.pdf'), sentinel);

  const docxBuf = await generateSummaryDocx(baseInput(zh));
  fs.writeFileSync(path.join(workDir, 'report.docx'), docxBuf);
  const docxNoBlock = await generateSummaryDocx(baseInput(stripBlocks(zh)));
  fs.writeFileSync(path.join(workDir, 'report-noblock.docx'), docxNoBlock);

  console.log('__WARNINGS__' + JSON.stringify(captured));
  console.log('__BYTES__' + JSON.stringify({
    withBlock: withBlock.length, noBlock: noBlock.length, sentinel: sentinel.length,
    docx: docxBuf.length, docxNoBlock: docxNoBlock.length,
  }));
  console.log('__BLOCKS__' + JSON.stringify(zh.map((s) => s.blockTitle || null)));
})().catch((e) => {
  console.log('__ERROR__' + ((e && e.message) ? e.message : String(e)));
  process.exit(1);
});
`,
  'utf8',
);

let pdfWarn = [];
let bytes = null;
let blockTitles = null;
let renderError = null;
try {
  const stdout = execFileSync(
    process.execPath,
    ['--experimental-require-module', runner, OUT, ROOT, WORK],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') },
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const w = stdout.match(/__WARNINGS__(.*)/);
  const b = stdout.match(/__BYTES__(.*)/);
  const e = stdout.match(/__ERROR__(.*)/);
  const bl = stdout.match(/__BLOCKS__(.*)/);
  pdfWarn = w ? JSON.parse(w[1]) : [];
  bytes = b ? JSON.parse(b[1]) : null;
  blockTitles = bl ? JSON.parse(bl[1]) : null;
  renderError = e ? e[1].trim() : null;
} catch (err) {
  renderError = (err.stdout || '') + (err.stderr || '') || String(err);
}

if (renderError) {
  bad('渲染抛异常', String(renderError).slice(0, 300));
} else {
  const BLANK_RE = /Invalid\s+.*string child outside <Text>/;
  const leaked = pdfWarn.filter((w) => BLANK_RE.test(w));
  if (leaked.length === 0) {
    ok('PDF 渲染无空白子节点告警', '另有 ' + pdfWarn.length + ' 条其它输出');
  } else {
    bad('PDF 出现空白子节点告警', leaked[0].slice(0, 160));
  }

  if (bytes && bytes.withBlock > bytes.noBlock) {
    ok(
      'PDF 带区块标题时比不带的大',
      bytes.withBlock + ' > ' + bytes.noBlock + ' 字节 (+' + (bytes.withBlock - bytes.noBlock) + ')',
    );
  } else {
    bad('PDF 区块标题没有产生任何内容', JSON.stringify(bytes));
  }

  // 分组函数给的两个区块标题
  if (blockTitles && blockTitles.filter(Boolean).length === 2) {
    ok('分组函数给出两个区块标题', blockTitles.filter(Boolean).join(' | '));
  } else {
    bad('区块标题不是两个', JSON.stringify(blockTitles));
  }
}

// ============================================================
// 3. PDF 文本抽取: ASCII 哨兵必须出现在正文里
// ============================================================
console.log('▶ 3 PDF 文本: ASCII 哨兵必须出现在正文里(证明标题行真被渲染)');
const pdftotext = findPdftotext();
if (!pdftotext) {
  console.log('  ! 没找到 pdftotext —— 降级: 只断言字节差(上面已断言), 不做文本比对');
} else {
  try {
    const txt = execFileSync(pdftotext, [path.join(WORK, 'sentinel.pdf'), '-'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
    });
    const a = txt.includes(SENTINEL_A);
    const b = txt.includes(SENTINEL_B);
    if (a && b) {
      ok('PDF 正文里两个区块标题行都在', SENTINEL_A + ' + ' + SENTINEL_B);
    } else {
      bad('PDF 正文里缺区块标题行', SENTINEL_A + '=' + a + ' ' + SENTINEL_B + '=' + b);
    }
    // 反证: 不带区块的那一份, 不能有哨兵
    const txtNo = execFileSync(pdftotext, [path.join(WORK, 'no-block.pdf'), '-'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
    });
    if (!txtNo.includes(SENTINEL_A) && !txtNo.includes(SENTINEL_B)) {
      ok('反证: 不带区块的 PDF 里确实没有哨兵');
    } else {
      bad('反证失效', '不带区块的 PDF 里也有哨兵 → 第 3 组判定可能恒绿');
    }
  } catch (e) {
    bad('pdftotext 执行失败', (e && e.message ? e.message : String(e)).slice(0, 160));
  }
}

// ============================================================
// 4. DOCX: 用 jszip 解包, 断言两个中文区块标题都在 document.xml 里
// ============================================================
console.log('▶ 4 DOCX: 解包 word/document.xml, 断言两个中文区块标题都在');
let JSZip = null;
try {
  JSZip = require(path.join(ROOT, 'node_modules', 'jszip'));
} catch {
  try {
    JSZip = require('jszip');
  } catch {
    /* 下面会判红 */
  }
}

async function docxText(file) {
  const buf = fs.readFileSync(file);
  const zip = await JSZip.loadAsync(buf);
  const f = zip.file('word/document.xml');
  if (!f) return '';
  return await f.async('string');
}

(async () => {
  if (!JSZip) {
    bad('找不到 jszip', '仓库依赖里应该有 jszip(财务导出在用)');
  } else {
    const xml = await docxText(path.join(WORK, 'report.docx'));
    const hasIndustry = xml.includes('本行业专属风险');
    const hasGeneral = xml.includes('通用合规清单');
    if (hasIndustry && hasGeneral) {
      ok('DOCX 里两个中文区块标题都在');
    } else {
      bad('DOCX 里缺区块标题', '本行业专属风险=' + hasIndustry + ' 通用合规清单=' + hasGeneral);
    }

    // 章节标题也要在(区块标题不是把章节标题顶掉了)
    if (xml.includes('餐饮门店专属 · 用工形态与身份认定') && xml.includes('招聘与入职')) {
      ok('DOCX 里章节标题也在(没被区块标题顶掉)');
    } else {
      bad('DOCX 里章节标题丢了');
    }

    // 反证: 去掉 blockTitle 的那一份, 就不该再有区块标题
    const xmlNo = await docxText(path.join(WORK, 'report-noblock.docx'));
    if (!xmlNo.includes('本行业专属风险') && !xmlNo.includes('通用合规清单')) {
      ok('反证: 去掉 blockTitle 后 DOCX 里确实没有区块标题');
    } else {
      bad('反证失效', '去掉 blockTitle 后区块标题还在 → 第 4 组判定可能恒绿');
    }
  }

  console.log('');
  console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
  rmrf(WORK);
  process.exit(failed === 0 ? 0 : 1);
})();
