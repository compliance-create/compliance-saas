#!/usr/bin/env node
/**
 * =====================================================
 * 展示层发布前合规守卫
 *
 * 回答一个问题: **datasets/5-site-safe.json 里的文字, 能不能直接出现在公开页面上?**
 *
 * ⚠ 判据要分清两类字段, 否则守卫会变成噪音:
 *   · **正文类字段**(摘要/要点/范本说明/风险表述/法条要点/图表标题)
 *     —— 这些是作者的表达, **必须查相似度**。
 *   · **引用类字段**(legalBasis / laws[].name / sourceNote)
 *     —— 法条名称与引用是 **A 类**(法律名称与条文不受著作权保护),
 *       拿它们去跟书里的文字比, 只会命中法条名称本身, 纯属误报。
 *       这类字段改查**格式**: 引用形态对不对、有没有书名、有没有超长。
 *
 * 相似度判据(阈值经校准, 见 docs/COPYRIGHT.md 第四节):
 *   · 与**书内正文**语料连续重合 >= 30 字  -> 判红
 *   · 与**法条原文**语料连续重合 >= 40 字  -> 判红(允许合理引用, 不允许照抄)
 *   · 字符 8-gram 命中 >= 8 且占比 >= 50%(且文本足够长) -> 判红
 *
 * 其它判红项:
 *   出版物标识 / 绝对化表述 / 原图引用 / pdfPage 外泄 / 案例字段 / 结构不对齐 / 字数越界
 *
 * ⚠ 守卫必须能判红才有意义, 所以本文件内含**反证用例**:
 *    把书内原文逐字塞进扫描器, 断言它被判红; 同时断言本方自有文字不被误伤。
 *
 * 用法: node tools/verify-site-safe.mjs
 * 退出码: 0 = 全部通过; 1 = 有判红项
 * =====================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CorpusIndex, FORBIDDEN_PATTERNS, ABSOLUTE_PATTERNS, normalize } from './lib/copyright-scan.mjs';
import { loadBookCorpus, bookCorpusAvailability, CORPUS_MISSING_HINT } from './lib/book-corpus.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

// ---------- 阈值 ----------
const PROSE_MAX = 30;        // 与书内正文的最长公共子串上限
const STATUTE_MAX = 40;      // 与法条原文的最长公共子串上限
const GRAM8_MIN_LEN = 20;    // 短文本的 8-gram 占比没意义(1/1 就是 100%)
const GRAM8_MIN_HITS = 8;
const GRAM8_MIN_RATIO = 0.5;

const reds = [];
const warns = [];
const ok = [];
const red = (m) => reds.push(m);
const warn = (m) => warns.push(m);
const pass = (m) => ok.push(m);

// ---------- 语料 ----------
// ⚠ 内部素材层(书内原文)可能不在本机(public 仓库里按版权要求不收原文层)。
//   缺原文时**跳过相似度检查**, 但仍跑其余全部检查 —— 并明确告知跳过了什么。
const corpusAvailability = bookCorpusAvailability();
const HAS_CORPUS = corpusAvailability.available;
let P = null;
let S = null;
if (HAS_CORPUS) {
  const corpus = loadBookCorpus();
  P = new CorpusIndex(corpus.prose, 30);
  S = new CorpusIndex(corpus.statute, 30);
} else {
  console.log(CORPUS_MISSING_HINT);
  console.log('  缺失: ' + corpusAvailability.missing.join(', ') + '\n');
}

// ---------- 载入被检对象 ----------
const SITE = path.join(ROOT, 'datasets', '5-site-safe.json');
if (!fs.existsSync(SITE)) {
  console.error('找不到 datasets/5-site-safe.json —— 先跑 tools/build-site-safe.mjs');
  process.exit(1);
}
const site = read('datasets/5-site-safe.json');
// ⚠ id 对齐检查需要内部层的 id 集合; 缺原文层时跳过这项(它验的是"展示层没有多余/悬空 id")。
const internal = HAS_CORPUS
  ? {
      chapters: new Set(read('datasets/4-solutions.json').solutions.map((s) => s.chapterId)),
      tools: new Set(read('datasets/1-charts-tools.json').tools.map((t) => t.id)),
      risks: new Set(read('datasets/3-qa.json').qa.map((q) => q.id)),
      laws: new Set(read('datasets/4-solutions.json').laws.map((l) => l.id)),
    }
  : null;

// ---------- 扫描器 ----------
/**
 * 对一条展示层文字做检查。
 * @param {string} where 定位串
 * @param {string} text 文字
 * @param {boolean} similarity 是否查相似度(正文类字段才查)
 */
function scanText(where, text, similarity = true, collect = true) {
  const s = String(text ?? '');
  const report = (m) => { if (collect) red(m); };
  if (!s.trim()) {
    report(`${where}: 内容为空`);
    return { red: true };
  }
  let bad = false;

  // 1) 出版物标识(所有字段都查)
  for (const p of FORBIDDEN_PATTERNS) {
    const m = s.match(p.re);
    if (m) {
      report(
        `${where}: ${p.why} —— 命中「${m[0]}」`);
      bad = true;
    }
  }
  // 2) 绝对化表述(所有字段都查)
  for (const p of ABSOLUTE_PATTERNS) {
    const m = s.match(p.re);
    if (m) {
      report(
        `${where}: ${p.why} —— 命中「${m[0]}」`);
      bad = true;
    }
  }
  // 3) 相似度(只对正文类字段)
  // ⚠ 缺书内原文时跳过: 没有基准就做不了这个检查(不是"通过", 是"无法检查")。
  if (similarity && HAS_CORPUS) {
    const rp = P.longestCommonSubstring(s);
    const rs = S.longestCommonSubstring(s);
    const statuteCovered = rs > 0 && rs.len >= rp.len;
    if (rs.len >= STATUTE_MAX) {
      report(
        `${where}: 与法条原文连续重合 ${rs.len} 字(上限 ${STATUTE_MAX}) —— 疑似照抄条文：「${rs.text.slice(0, 40)}」`,
      );
      bad = true;
    } else if (rp.len >= PROSE_MAX && !statuteCovered) {
      report(
        `${where}: 与书内正文连续重合 ${rp.len} 字(上限 ${PROSE_MAX}) —— 疑似复制原文：「${rp.text.slice(0, 40)}」`,
      );
      bad = true;
    } else {
      const ov = P.overlap8(s);
      const len = normalize(s).length;
      if (len >= GRAM8_MIN_LEN && ov.hits >= GRAM8_MIN_HITS && ov.ratio >= GRAM8_MIN_RATIO && !statuteCovered) {
        report(
        `${where}: 8-gram 重叠 ${ov.hits}/${ov.total}(${(ov.ratio * 100).toFixed(1)}%) —— 与书内正文重合过高`,
        );
        bad = true;
      }
    }
  }
  return { red: bad };
}

/** 字数检查: 低于下限判红, 高于理想上限只提示, 超过硬上限判红 */
function checkLen(where, text, min, idealMax, hardMax) {
  const n = normalize(text).length;
  if (n < min) {
    red(`${where}: 字数 ${n} < 下限 ${min} —— 内容不足`);
    return false;
  }
  if (n > hardMax) {
    red(`${where}: 字数 ${n} > 硬上限 ${hardMax} —— 过长`);
    return false;
  }
  if (n > idealMax) warn(`${where}: 字数 ${n} 超过建议上限 ${idealMax}`);
  return true;
}

/** 引用类字段只查格式(A 类: 法条名称与引用不受著作权保护) */
function checkCitation(where, s) {
  const t = String(s ?? '').trim();
  if (!t) {
    red(`${where}: 引用为空`);
    return;
  }
  if (normalize(t).length > 40) {
    red(`${where}: 引用过长(${normalize(t).length} 字) —— 引用应只到条文号, 不整段搬`);
    return;
  }
  const okForm =
    /^《[^》]+》第[0-9零一二三四五六七八九十百千、,，\-—~～至]+条(第[0-9零一二三四五六七八九十百千]+(款|项))?$/.test(t) || // 《劳动合同法》第10、14、82条 / 第40条第3项
    /^《[^》]+》$/.test(t) ||                                                        // 《就业促进法》
    /^《[^》]+》第[0-9零一二三四五六七八九十百千、,，\-—~～至]+条(等|等规定)?$/.test(t);
  if (!okForm) {
    red(`${where}: 引用格式不对「${t}」—— 应形如「《劳动合同法》第8条」`);
  }
}

// =====================================================
// 1. 结构与 id 对齐
// =====================================================
const counts = site.meta?.counts || {};
const expect = { chapters: 37, tools: 55, charts: 33, risks: 214, laws: 102 };
for (const [k, v] of Object.entries(expect)) {
  const got = (site[k] || []).length;
  if (got !== v) red(`集合 ${k}: 展示层 ${got} 条, 期望 ${v} 条`);
  if (counts[k] !== got) red(`meta.counts.${k} = ${counts[k]}, 实际 ${got}`);
}
if (site.cases) red('展示层出现了 cases 集合 —— 案例不得对外展示');
if (internal) {
  for (const [k, set] of Object.entries(internal)) {
    for (const item of site[k] || []) {
      // ⚠ 章用 chapterId, 其余集合用 id —— 取错字段会把 37 个章全判成"不存在"
      const id = k === 'chapters' ? item.chapterId : item.id;
      if (!set.has(id)) red(`${k} id 不存在于内部层: ${id}`);
    }
  }
}
if (!reds.length) {
  pass(`结构与 id 对齐: ${expect.chapters} 章 / ${expect.tools} 范本 / ${expect.charts} 图 / ${expect.risks} 风险 / ${expect.laws} 法条`);
}

// =====================================================
// 2. 逐条扫描
// =====================================================
// 章节
for (const c of site.chapters || []) {
  const w = `chapters[${c.chapterId}]`;
  scanText(`${w}.title`, c.title);
  checkLen(`${w}.title`, c.title, 4, 16, 24);
  scanText(`${w}.summary`, c.summary);
  checkLen(`${w}.summary`, c.summary, 60, 140, 220);
  const ka = c.keyActions || [];
  if (ka.length < 3 || ka.length > 6) red(`${w}.keyActions: ${ka.length} 条, 期望 3-6 条`);
  ka.forEach((a, i) => {
    scanText(`${w}.keyActions[${i}]`, a);
    checkLen(`${w}.keyActions[${i}]`, a, 8, 30, 48);
  });
  (c.legalBasis || []).forEach((l, i) => checkCitation(`${w}.legalBasis[${i}]`, l));
  for (const cid of c.chartIds || []) {
    if (!(site.charts || []).some((x) => x.id === cid)) red(`${w}.chartIds: 未知图表 id ${cid}`);
  }
  for (const tid of c.toolIds || []) {
    if (!(site.tools || []).some((x) => x.id === tid)) red(`${w}.toolIds: 未知范本 id ${tid}`);
  }
  for (const rid of c.riskIds || []) {
    if (!(site.risks || []).some((x) => x.id === rid)) red(`${w}.riskIds: 未知风险 id ${rid}`);
  }
}

// 范本
for (const t of site.tools || []) {
  const w = `tools[${t.id}]`;
  scanText(`${w}.name`, t.name);
  checkLen(`${w}.name`, t.name, 3, 14, 20);
  scanText(`${w}.purpose`, t.purpose);
  checkLen(`${w}.purpose`, t.purpose, 30, 70, 110);
  scanText(`${w}.usage`, t.usage);
  checkLen(`${w}.usage`, t.usage, 30, 80, 130);
  const f = t.fields || [];
  if (!f.length) warn(`${w}.fields: 为空`);
  f.forEach((x, i) => {
    scanText(`${w}.fields[${i}].label`, x.label);
    checkLen(`${w}.fields[${i}].label`, x.label, 2, 10, 16);
    scanText(`${w}.fields[${i}].hint`, x.hint);
    checkLen(`${w}.fields[${i}].hint`, x.hint, 6, 30, 48);
  });
  const rf = t.redFlags || [];
  if (!rf.length) warn(`${w}.redFlags: 为空`);
  rf.forEach((x, i) => {
    scanText(`${w}.redFlags[${i}]`, x);
    checkLen(`${w}.redFlags[${i}]`, x, 10, 40, 64);
  });
  (t.legalBasis || []).forEach((l, i) => checkCitation(`${w}.legalBasis[${i}]`, l));
}

// 图表
for (const c of site.charts || []) {
  const w = `charts[${c.id}]`;
  scanText(`${w}.title`, c.title);
  scanText(`${w}.subtitle`, c.subtitle);
  if (!c.sourceNote) red(`${w}: 缺少来源标注 sourceNote`);
  else {
    scanText(`${w}.sourceNote`, c.sourceNote, false);
    if (!/^依据/.test(c.sourceNote)) red(`${w}.sourceNote: 应以"依据……整理"开头`);
    // 法名可能很长(如《企业实行不定时工作制和综合计算工时工作制的审批办法》), 上限放宽到 60
    if (normalize(c.sourceNote).length > 60) red(`${w}.sourceNote: 过长`);
  }
  (c.legalBasis || []).forEach((l, i) => checkCitation(`${w}.legalBasis[${i}]`, l));
  const svg = path.join(ROOT, c.svg || '');
  if (!c.svg || !fs.existsSync(svg)) red(`${w}: SVG 资产不存在 ${c.svg}`);
}

// 风险
for (const r of site.risks || []) {
  const w = `risks[${r.id}]`;
  scanText(`${w}.topic`, r.topic);
  checkLen(`${w}.topic`, r.topic, 6, 20, 32);
  scanText(`${w}.issue`, r.issue);
  checkLen(`${w}.issue`, r.issue, 20, 60, 96);
  scanText(`${w}.action`, r.action);
  checkLen(`${w}.action`, r.action, 20, 60, 96);
  (r.legalBasis || []).forEach((l, i) => checkCitation(`${w}.legalBasis[${i}]`, l));
}

// 法条
for (const l of site.laws || []) {
  const w = `laws[${l.id}]`;
  scanText(`${w}.name`, l.name, false);
  if (normalize(l.name).length > 40) red(`${w}.name: 法名过长`);
  scanText(`${w}.point`, l.point);
  checkLen(`${w}.point`, l.point, 25, 80, 140);
  (l.articles || []).forEach((a, i) => {
    // 构建层已把中文数字统一成阿拉伯数字(与站点现有 79 项口径一致)
    if (!/^第\d+条$/.test(String(a).trim())) {
      red(`${w}.articles[${i}]: 条文号格式异常「${a}」(应为「第8条」这样的阿拉伯数字)`);
    }
  });
}

// =====================================================
// 3. 全局扫描: 原图引用 / 页码字段 / 案例字段
// =====================================================
const raw = fs.readFileSync(SITE, 'utf8');
if (raw.includes('assets/charts/')) {
  red('全局: 出现 assets/charts/ —— 展示层只能引用 assets/charts-redrawn/ 的自绘图');
} else {
  pass('全局: 只引用自绘 SVG, 未引用书页扫描图');
}
if (/"pdfPage"/.test(raw)) {
  red('全局: 出现 pdfPage 字段 —— 内部页码不得外泄');
}
if (/"cases"|"brief"|"judgment"|"analysis"\s*:/.test(raw)) {
  red('全局: 出现案例相关字段 —— 案例不得对外展示');
}

// =====================================================
// 4. 反证 —— 守卫必须能判红, 否则等于没有守卫
// =====================================================
// ⚠ 反证 1/2/4 需要拿**书内原文当样本**(逐字塞进去看是否判红),
//   所以缺原文层时无法构造 —— 这时明确标注"跳过", 不能默默消失,
//   否则会让人误以为"反证还在跑且通过了"。
if (HAS_CORPUS) {
  const qaRaw = read('datasets/3-qa.json');
  const verbatim = qaRaw.qa[0].answer.slice(0, 140);
  const rVerbatim = scanText('__counter_example__.逐字复制', verbatim, true, false);
  if (!rVerbatim.red) {
    red('反证失败: 把书内原文逐字塞进去竟然没判红 —— 扫描器失效');
  } else {
    pass('反证 1 通过: 逐字复制原文 -> 判红');
  }

  // 反证 2: 只换标点(把半角逗号换成全角)必须仍判红
  const rPunct = scanText('__counter_example__.换标点', qaRaw.qa[1].answer.replace(/,/g, '，').slice(0, 140), true, false);
  if (!rPunct.red) {
    red('反证失败: 只换标点的复制竟然没判红 —— 归一化失效');
  } else {
    pass('反证 2 通过: 换标点的复制 -> 判红');
  }
} else {
  warn('反证 1/2/4 已跳过: 需要书内原文当样本(缺 datasets/3-qa.json)');
}

// 反证 3: 出版物标识必须判红(不依赖原文层, 始终可跑)
const rPub = scanText('__counter_example__.出版物标识', '本书提示，用人单位应当依据相关规定处理，详见本书第 3 章。', true, false);
if (!rPub.red) {
  red('反证失败: 出版物标识竟然没判红 —— 标识扫描失效');
} else {
  pass('反证 3 通过: 出版物标识 -> 判红');
}

// 反证 4: 碎片式搬运(每段都不长 30 字, 但整体全是书里的 8-gram)必须判红
// ⚠ 这条反证证明 8-gram 规则**有独立价值**: 连续重合判不出来, 只有 8-gram 能抓。
if (HAS_CORPUS) {
  const qaRaw2 = read('datasets/3-qa.json');
  const snippets = [];
  for (let k = 0; k < 8 && k < qaRaw2.qa.length; k++) {
    const a = qaRaw2.qa[k].answer;
    if (a.length > 25) snippets.push(a.slice(k * 3, k * 3 + 20));
  }
  const scattered = snippets.join('。');
  const rScatter = scanText('__counter_example__.碎片搬运', scattered, true, false);
  if (!rScatter.red) {
    red(
      `反证失败: 碎片式搬运(连续重合 ${P.longestCommonSubstring(scattered).len} 字, 8-gram 重叠 ${P.overlap8(scattered).hits}/${P.overlap8(scattered).total}) 竟然没判红`,
    );
  } else {
    pass('反证 4 通过: 碎片式搬运 -> 判红');
  }
}

// 反证 5: 本方自有文字不应被误伤(负对照)
const ownSample = (site.chapters?.[0]?.summary) || '';
if (ownSample) {
  const rOwn = scanText('__negative_control__.自有摘要', ownSample, true, false);
  if (rOwn.red) {
    red('负对照失败: 本方自有摘要被误判为侵权 —— 阈值过严');
  } else {
    pass('反证 5 通过: 本方自有文字未被误伤');
  }
}

// 反证 6: 法条引用不该被相似度检查误伤(A 类)
{
  const rCite = scanText('__negative_control__.法条引用', '《中华人民共和国劳动合同法》第8条', true, false);
  if (rCite.red) {
    red('负对照失败: 纯法条引用被误判 —— A 类内容不该查相似度');
  } else {
    pass('反证 6 通过: 法条引用未被误伤');
  }
}

// =====================================================
// 输出
// =====================================================
console.log('════════ 展示层合规守卫 ════════');
if (HAS_CORPUS) {
  const corpus = loadBookCorpus();
  console.log(`语料: 作者正文 ${corpus.prose.length} 段 / 法条原文 ${corpus.statute.length} 段`);
} else {
  console.log('语料: **不可用**(书内原文不在本机) —— 相似度检查与反证 1/2/4 已跳过, 其余检查照常');
}
console.log(
  `阈值: 正文 LCS < ${PROSE_MAX} 字, 法条 LCS < ${STATUTE_MAX} 字, 8-gram 命中 < ${GRAM8_MIN_HITS} 或占比 < ${GRAM8_MIN_RATIO}(文本 >= ${GRAM8_MIN_LEN} 字)`,
);
console.log('');
for (const m of ok) console.log(`  ✅ ${m}`);
for (const m of warns) console.log(`  ⚠️  ${m}`);
for (const m of reds) console.log(`  ❌ ${m}`);
console.log('');
console.log(`通过 ${ok.length} 项 / 提示 ${warns.length} 项 / 判红 ${reds.length} 项`);

if (reds.length) {
  console.log('\n❌ 展示层存在判红项, 不得发布。请按 docs/SITE-SAFE-SPEC.md 重写对应条目。');
  process.exit(1);
}
console.log('\n✅ 展示层全部通过, 可以进入公开页面。');
