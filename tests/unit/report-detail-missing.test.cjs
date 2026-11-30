#!/usr/bin/env node
// =====================================================
// 报告明细缺失 · 单测 + 守卫 (2026-11-21)
// =====================================================
// 守什么:
//   1. 判定口径: 「有汇总、没明细」必须被认出来(missing), 而且不能把
//      「本来就没作答」误判成丢失(empty)。
//   2. 报告页: 明细不可用时**不许渲染空表**(只剩表头的表格比没有更糟),
//      必须出明确提示, 并且标明汇总数字的生成时间。
//   3. PDF/DOCX 导出: 必须带上同一份提示, 不许导出一堆空白明细章节。
//   4. 告警: 明细缺失时服务端要留日志(可 grep), 且同一个报告不重复刷屏。
//   5. 巡检脚本只读: 不许删/改/补任何数据(口径是「只提示、不动数据」)。
//
// 反证: 每条静态检查都有对应的「改坏的副本」—— 改坏后必须报错。
// 恒真的检查等于没有检查。
//
// 用法: node tests/unit/report-detail-missing.test.cjs <编译产物目录> <项目根目录>
//   (通常由 tests/run-all.sh 调用: 先 cp 到编译产物目录再跑)
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const OUT_ARG = process.argv[2] || __dirname;
const ROOT_ARG = process.argv[3] || path.join(__dirname, '..', '..');
const WORK = path.join(os.tmpdir(), 'zq-report-detail-test-work');

/**
 * 定位项目根目录与编译产物目录。
 *
 * ⚠ Git Bash 会把 POSIX 路径参数转成 Windows 路径再交给 node, 但不同终端
 *   (cmd / PowerShell / Git Bash) 的转法不完全一样 —— 所以这里不只信 argv,
 *   而是挨个试, 找到**真的存在 package.json / 编译产物 的那个目录**才算数。
 */
function resolveRoot() {
  const candidates = [process.argv[3], ROOT_ARG, path.join(__dirname, '..', '..'), process.cwd()];
  for (const c of candidates) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return process.argv[3] || ROOT_ARG;
}
function resolveOut() {
  const candidates = [process.argv[2], OUT_ARG, __dirname];
  for (const c of candidates) {
    if (c && fs.existsSync(path.join(c, 'report-detail-status.js'))) return c;
  }
  return process.argv[2] || OUT_ARG;
}
const OUT = resolveOut();
const ROOT = resolveRoot();

const REL = {
  lib: 'src/lib/report-detail-status.ts',
  page: 'src/app/(dashboard)/dashboard/report/[id]/page.tsx',
  docxRoute: 'src/app/api/reports/[id]/route.ts',
  pdfRoute: 'src/app/api/reports/[id]/pdf/route.ts',
  aiRoute: 'src/app/api/ai/report-summary/route.ts',
  pdfGen: 'src/lib/pdf-report.tsx',
  docxGen: 'src/lib/doc-generator.ts',
  inspector: 'scripts/check-report-detail.cjs',
};
const FILES = Object.values(REL);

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

/**
 * 剥掉注释再判断。
 *
 * ⚠ 这是本项目反复踩过的坑(已踩 4 次): 源码里一句注释就能让静态检查恒真。
 *   这里写状态机, 正确跳过字符串字面量里的 // 和 /*。
 */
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

/** 复制参与检查的文件到一个临时 root(检查器只认 root 里的相对路径) */
function makeRoot() {
  rmrf(WORK);
  for (const rel of FILES) {
    const src = path.join(ROOT, rel);
    const dest = path.join(WORK, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return WORK;
}

/** 在临时 root 里改坏一个文件 */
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
// 静态检查: 各自返回错误数组(空 = 通过)
// =====================================================

/** 报告页: 必须做判定、必须出提示、明细表必须是有条件的 */
function checkPage(root) {
  const errors = [];
  const src = readSrc(root, REL.page);
  if (src === null) return ['缺少 ' + REL.page];
  if (!src.includes('detectReportDetailStatus(')) errors.push('报告页没有做明细缺失判定');
  if (!src.includes('buildDetailNotice(')) errors.push('报告页没有生成明细缺失提示');
  if (!src.includes('logReportDetailMissing(')) errors.push('报告页没有留明细缺失告警');
  if (!src.includes("from '@/lib/report-detail-status'")) {
    errors.push('报告页没有从共享模块取口径(页面与导出口径必须一致)');
  }
  // ⚠ 核心: 明细不可用时不能渲染一张只有表头的表
  if (!src.includes('{detailNotice ? (')) {
    errors.push('报告页没有对「详细审核」表格做条件渲染(明细缺失时会只剩表头)');
  }
  if (!src.includes('{detailNotice && (')) {
    errors.push('报告页没有明细缺失提示横幅');
  }
  // 汇总数字的生成时间必须标出来
  if (!/summaryDate/.test(src)) errors.push('报告页没有标明汇总数字的生成时间');
  // ⚠ 明细没了, AI 就没有依据 —— 不能让用户点一下换来一段编出来的建议
  if (!src.includes('!detailMissing && (')) {
    errors.push('报告页没有在明细缺失时关掉「问 AI」入口(它手里只有几个数字, 说出来的一定是编的)');
  }
  if (!/detailMissing \|\| cachedAiAdvice/.test(src)) {
    errors.push('报告页没有在明细缺失时关掉 AI 建议卡片');
  }
  return errors;
}

/** AI 建议接口: 明细为空时必须拒绝生成 */
function checkAiRoute(root) {
  const errors = [];
  const src = readSrc(root, REL.aiRoute);
  if (src === null) return ['缺少 ' + REL.aiRoute];
  if (!src.includes('report.run.answers.length === 0')) {
    errors.push('AI 建议接口没有拦「明细为空」的报告');
  }
  if (!src.includes("code: 'detail_missing'")) {
    errors.push('AI 建议接口没有用可识别的错误码(detail_missing)');
  }
  return errors;
}

/** 导出路由(docx / pdf): 必须判定 + 必须把提示传给生成器 + 必须告警 */
function checkExportRoute(root, rel, genCall) {
  const errors = [];
  const src = readSrc(root, rel);
  if (src === null) return ['缺少 ' + rel];
  if (!src.includes('detectReportDetailStatus(')) errors.push(rel + ' 没有做明细缺失判定');
  if (!src.includes('buildDetailNotice(')) errors.push(rel + ' 没有生成明细缺失提示');
  if (!src.includes('logReportDetailMissing(')) errors.push(rel + ' 没有留明细缺失告警');
  if (!/detailNotice:/.test(src)) errors.push(rel + ' 没有把 detailNotice 传给生成器');
  if (!src.includes('{ title: detailNotice.title, body: detailNotice.body }')) {
    errors.push(rel + ' 没有把提示标题与正文传给生成器');
  }
  if (!src.includes('buildDetailNotice(detailStatus, \'export\')')) {
    errors.push(rel + ' 没有用导出口径(expect audience=export)');
  }
  if (!src.includes(genCall)) errors.push(rel + ' 没有调用 ' + genCall);
  return errors;
}

/** 两个生成器: 必须支持 detailNotice, 且明细章节在缺失时不导出空表 */
function checkGenerators(root) {
  const errors = [];
  const pdf = readSrc(root, REL.pdfGen);
  if (pdf === null) return ['缺少 ' + REL.pdfGen];
  if (!/detailNotice\?:/.test(pdf)) errors.push('PDF 生成器没有 detailNotice 入参');
  if (!pdf.includes('data.detailNotice')) errors.push('PDF 生成器没有渲染 detailNotice');
  if (!pdf.includes('data.detailNotice ? (')) {
    errors.push('PDF 生成器没有在明细缺失时跳过空白明细章节');
  }

  const docx = readSrc(root, REL.docxGen);
  if (docx === null) return ['缺少 ' + REL.docxGen];
  if (!/detailNotice\?:/.test(docx)) errors.push('DOCX 生成器没有 detailNotice 入参');
  if (!docx.includes('detailNotice.title')) errors.push('DOCX 生成器没有渲染提示标题');
  if (!docx.includes('detailNotice.body')) errors.push('DOCX 生成器没有渲染提示正文');
  if (!/detailNotice\s*\?/.test(docx)) {
    errors.push('DOCX 生成器没有在明细缺失时跳过空白明细表格');
  }
  return errors;
}

/** 文案红线: 提示不许承诺恢复、不许宣称永久丢失 */
function checkWording(root) {
  const errors = [];
  const src = readSrc(root, REL.lib);
  if (src === null) return ['缺少 ' + REL.lib];
  const forbidden = [
    '已恢复',
    '可以恢复',
    '将会恢复',
    '即将恢复',
    '保证恢复',
    '永久丢失',
    '永久无法',
    '数据已找回',
  ];
  for (const w of forbidden) {
    if (src.includes(w)) errors.push('提示文案里出现「' + w + '」——不许承诺恢复, 也不许断言永久丢失');
  }
  // 必须出现「缺失」这个事实性表述
  if (!src.includes('明细已缺失') && !src.includes('明细数据缺失')) {
    errors.push('提示文案没有说明「明细缺失」这个事实');
  }
  return errors;
}

/** 巡检脚本: 只读 */
function checkInspector(root) {
  const errors = [];
  const src = readSrc(root, REL.inspector);
  if (src === null) return ['缺少 ' + REL.inspector];
  const writes = /\.(deleteMany|delete|updateMany|update|upsert|create|createMany|executeRaw)\s*\(/;
  if (writes.test(src)) errors.push('巡检脚本里有写库调用 —— 它必须是只读的(口径: 只提示、不动数据)');
  if (!src.includes('findMany')) errors.push('巡检脚本没有查库');
  if (!/process\.exit\(1\)/.test(src)) {
    errors.push('巡检脚本发现异常时必须以非 0 退出码结束(便于接监控)');
  }
  return errors;
}

function checkAll(root) {
  return [
    ...checkPage(root),
    ...checkExportRoute(root, REL.docxRoute, 'generateSummaryDocx'),
    ...checkExportRoute(root, REL.pdfRoute, 'generateReportPdf'),
    ...checkAiRoute(root),
    ...checkGenerators(root),
    ...checkWording(root),
    ...checkInspector(root),
  ];
}

// =====================================================
// 用例
// =====================================================
console.log('项目根目录:', ROOT);
console.log('编译产物:', OUT);
console.log('');

const libPath = path.join(OUT, 'report-detail-status.js');
if (!fs.existsSync(libPath)) {
  console.error('  找不到编译产物 ' + libPath + ' —— 先跑 tests/run-all.sh 的编译步骤');
  process.exit(1);
}
const M = require(libPath);

// ---- 1. 判定口径 ----
console.log('▶ 1 明细缺失判定口径');
{
  const full = M.detectReportDetailStatus({
    answerCount: 79,
    highRiskCount: 54,
    midRiskCount: 24,
    lowRiskCount: 1,
    generatedAt: new Date('2026-08-28T00:00:00Z'),
  });
  assert(full.missing === false, '1.1 明细齐全 → 不是缺失', JSON.stringify(full));
  assert(full.empty === false, '1.2 明细齐全 → 不是空报告', JSON.stringify(full));
  assert(full.summaryDate === '2026-08-28', '1.3 明细齐全 → 汇总日期取到', String(full.summaryDate));
  assert(M.buildDetailNotice(full, 'page') === null, '1.4 明细齐全 → 不出提示');

  const lost = M.detectReportDetailStatus({
    answerCount: 0,
    highRiskCount: 54,
    midRiskCount: 24,
    lowRiskCount: 1,
    generatedAt: new Date('2026-08-28T00:00:00Z'),
  });
  assert(lost.missing === true, '1.5 有汇总没明细 → 判为缺失', JSON.stringify(lost));
  assert(lost.empty === false, '1.6 有汇总没明细 → 不是空报告', JSON.stringify(lost));

  const notice = M.buildDetailNotice(lost, 'page');
  assert(notice && notice.kind === 'missing', '1.7 缺失时出 missing 提示', JSON.stringify(notice));
  assert(notice && notice.title === '明细数据缺失', '1.8 提示标题是「明细数据缺失」', JSON.stringify(notice));
  assert(notice && notice.body.includes('2026-08-28'), '1.9 提示标明汇总数字的生成时间', JSON.stringify(notice));

  const exportNotice = M.buildDetailNotice(lost, 'export');
  assert(
    exportNotice && exportNotice.body.includes('不含逐项审核记录'),
    '1.10 导出提示写明不含逐项记录',
    JSON.stringify(exportNotice),
  );
  assert(
    exportNotice && exportNotice.body.includes('2026-08-28'),
    '1.11 导出提示也标明生成时间',
    JSON.stringify(exportNotice),
  );
}

console.log('');
console.log('▶ 2 汇总快照 / 空报告 / 坏数据');
{
  const breakdown = JSON.stringify({ summary: { breakdown: new Array(79).fill({ impactKey: null }) } });
  const byBreakdown = M.detectReportDetailStatus({ answerCount: 0, summaryJson: breakdown });
  assert(byBreakdown.missing === true, '2.1 breakdown 非空 → 判为缺失', JSON.stringify(byBreakdown));
  assert(byBreakdown.summaryItemCount === 79, '2.2 数出汇总里有 79 条', String(byBreakdown.summaryItemCount));

  const empty = M.detectReportDetailStatus({ answerCount: 0 });
  assert(empty.missing === false, '2.3 什么都没做 → 不是缺失', JSON.stringify(empty));
  assert(empty.empty === true, '2.4 什么都没做 → 是空报告', JSON.stringify(empty));
  const emptyNotice = M.buildDetailNotice(empty, 'page');
  assert(emptyNotice && emptyNotice.kind === 'empty', '2.5 空报告出的是「没有逐项记录」', JSON.stringify(emptyNotice));

  const broken = M.detectReportDetailStatus({
    answerCount: 0,
    summaryJson: '{不是 JSON',
    highRiskCount: 54,
  });
  assert(broken.missing === true, '2.6 汇总是坏 JSON 但有风险数 → 仍判缺失', JSON.stringify(broken));

  const broken2 = M.detectReportDetailStatus({ answerCount: 0, summaryJson: '{不是 JSON' });
  assert(broken2.missing === false && broken2.empty === true, '2.7 坏 JSON 且无风险数 → 判空报告(不装作明细还在)', JSON.stringify(broken2));

  assert(M.detectReportDetailStatus({ answerCount: -5 }).answerCount === 0, '2.8 负数条数按 0 算');
  assert(M.detectReportDetailStatus({ answerCount: NaN }).answerCount === 0, '2.9 NaN 条数按 0 算');
}

console.log('');
console.log('▶ 3 日期与条目计数');
{
  assert(M.toDateOnly(new Date('2026-09-01T10:00:00Z')) === '2026-09-01', '3.1 Date → YYYY-MM-DD');
  assert(M.toDateOnly('2026-09-01T10:00:00.000Z') === '2026-09-01', '3.2 字符串 → YYYY-MM-DD');
  assert(M.toDateOnly('不是日期') === null, '3.3 认不得的日期返回 null(不猜)');
  assert(M.toDateOnly(null) === null, '3.4 null 返回 null');
  assert(M.countSummaryItems(null) === 0, '3.5 null → 0 条');
  assert(M.countSummaryItems('{坏') === 0, '3.6 坏 JSON → 0 条');
  assert(M.countSummaryItems(JSON.stringify({ summary: { breakdown: [1, 2, 3] } })) === 3, '3.7 数出 3 条');
}

console.log('');
console.log('▶ 4 告警(写日志 + 不刷屏)');
{
  const origWarn = console.warn;
  const lines = [];
  console.warn = (...args) => lines.push(args.join(' '));
  try {
    M.resetDetailMissingWarnings();
    const first = M.logReportDetailMissing({
      reportId: 'rep_abc123',
      userId: 'user_1',
      moduleName: '劳动用工',
      generatedAt: new Date('2026-08-28T00:00:00Z'),
      riskCounts: { high: 54, mid: 24, low: 1 },
    });
    const second = M.logReportDetailMissing({ reportId: 'rep_abc123' });
    const third = M.logReportDetailMissing({ reportId: 'rep_xyz' });
    M.resetDetailMissingWarnings();
    const afterReset = M.logReportDetailMissing({ reportId: 'rep_abc123' });
    console.warn = origWarn;

    assert(first === true, '4.1 第一次告警会写日志');
    assert(second === false, '4.2 同一个报告不重复刷屏');
    assert(third === true, '4.3 另一个报告照样告警');
    assert(afterReset === true, '4.4 重置后可以再告警');
    assert(lines.length === 3, '4.5 实际写了 3 行', '实际=' + lines.length);
    assert(
      lines[0].includes('[REPORT_DETAIL_MISSING]') && lines[0].includes('rep_abc123'),
      '4.6 告警行带标签与报告ID(运维可 grep)',
      lines[0],
    );
    assert(lines[0].includes('2026-08-28'), '4.7 告警行带汇总生成日期', lines[0]);
  } finally {
    console.warn = origWarn;
  }
}

console.log('');
console.log('▶ 5 静态守卫(真实仓库必须全绿)');
{
  const errs = checkAll(ROOT);
  assert(errs.length === 0, '5.1 真实仓库通过全部静态检查', errs.join(' | '));
}

console.log('');
console.log('▶ 6 反证: 改坏的副本必须被抓出来(恒真的检查等于没有检查)');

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

// 6.1 报告页把明细表改成无条件渲染 → 必须被抓出来
expectCaught(
  '6.1 报告页无条件渲染明细表 → 报错',
  (root) => mutate(root, REL.page, (s) => replaceAll(s, '{detailNotice ? (', '{false ? (')),
  '没有对「详细审核」表格做条件渲染',
);

// 6.2 报告页不生成提示 → 必须被抓出来
expectCaught(
  '6.2 报告页不生成明细提示 → 报错',
  (root) => mutate(root, REL.page, (s) => replaceAll(s, 'buildDetailNotice(', 'nopeBuildNotice(')),
  '报告页没有生成明细缺失提示',
);

// 6.3 docx 导出不再传 detailNotice → 必须被抓出来
expectCaught(
  '6.3 docx 导出不再传 detailNotice → 报错',
  (root) =>
    mutate(root, REL.docxRoute, (s) =>
      replaceAll(
        s,
        /detailNotice: detailNotice[\s\S]{0,120}?: undefined,/,
        'detailNotice: undefined,',
      ),
    ),
  '没有把提示标题与正文传给生成器',
);

// 6.4 pdf 导出不再告警 → 必须被抓出来
expectCaught(
  '6.4 pdf 导出不再告警 → 报错',
  (root) => mutate(root, REL.pdfRoute, (s) => replaceAll(s, 'logReportDetailMissing(', 'noop(')),
  '没有留明细缺失告警',
);

// 6.5 PDF 生成器无视 detailNotice(照样导空章节) → 必须被抓出来
expectCaught(
  '6.5 PDF 生成器无视 detailNotice → 报错',
  (root) => mutate(root, REL.pdfGen, (s) => replaceAll(s, 'data.detailNotice ? (', 'false ? (')),
  'PDF 生成器没有在明细缺失时跳过空白明细章节',
);

// 6.6 DOCX 生成器无视 detailNotice → 必须被抓出来
expectCaught(
  '6.6 DOCX 生成器无视 detailNotice → 报错',
  (root) => mutate(root, REL.docxGen, (s) => replaceAll(s, 'detailNotice.title', 'detailNotice.nope')),
  'DOCX 生成器没有渲染提示标题',
);

// 6.7 文案里出现承诺恢复的字眼 → 必须被抓出来
expectCaught(
  '6.7 提示文案承诺「可以恢复」→ 报错',
  (root) => mutate(root, REL.lib, (s) => replaceAll(s, '明细已缺失', '明细可以恢复')),
  '不许承诺恢复',
);

// 6.8 巡检脚本改成写库 → 必须被抓出来
expectCaught(
  '6.8 巡检脚本开始写库 → 报错',
  (root) =>
    mutate(root, REL.inspector, (s) =>
      replaceAll(s, 'client.report.findMany({', 'client.report.deleteMany({'),
    ),
  '必须是只读的',
);

// 6.9 AI 建议接口不再拦「明细为空」→ 必须被抓出来
expectCaught(
  '6.9 AI 建议接口不再拦明细为空的报告 → 报错',
  (root) =>
    mutate(root, REL.aiRoute, (s) =>
      replaceAll(s, 'if (report.run.answers.length === 0) {', 'if (false) {'),
    ),
  '没有拦「明细为空」的报告',
);

// 6.10 报告页又让用户问 AI → 必须被抓出来
expectCaught(
  '6.10 报告页在明细缺失时仍开放「问 AI」→ 报错',
  (root) => mutate(root, REL.page, (s) => replaceAll(s, '!detailMissing && (', 'true && (')),
  '没有在明细缺失时关掉「问 AI」入口',
);

console.log('');
console.log('▶ 7 反证: 判定逻辑被改坏时, 行为必须真的变(不能只扫源码)');
{
  // 把 missing 的判定改成永远 false —— 编译后真跑, 行为必须跟着坏。
  // 这一步证明第 1 节那些断言**不是恒真**: 逻辑一坏, 它们立刻红。
  const root = makeRoot();
  mutate(root, REL.lib, (s) =>
    replaceAll(
      s,
      'const missing = answerCount === 0 && (riskTotal > 0 || summaryItemCount > 0);',
      'const missing = false;',
    ),
  );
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
        path.join(root, REL.lib),
      ],
      { stdio: 'pipe' },
    );
    compiled = true;
  } catch (e) {
    console.log('        (编译失败: ' + String(e.message).slice(0, 200) + ')');
  }
  assert(compiled, '7.1 改坏后的模块能编译(反证副本本身要能跑)');
  if (compiled) {
    const Bad = require(path.join(tmpOut, 'report-detail-status.js'));
    const lost = Bad.detectReportDetailStatus({
      answerCount: 0,
      highRiskCount: 54,
      midRiskCount: 24,
      lowRiskCount: 1,
      generatedAt: new Date('2026-08-28T00:00:00Z'),
    });
    assert(lost.missing === false, '7.2 判定逻辑改坏后 missing 真的变 false(1.5 不是恒真)', JSON.stringify(lost));
    const n = Bad.buildDetailNotice(lost, 'page');
    assert(
      n === null || n.kind !== 'missing',
      '7.3 判定逻辑改坏后提示也不再是 missing(1.7 不是恒真)',
      JSON.stringify(n),
    );
  }
}

console.log('');
console.log('════════════════════════════════');
console.log('  通过 ' + PASS + ' / 失败 ' + FAIL + ' / 共 ' + (PASS + FAIL));
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(FAIL === 0 ? 0 : 1);
