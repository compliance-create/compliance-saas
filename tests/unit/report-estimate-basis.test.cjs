#!/usr/bin/env node
/**
 * 存量旧口径金额 · 口径说明守卫 (2026-11-29)
 * =====================================================
 * 守什么:
 *
 *   背景: 兜底公式(净利 × 风险等级系数 0.5%/0.1%/0.02%)凭空造钱的问题已修
 *   (a01be26 删除 fallbackByRisk, 清单全部显式挂规则)。但**存量审核记录不改写** ——
 *   那是用户的历史数据, 平台没权力替他改数字。
 *   用户拍板的口径是「不动存量, 只加口径说明」:
 *   报告页 + PDF/DOCX 导出里都要有一行说明, 讲清楚这份报告的金额里
 *   有多少是修复前「按风险等级粗估」的粗略值, 现在用什么口径, 重新审核会怎样。
 *
 *   ① 判定口径: 旧口径金额必须被认出来(靠 narrative 里的历史标记),
 *      且**不能误判新报告**(新口径文案「未挂载量化规则」不许被当成旧口径)。
 *   ② 明细没了(逐项作答被删)时, 必须能从汇总快照里认出来 —— 那是唯一剩下的证据。
 *   ③ 付费墙: 提示里带金额 ⇒ 没有量化权限的人不许看到这条提示。
 *   ④ 页面与 PDF/DOCX 导出必须共用同一份口径(同一个纯函数模块)。
 *   ⑤ **兜底不许回来**: 旧口径那段文案字符串只允许出现在
 *      src/lib/report-estimate-basis.ts 里(它是识别存量金额的标记);
 *      别的代码文件里出现它 = 有人把凭空造钱的兜底公式请回来了。
 *
 * 反证: 每条检查都有对应的「改坏的副本」—— 改坏后必须报错。
 * 恒真的检查等于没有检查。
 *
 * 用法: node tests/unit/report-estimate-basis.test.cjs [项目根目录]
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
const WORK = path.join(os.tmpdir(), 'zq-estimate-basis-' + process.pid);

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

/** 旧兜底口径在 narrative 里的历史标记(与 src/lib/report-estimate-basis.ts 同源) */
const MARKER = '按风险等级粗估';
/** 允许出现该标记的文件(相对仓库根) */
const MARKER_ALLOWED = 'src/lib/report-estimate-basis.ts';

const REL = {
  lib: 'src/lib/report-estimate-basis.ts',
  page: 'src/app/(dashboard)/dashboard/report/[id]/page.tsx',
  docxRoute: 'src/app/api/reports/[id]/route.ts',
  pdfRoute: 'src/app/api/reports/[id]/pdf/route.ts',
  pdfGen: 'src/lib/pdf-report.tsx',
  docxGen: 'src/lib/doc-generator.ts',
  gate: 'src/lib/quantification-gate.ts',
};

// ============================================================
// 0. 工具
// ============================================================

/**
 * 剥掉注释(行注释 + 块注释), 保留字符串内容。
 *
 * ⚠ 为什么必须剥: 守卫问的是「**代码里**还有没有这个东西」。
 *   源码注释里留着「原来这里是 fallbackByRisk / 按风险等级粗估」是**有价值的历史**,
 *   不该因为它就判红。直接 grep 整个文件 = 把注释和代码混为一谈。
 *   (这个坑本仓库已经踩过 4 次。)
 */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let state = 'code'; // code | line | block | sq | dq | tpl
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

/** 把整个 src 树拷进临时目录(改坏源码后单独编译) */
function stageSrc(tag) {
  const dir = path.join(WORK, 'stage-' + tag);
  rmrf(dir);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  return dir;
}

/** 编译 lib/report-estimate-basis.ts(它零依赖, 单独编译最快) */
function compileLib(srcDir, outDir) {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir',
      outDir,
      '--rootDir',
      srcDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
      path.join(srcDir, 'lib', 'report-estimate-basis.ts'),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  return path.join(outDir, 'lib', 'report-estimate-basis.js');
}

// ============================================================
// 1. 行为层: 纯函数的真实行为(编译后真跑)
// ============================================================

/** 返回 { fails: 失败项名字数组(空 = 全过), total: 断言总数 } */
function behaviorFailures(M) {
  const f = [];
  let total = 0;
  const T = (cond, name) => {
    total++;
    if (!cond) f.push(name);
  };

  const LEGACY_N = '按风险等级粗估(未配置具体量化公式)';
  const NEW_N = '未挂载量化规则, 不计入金额估算(需专项评估或以实际发生额为准)';

  // --- 0. 标记常量 ---
  T(M.LEGACY_ESTIMATE_MARKER === MARKER, '0.1 标记常量不对');
  T(M.ESTIMATE_BASIS_NOTICE_TITLE === '量化金额口径说明', '0.2 提示标题常量不对');

  // --- 1. 逐项作答里能认出旧口径 ---
  const s1 = M.detectLegacyEstimate({
    answers: [
      { impactNarrative: LEGACY_N, impactCents: 10000 },
      { impactNarrative: '罚款 ¥20,000 × 30% 触发概率', impactCents: 6000 },
      { impactNarrative: LEGACY_N, impactCents: 276000 },
    ],
    totalImpactCents: 292000,
  });
  T(s1.hasLegacyEstimate === true, '1.1 旧口径被认出来');
  T(s1.legacyItemCount === 2, '1.2 旧口径条目数 = 2');
  T(s1.legacyImpactCents === 286000, '1.3 旧口径金额 = 286000');
  T(Math.abs((s1.legacyShare ?? 0) - 286000 / 292000) < 1e-9, '1.4 旧口径占比算对');
  T(s1.source === 'answers', '1.5 来源 = answers');

  // --- 2. 新口径文案不许被误判 ---
  const s2 = M.detectLegacyEstimate({
    answers: [{ impactNarrative: NEW_N, impactCents: 0 }],
    totalImpactCents: 0,
  });
  T(s2.hasLegacyEstimate === false, '2.1 新口径文案不误判');
  T(s2.legacyItemCount === 0, '2.2 新口径不计数');
  T(s2.legacyImpactCents === 0, '2.3 新口径不产生旧金额');

  // --- 3. 明细没了(作答为空)时靠汇总快照认出来 ---
  const summaryJson = JSON.stringify({
    summary: {
      breakdown: [
        { impactKey: null, riskLevel: 'HIGH', result: { impactCents: 17936000, narrative: LEGACY_N } },
        { impactKey: 'x', riskLevel: 'LOW', result: { impactCents: 0, narrative: '正常文案' } },
      ],
    },
  });
  const s3 = M.detectLegacyEstimate({
    answers: [],
    summaryJson,
    totalImpactCents: 17936000,
  });
  T(s3.hasLegacyEstimate === true, '3.1 汇总快照能认出旧口径');
  T(s3.legacyItemCount === 1, '3.2 汇总里的旧口径条目数 = 1');
  T(s3.legacyImpactCents === 17936000, '3.3 汇总里的旧口径金额对');
  T(s3.source === 'summary', '3.4 来源 = summary');

  // --- 4. 坏数据不许把守卫带崩 ---
  const s4 = M.detectLegacyEstimate({ answers: [], summaryJson: '{不是 JSON' });
  T(s4.hasLegacyEstimate === false, '4.1 坏 JSON 不炸');
  const s5 = M.detectLegacyEstimate({ answers: null, summaryJson: null, totalImpactCents: null });
  T(s5.hasLegacyEstimate === false, '4.2 空输入不炸');
  T(s5.legacyShare === null, '4.3 总额为 0 → 占比不猜(null)');
  const s6 = M.detectLegacyEstimate({
    answers: [{ impactNarrative: LEGACY_N, impactCents: 10000 }],
    totalImpactCents: 0,
  });
  T(s6.legacyShare === null, '4.4 总额为 0 时不编占比');

  // --- 5. 提示文案 ---
  const notice = M.buildEstimateBasisNotice(s1, 'page', true);
  T(!!notice, '5.1 页面出提示');
  T(notice && notice.kind === 'legacy-estimate', '5.2 kind 对');
  T(notice && notice.title === '量化金额口径说明', '5.3 标题对');
  T(notice && notice.body.includes('2 项'), '5.4 页面文案带条数');
  T(notice && notice.body.includes('¥2,860'), '5.5 页面文案带金额');
  T(notice && notice.body.includes('重新发起一次审核'), '5.6 页面文案告诉用户怎么重算');
  T(notice && notice.body.includes(MARKER), '5.7 页面文案说清旧口径是什么');

  const en = M.buildEstimateBasisNotice(s1, 'export', true);
  T(!!en, '5.8 导出也出提示');
  T(en && en.body.includes('说明:'), '5.9 导出文案以「说明:」起头');
  T(en && en.body.includes('¥2,860'), '5.10 导出文案带金额');
  T(en && en.body.includes('重新发起一次审核'), '5.11 导出文案告诉用户怎么重算');

  // --- 6. 付费墙: 提示里带金额 ⇒ 无量化权限就不出 ---
  T(M.buildEstimateBasisNotice(s1, 'page', false) === null, '6.1 无量化权限 → 页面不出提示');
  T(M.buildEstimateBasisNotice(s1, 'export', false) === null, '6.2 无量化权限 → 导出不出提示');

  // --- 7. 新报告不该出这条提示 ---
  T(M.buildEstimateBasisNotice(s2, 'page', true) === null, '7.1 新报告不出提示');
  T(M.buildEstimateBasisNotice(s2, 'export', true) === null, '7.2 新报告导出也不出提示');

  // --- 8. 修复前第9章「一律按 2N 算」的旧口径(2026-12-04 第二十五版) ---
  //   存量报告里这 6 项的金额**不是**兜底公式算的 → 不会被上面的口径说明统计到,
  //   客户看到的是「按 2N 算的旧金额」配「按 N 算的新公式」, 两列自相矛盾。
  const OLD_TERM_N = '违法解除 1 人 × 平均工龄 1 年 × 2N 赔偿; 风险系数 1 (HIGH)';
  const NEW_TERM_N = '违法解除/终止赔偿金 2N(《劳动合同法》第87条): 5 人 × 平均工龄 3 年 → 3 个月工资 × 月薪 × 2';
  T(M.LEGACY_TERMINATION_MARKER === '2N 赔偿', '8.1 第9章旧口径标记常量不对');
  T(M.isLegacyTerminationNarrative(OLD_TERM_N) === true, '8.2 旧第9章文案被认出来');
  T(M.isLegacyTerminationNarrative(NEW_TERM_N) === false, '8.3 现行第9章文案不许被误判');
  T(M.isLegacyTerminationNarrative('经济补偿 N(《劳动合同法》第46、47条): 5 人') === false, '8.4 现行 N 文案不许被误判');
  const s7 = M.detectLegacyEstimate({
    answers: [
      { impactNarrative: OLD_TERM_N, impactCents: 1600000 },
      { impactNarrative: OLD_TERM_N, impactCents: 1600000 },
      { impactNarrative: NEW_TERM_N, impactCents: 3000000 },
    ],
    totalImpactCents: 6200000,
  });
  T(s7.hasLegacyEstimate === true, '8.5 只剩第9章旧口径时也要出提示');
  T(s7.legacyTerminationItemCount === 2, '8.6 第9章旧口径条目数 = 2');
  T(s7.legacyTerminationImpactCents === 3200000, '8.7 第9章旧口径金额对');
  T(s7.legacyItemCount === 0, '8.8 第9章旧口径不许混进兜底口径的计数');
  const notice7 = M.buildEstimateBasisNotice(s7, 'page', true);
  T(!!notice7, '8.9 第9章旧口径也有提示');
  T(notice7 && notice7.body.includes('一律按 2N 计算'), '8.10 提示里说清旧口径是「一律按 2N 计算」');
  T(notice7 && notice7.body.includes('重新发起一次审核'), '8.11 提示告诉用户怎么重算');
  T(notice7 && !notice7.body.includes('有 0 项'), '8.12 没有兜底口径时不印「有 0 项」');
  const en7 = M.buildEstimateBasisNotice(s7, 'export', true);
  T(en7 && en7.body.includes('说明:'), '8.13 导出文案以「说明:」起头');
  T(en7 && en7.body.includes('一律按 2N 计算'), '8.14 导出文案也说清旧口径');
  T(M.buildEstimateBasisNotice(s7, 'page', false) === null, '8.15 无量化权限 → 不出提示(提示里带金额)');

  // --- 9. 告警 ---
  const origWarn = console.warn;
  const lines = [];
  console.warn = (...args) => lines.push(args.join(' '));
  let first = null;
  let second = null;
  let third = null;
  try {
    M.resetEstimateBasisWarnings();
    first = M.logLegacyEstimateFound({ reportId: 'rep_a1', legacyItemCount: 65, legacyImpactCents: 17936000 });
    second = M.logLegacyEstimateFound({ reportId: 'rep_a1' });
    third = M.logLegacyEstimateFound({ reportId: 'rep_b2' });
  } finally {
    console.warn = origWarn;
  }
  T(first === true, '8.1 第一次告警会写日志');
  T(second === false, '8.2 同一个报告不重复刷屏');
  T(third === true, '8.3 另一个报告照样告警');
  T(lines.length === 2, '8.4 实际写了 2 行');
  T(lines[0] && lines[0].includes('[REPORT_LEGACY_ESTIMATE]'), '8.5 告警行带标签(运维可 grep)');
  T(lines[0] && lines[0].includes('17936000'), '8.6 告警行带旧口径金额');

  return { fails: f, total };
}

// ============================================================
// 2. 静态层: 接线与文案红线
// ============================================================

const SCAN_ROOTS = ['src', 'prisma', 'content', 'scripts', 'deploy'];
const CODE_EXT = ['.ts', '.tsx', '.js', '.cjs', '.mjs'];

function walkCode(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.next' || e.name === '.git' || e.name === 'storage') {
      continue;
    }
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkCode(p, out);
    else if (CODE_EXT.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

/**
 * 2.1 **旧口径文案只允许出现在识别模块里** —— 别的代码文件出现它,
 *     就说明有人把「凭空造钱」的兜底公式请回来了。
 */
function checkMarkerUnique(root) {
  const errs = [];
  const files = [];
  for (const r of SCAN_ROOTS) walkCode(path.join(root, r), files);
  for (const f of files) {
    const rel = path.relative(root, f).split(path.sep).join('/');
    if (rel === MARKER_ALLOWED) continue;
    const code = stripComments(fs.readFileSync(f, 'utf8'));
    if (code.includes(MARKER)) {
      errs.push(
        `${rel} 的代码里出现了旧兜底口径文案「${MARKER}」—— 凭空造钱的兜底公式不许回来` +
          `(该字串只能出现在 ${MARKER_ALLOWED})`,
      );
    }
  }
  return errs;
}

/** 2.2 报告页: 必须判定 + 必须出文案 + 必须渲染 + 必须走付费墙口径 */
function checkPage(root) {
  const errs = [];
  const src = readCode(root, REL.page);
  if (src === null) return ['缺少 ' + REL.page];
  if (!src.includes("from '@/lib/report-estimate-basis'")) {
    errs.push('报告页没有从共享模块取口径(页面与导出口径必须一致)');
  }
  if (!src.includes('detectLegacyEstimate(')) errs.push('报告页没有做旧口径判定');
  if (!src.includes('buildEstimateBasisNotice(')) errs.push('报告页没有生成口径说明');
  if (!src.includes('logLegacyEstimateFound(')) errs.push('报告页没有留旧口径告警');
  if (!src.includes("buildEstimateBasisNotice(estimateStatus, 'page', hasMethodology)")) {
    errs.push('报告页没有用付费墙口径(无量化权限时必须不出这条提示)');
  }
  if (!src.includes('{estimateBasisNotice && (')) {
    errs.push('报告页没有渲染口径说明(算了却没印 = 等于没做)');
  }
  return errs;
}

/** 2.3 导出路由(docx / pdf): 判定 + 文案 + 传给生成器 + 付费墙口径 */
function checkExportRoute(root, rel, genCall) {
  const errs = [];
  const src = readCode(root, rel);
  if (src === null) return ['缺少 ' + rel];
  if (!src.includes("from '@/lib/report-estimate-basis'")) {
    errs.push(rel + ' 没有从共享模块取口径(页面与导出口径必须一致)');
  }
  if (!src.includes('detectLegacyEstimate(')) errs.push(rel + ' 没有做旧口径判定');
  if (!src.includes('buildEstimateBasisNotice(')) errs.push(rel + ' 没有生成口径说明');
  if (!src.includes('logLegacyEstimateFound(')) errs.push(rel + ' 没有留旧口径告警');
  if (!src.includes("buildEstimateBasisNotice(estimateStatus, 'export', quantified)")) {
    errs.push(rel + ' 没有用付费墙口径(无量化权限时必须不出这条提示)');
  }
  if (!/estimateBasisNotice:/.test(src)) errs.push(rel + ' 没有把 estimateBasisNotice 传给生成器');
  if (!src.includes('{ title: estimateBasisNotice.title, body: estimateBasisNotice.body }')) {
    errs.push(rel + ' 没有把说明标题与正文传给生成器');
  }
  if (!/buildSummaryBullets\(\s*report,\s*quantified,/.test(src)) {
    errs.push(rel + ' 没有把旧口径金额传给摘要要点(要点会说"全部按方法论折算", 与口径说明自相矛盾)');
  }
  if (!src.includes(genCall)) errs.push(rel + ' 没有调用 ' + genCall);
  return errs;
}

/**
 * 2.3b 摘要要点: 报告里有旧口径金额时, 要点不许再说"全部按《行业分析方法论》折算"
 */
function checkSummaryBullets(root) {
  const errs = [];
  const src = readCode(root, REL.gate);
  if (src === null) return ['缺少 ' + REL.gate];
  if (!/buildSummaryBullets\([\s\S]{0,400}legacy\??\s*:/m.test(src)) {
    errs.push('buildSummaryBullets 没有接收旧口径金额参数');
  }
  if (!src.includes('legacyImpactCents')) errs.push('buildSummaryBullets 没有读旧口径金额');
  if (!src.includes('修复前')) errs.push('摘要要点的旧口径提示里没有「修复前」这个限定');
  if (!src.includes('详见上文口径说明')) {
    errs.push('摘要要点的旧口径提示没有指向口径说明(客户只看到要点时无从查证)');
  }
  return errs;
}

/** 2.4 两个生成器: 必须支持 estimateBasisNotice 且必须渲染 */
function checkGenerators(root) {
  const errs = [];
  const pdf = readCode(root, REL.pdfGen);
  if (pdf === null) return ['缺少 ' + REL.pdfGen];
  if (!/estimateBasisNotice\?:/.test(pdf)) errs.push('PDF 生成器没有 estimateBasisNotice 入参');
  if (!pdf.includes('data.estimateBasisNotice.title')) errs.push('PDF 生成器没有渲染说明标题');
  if (!pdf.includes('data.estimateBasisNotice.body')) errs.push('PDF 生成器没有渲染说明正文');
  if (!pdf.includes('data.estimateBasisNotice ? (')) {
    errs.push('PDF 生成器没有条件渲染口径说明');
  }

  const docx = readCode(root, REL.docxGen);
  if (docx === null) return ['缺少 ' + REL.docxGen];
  if (!/estimateBasisNotice\?:/.test(docx)) errs.push('DOCX 生成器没有 estimateBasisNotice 入参');
  if (!docx.includes('estimateBasisNotice.title')) errs.push('DOCX 生成器没有渲染说明标题');
  if (!docx.includes('estimateBasisNotice.body')) errs.push('DOCX 生成器没有渲染说明正文');
  if (!/estimateBasisNotice\s*\?/.test(docx)) {
    errs.push('DOCX 生成器没有条件渲染口径说明');
  }
  return errs;
}

/**
 * 2.5 文案红线
 *
 * ⚠ 这条只解释、不改数 —— 所以文案里**不许承诺**改写存量数据,
 *   也不许把旧金额说成「算错了」(那是替用户断言, 而且我们并不改它)。
 */
function checkWording(root) {
  const errs = [];
  const src = readCode(root, REL.lib);
  if (src === null) return ['缺少 ' + REL.lib];
  const forbidden = [
    '已修正',
    '会自动修正',
    '将自动修正',
    '已重新计算',
    '数据有误',
    '金额有误',
    '免费补偿',
    '我们会修复',
    '承诺修复',
    '保证修复',
  ];
  for (const w of forbidden) {
    if (src.includes(w)) errs.push('口径说明文案里出现「' + w + '」—— 只解释口径, 不许承诺改写存量数据');
  }
  const required = ['重新发起一次审核', '已移除该口径', MARKER];
  for (const w of required) {
    if (!src.includes(w)) errs.push('口径说明文案里缺少「' + w + '」');
  }
  return errs;
}

function checkStatic(root) {
  return [
    ...checkMarkerUnique(root),
    ...checkPage(root),
    ...checkExportRoute(root, REL.docxRoute, 'generateSummaryDocx'),
    ...checkExportRoute(root, REL.pdfRoute, 'generateReportPdf'),
    ...checkSummaryBullets(root),
    ...checkGenerators(root),
    ...checkWording(root),
  ];
}

// ============================================================
// 3. 用例
// ============================================================

console.log('项目根目录:', ROOT);
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

console.log('');
console.log('▶ 1 载入: 编译真实的 TS 模块并 require');
let M = null;
try {
  const outDir = path.join(WORK, 'out-base');
  M = require(compileLib(path.join(ROOT, 'src'), outDir));
  ok('1.1 模块编译并载入成功');
} catch (e) {
  bad('1.1 模块编译并载入成功', e && e.message ? e.message.slice(0, 300) : String(e));
}

console.log('');
console.log('▶ 2 判定口径(纯函数真跑)');
if (M) {
  const r = behaviorFailures(M);
  if (r.fails.length === 0) ok('2.1 全部行为断言通过', '共 ' + r.total + ' 条断言');
  else for (const f of r.fails) bad('2.1 行为断言失败', f);
} else {
  bad('2.1 全部行为断言通过', '模块没载入, 跳过');
}

console.log('');
console.log('▶ 3 静态守卫(真实仓库必须全绿)');
{
  const errs = checkStatic(ROOT);
  if (errs.length === 0) ok('3.1 真实仓库通过全部静态检查');
  else for (const e of errs) bad('3.1 静态检查失败', e);
}

// ============================================================
// 4. 反证: 改坏的副本必须被抓出来(恒真的检查等于没有检查)
// ============================================================

console.log('');
console.log('▶ 4 反证: 改坏的副本必须被抓出来');

/** 在临时目录里改坏 src 树, 编译后真跑, 返回失败断言名数组 */
function behaviorCounterEvidence(tag, mutateFn) {
  const dir = stageSrc(tag);
  const srcDir = path.join(dir, 'src');
  try {
    mutateFn(srcDir);
  } catch (e) {
    return { error: '改坏副本失败: ' + e.message };
  }
  try {
    const js = compileLib(srcDir, path.join(dir, 'out'));
    const MM = require(js);
    const r = behaviorFailures(MM);
    return { fails: r.fails, total: r.total };
  } catch (e) {
    return { error: '编译改坏副本失败: ' + (e && e.message ? e.message.slice(0, 200) : String(e)) };
  }
}

/** 在临时目录里改坏 src 树, 跑静态检查, 返回错误数组 */
function staticCounterEvidence(tag, mutateFn) {
  const dir = stageSrc(tag);
  const srcDir = path.join(dir, 'src');
  try {
    mutateFn(srcDir);
  } catch (e) {
    return { error: '改坏副本失败: ' + e.message };
  }
  return { errs: checkStatic(dir) };
}

function patchFile(p, from, to) {
  const before = fs.readFileSync(p, 'utf8');
  const after = before.split(from).join(to);
  if (after === before) throw new Error('改坏副本没有生效: ' + path.basename(p));
  fs.writeFileSync(p, after);
}

// 反证 1: 识别函数永远认不出来 → 行为断言必须报错
{
  const r = behaviorCounterEvidence('detect-off', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'report-estimate-basis.ts'),
      'narrative.includes(LEGACY_ESTIMATE_MARKER)',
      'false',
    );
  });
  if (r.error) bad('反证1 识别函数被改坏时报红', r.error);
  else if (r.fails && r.fails.length) ok('反证1 识别函数被改坏时报红', r.fails[0]);
  else bad('反证1 识别函数被改坏时报红', '没报错');
}

// 反证 2: 标记常量被改掉 → 存量金额认不出来 → 必须报红
{
  const r = behaviorCounterEvidence('marker-changed', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'report-estimate-basis.ts'),
      "export const LEGACY_ESTIMATE_MARKER = '" + MARKER + "';",
      "export const LEGACY_ESTIMATE_MARKER = '" + MARKER + "V2';",
    );
  });
  if (r.error) bad('反证2 标记常量被改掉时报红', r.error);
  else if (r.fails && r.fails.length) ok('反证2 标记常量被改掉时报红', r.fails[0]);
  else bad('反证2 标记常量被改掉时报红', '没报错');
}

// 反证 3: 判定方向翻转(有旧口径反而不出提示) → 必须报红
{
  const r = behaviorCounterEvidence('notice-inverted', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'report-estimate-basis.ts'),
      'if (!status.hasLegacyEstimate) return null;',
      'if (status.hasLegacyEstimate) return null;',
    );
  });
  if (r.error) bad('反证3 判定方向翻转时报红', r.error);
  else if (r.fails && r.fails.length) ok('反证3 判定方向翻转时报红', r.fails[0]);
  else bad('反证3 判定方向翻转时报红', '没报错');
}

// 反证 4: 付费墙被拆掉(无量化权限也出带金额的提示) → 必须报红
{
  const r = behaviorCounterEvidence('paywall-off', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'report-estimate-basis.ts'),
      '  if (!quantified) return null;\n',
      '',
    );
  });
  if (r.error) bad('反证4 付费墙被拆掉时报红', r.error);
  else if (r.fails && r.fails.length) ok('反证4 付费墙被拆掉时报红', r.fails[0]);
  else bad('反证4 付费墙被拆掉时报红', '没报错');
}

// 反证 5: 旧口径文案被放回别的代码文件(兜底公式回来的信号) → 必须报红
{
  const r = staticCounterEvidence('marker-back', (srcDir) => {
    const p = path.join(srcDir, 'lib', 'impact-engine.ts');
    fs.appendFileSync(
      p,
      "\nexport const LEGACY_NARRATIVE_SENTINEL = '" + MARKER + "(未配置具体量化公式)';\n",
      'utf8',
    );
  });
  if (r.error) bad('反证5 旧口径文案被放回时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证5 旧口径文案被放回时报红', r.errs[0].slice(0, 90));
  else bad('反证5 旧口径文案被放回时报红', '没报错');
}

// 反证 6: 报告页算了却不渲染 → 必须报红
{
  const r = staticCounterEvidence('page-no-render', (srcDir) => {
    patchFile(
      path.join(srcDir, 'app', '(dashboard)', 'dashboard', 'report', '[id]', 'page.tsx'),
      '{estimateBasisNotice && (',
      '{false && (',
    );
  });
  if (r.error) bad('反证6 报告页不渲染口径说明时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证6 报告页不渲染口径说明时报红', r.errs[0]);
  else bad('反证6 报告页不渲染口径说明时报红', '没报错');
}

// 反证 7: docx 导出不再传 estimateBasisNotice → 必须报红
{
  const r = staticCounterEvidence('docx-no-notice', (srcDir) => {
    patchFile(
      path.join(srcDir, 'app', 'api', 'reports', '[id]', 'route.ts'),
      /estimateBasisNotice: estimateBasisNotice[\s\S]{0,160}?: undefined,/,
      'estimateBasisNotice: undefined,',
    );
  });
  if (r.error) bad('反证7 docx 导出不传口径说明时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证7 docx 导出不传口径说明时报红', r.errs[0]);
  else bad('反证7 docx 导出不传口径说明时报红', '没报错');
}

// 反证 8: pdf 生成器无视 estimateBasisNotice → 必须报红
{
  const r = staticCounterEvidence('pdf-ignore-notice', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'pdf-report.tsx'),
      'data.estimateBasisNotice ? (',
      'false ? (',
    );
  });
  if (r.error) bad('反证8 pdf 生成器无视口径说明时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证8 pdf 生成器无视口径说明时报红', r.errs[0]);
  else bad('反证8 pdf 生成器无视口径说明时报红', '没报错');
}

// 反证 9: 导出路由把付费墙参数写死成 true → 必须报红
{
  const r = staticCounterEvidence('route-hardcode-quantified', (srcDir) => {
    patchFile(
      path.join(srcDir, 'app', 'api', 'reports', '[id]', 'pdf', 'route.ts'),
      "buildEstimateBasisNotice(estimateStatus, 'export', quantified)",
      "buildEstimateBasisNotice(estimateStatus, 'export', true)",
    );
  });
  if (r.error) bad('反证9 导出路由写死量化权限时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证9 导出路由写死量化权限时报红', r.errs[0]);
  else bad('反证9 导出路由写死量化权限时报红', '没报错');
}

// 反证 10: 文案改成承诺改写存量数据 → 必须报红
{
  const r = staticCounterEvidence('wording-promise', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'report-estimate-basis.ts'),
      '平台已移除该口径, ',
      '平台已修正该口径, ',
    );
  });
  if (r.error) bad('反证10 文案承诺改写存量数据时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证10 文案承诺改写存量数据时报红', r.errs[0]);
  else bad('反证10 文案承诺改写存量数据时报红', '没报错');
}

// 反证 11: docx 生成器不渲染正文 → 必须报红
{
  const r = staticCounterEvidence('docx-no-body', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'doc-generator.ts'),
      'input.estimateBasisNotice.body',
      'input.estimateBasisNotice.nopeBody',
    );
  });
  if (r.error) bad('反证11 docx 生成器不渲染正文时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证11 docx 生成器不渲染正文时报红', r.errs[0]);
  else bad('反证11 docx 生成器不渲染正文时报红', '没报错');
}

// 反证 12: 摘要要点不再标旧口径(与口径说明自相矛盾) → 必须报红
{
  const r = staticCounterEvidence('bullets-no-legacy-note', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'quantification-gate.ts'),
      '为修复前粗估口径估算, 详见上文口径说明',
      '为折算结果',
    );
  });
  if (r.error) bad('反证12 摘要要点不标旧口径时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证12 摘要要点不标旧口径时报红', r.errs[0]);
  else bad('反证12 摘要要点不标旧口径时报红', '没报错');
}

// 反证 14: 第9章旧口径识别被改坏(永远认不出来) → 必须报红
{
  const r = behaviorCounterEvidence('termination-detect-off', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'report-estimate-basis.ts'),
      'narrative.includes(LEGACY_TERMINATION_MARKER)',
      'false',
    );
  });
  if (r.error) bad('反证14 第9章旧口径识别被改坏时报红', r.error);
  else if (r.fails && r.fails.length) ok('反证14 第9章旧口径识别被改坏时报红', r.fails[0]);
  else bad('反证14 第9章旧口径识别被改坏时报红', '没报错');
}

// 反证 15: 第9章旧口径的提示文案被删掉 → 必须报红
{
  const r = behaviorCounterEvidence('termination-notice-dropped', (srcDir) => {
    patchFile(
      path.join(srcDir, 'lib', 'report-estimate-basis.ts'),
      '是修复前劳动第9章「一律按 2N 计算」的口径',
      '是修复前的口径',
    );
  });
  if (r.error) bad('反证15 第9章旧口径的提示文案被删掉时报红', r.error);
  else if (r.fails && r.fails.length) ok('反证15 第9章旧口径的提示文案被删掉时报红', r.fails[0]);
  else bad('反证15 第9章旧口径的提示文案被删掉时报红', '没报错');
}

// 反证 13: 导出路由不再把旧口径金额传给摘要要点 → 必须报红
{
  const r = staticCounterEvidence('route-no-legacy-bullets', (srcDir) => {
    patchFile(
      path.join(srcDir, 'app', 'api', 'reports', '[id]', 'route.ts'),
      /buildSummaryBullets\(\s*report,\s*quantified,[\s\S]{0,300}?\)/,
      'buildSummaryBullets(report, quantified)',
    );
  });
  if (r.error) bad('反证13 导出路由不传旧口径给要点时报红', r.error);
  else if (r.errs && r.errs.length) ok('反证13 导出路由不传旧口径给要点时报红', r.errs[0]);
  else bad('反证13 导出路由不传旧口径给要点时报红', '没报错');
}

// ============================================================
console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed ? 1 : 0);
