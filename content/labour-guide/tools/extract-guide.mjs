#!/usr/bin/env node
// =====================================================
// 《企业劳动用工风险管理实操指南》结构化抽取器 (v3 · 双源)
//
// 输入: 两个 pdftotext 产物(页数一致, 513 页)
//   - layout 版: 保留列对齐 —— 用于**表格**(要按列切单元格)
//   - raw 版:    保留阅读顺序 —— 用于**正文/工具**(实用工具节是双栏排版,
//                layout 版会把左右栏交错在一起, 工具名会丢; raw 版按栏顺序输出)
//
// 书的固定结构 —— 9 篇 x 每章 6 节:
//   第一节 企业常见用工风险点   -> 问题及答疑 (Q&A)
//   第二节 经典案例             -> 案例
//   第三节 操作指引             -> 解决方案 + 流程图锚点
//   第四节 实用工具             -> 图表工具 (范本/表格)
//   第五节 法律法规及政策指南   -> 法条依据
//   第六节 企业用工风险测评     -> 问卷题目(含问题设计目的/法律分析)
// 另有: 摸底小测(全书60题) + 附录 HR 能力评估调查问卷(21题)
//
// ⚠ 原则: 只搬运原文, 不改写措辞, 不编造。AI 端口在下游另行接入。
// =====================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');

const TXT_LAYOUT = process.argv[2] || path.resolve(ROOT, '..', '..', '..', '_work', 'aaa_guide.txt');
const TXT_RAW = process.argv[3] || path.resolve(ROOT, '..', '..', '..', '_work', 'aaa_guide_raw.txt');

const CN = '一二三四五六七八九十';

const readOrDie = (p, label) => {
  if (!fs.existsSync(p)) {
    console.error(`找不到${label}: ${p}`);
    process.exit(1);
  }
  return fs.readFileSync(p, 'utf8');
};

/**
 * ⚠ 关键: pdftotext 用 \f (form feed) 分页 —— 这是**精确的 PDF 页边界**。
 *   不要用"印刷页码 + 偏移"去推 PDF 页码: 书里页眉有"摸底小测 00　5"这种
 *   与正文**重复**的页码体系, 算出来的偏移会在个别图表上错位。
 *   直接按 \f 切页, 页码 = 数组下标 + 1, 永远准。
 */
function toLines(rawText) {
  return rawText.split('\f').flatMap((p, i) =>
    p.split(/\r?\n/).map((t) => ({ text: t, pdfPage: i + 1 })),
  );
}

const LAY = toLines(readOrDie(TXT_LAYOUT, 'layout 文本'));
const RAW = toLines(readOrDie(TXT_RAW, 'raw 文本'));

// ---------- 文本清洗 ----------
function deSpace(s) {
  return s
    .replace(/([一-鿿])\s+(?=[一-鿿])/g, '$1')
    .replace(/\s+(?=[一-鿿])/g, '')
    .replace(/([一-鿿])\s+$/g, '$1')
    .replace(/[ \t　]+/g, ' ')
    .trim();
}

const RE_HEAD_ODD = new RegExp(`^\\s*第[${CN}]篇\\s+.*·\\s*第[${CN}]+章\\s+.*?\\s+(\\d{1,3})\\s*$`);
const RE_HEAD_EVEN = /^\s*(\d{1,3})\s+企业劳动用工风险管理实操指南/;
const RE_HEAD_PART = /^\s*第[一二三四五六七八九]篇\s+.*·\s*第[一二三四五六七八九十]+章/;
// ⚠ 书前"摸底小测"部分的页眉是「摸底小测 003」这种(与正文页眉不同的一套)。
//   不剔除的话, 它会被当成选项的续行, 拼成「1年确认一次摸底小测003」。
//   注意: 光秃秃的「摸底小测」那一行是**章节标题**, 是抽取的锚点, 不能剔。
const RE_HEAD_QUIZ = /^\s*摸底小测\s*\d{1,3}\s*$/;

function isHeader(s) {
  return RE_HEAD_ODD.test(s) || RE_HEAD_EVEN.test(s) || RE_HEAD_PART.test(s) || RE_HEAD_QUIZ.test(s);
}

// =====================================================
// 结构切分(对 layout / raw 各做一遍, 两者结构一致)
// =====================================================
const SECTIONS = [
  { key: 'riskPoints', title: '企业常见用工风险点' },
  { key: 'cases', title: '经典案例' },
  { key: 'operation', title: '操作指引' },
  { key: 'tools', title: '实用工具' },
  { key: 'law', title: '法律法规及政策指南' },
  { key: 'assessment', title: '企业用工风险测评' },
];

function buildStructure(L, opts = {}) {
  // ---- 篇 ----
  // layout 版: 锚点是 "ＰＡＲＴ　０N"(目录里没有, 正文 9 篇各一个)
  // raw 版:    ＰＡＲＴ 被拆成逐字一行, 改用"篇封面页的第一行就是『第X篇』"来定位。
  //            正文里每篇的封面页都是新开一页(pdfPage 递增), 目录里的那些在前面,
  //            用"后面的篇章封面页码严格递增"把目录里的排除掉。
  let partStarts = [];
  if (opts.mode === 'raw') {
    // ⚠ raw 里 ＰＡＲＴ 被拆成逐字一行, 改用**篇封面页的第一行**来定位:
    //    正文里每篇封面都是新开一页, 所以"第X篇"是该页的**第一行**;
    //    目录里的那些"第X篇"在页面中间(第 28~36 页), 行号不为 0。
    //    实测: 目录篇封面在 line=1/22/15/8/19/11/19/6/8, 正文篇封面全在 line=0。
    const firstLineOfPage = new Set();
    for (let i = 0; i < L.length; i++) {
      if (L[i].text.trim() === '') continue;
      // 该行是否是其 pdfPage 的首个非空行
      let isFirst = true;
      for (let j = i - 1; j >= 0 && L[j].pdfPage === L[i].pdfPage; j--) {
        if (L[j].text.trim() !== '') { isFirst = false; break; }
      }
      if (isFirst) firstLineOfPage.add(i);
    }
    for (let i = 0; i < L.length; i++) {
      if (/^第[一二三四五六七八九]篇$/.test(L[i].text.trim()) && firstLineOfPage.has(i)) {
        partStarts.push(i);
      }
    }
  } else {
    const partMarkers = [];
    for (let i = 0; i < L.length; i++) {
      if (/^ＰＡＲＴ\s*[０-９0-9]+$/.test(L[i].text.trim())) partMarkers.push(i);
    }
    for (const mk of partMarkers) {
      let s = mk;
      for (let j = mk; j >= Math.max(0, mk - 24); j--) {
        if (/^第[一二三四五六七八九]篇$/.test(L[j].text.trim())) { s = j; break; }
      }
      partStarts.push(s);
    }
  }
  const bodyStart = Math.min(...partStarts);
  const B = L.slice(bodyStart);

  const parts = [];
  for (const s of partStarts) {
    const m = L[s].text.trim().match(/^第([一二三四五六七八九])篇$/);
    if (!m) continue;
    let name = '';
    for (let j = s + 1; j < Math.min(s + 8, L.length); j++) {
      const c = L[j].text.trim();
      if (c && !/^ＰＡＲＴ/.test(c) && !/^第[一二三四五六七八九十]+章/.test(c)) { name = deSpace(c); break; }
    }
    parts.push({ no: CN.indexOf(m[1]) + 1, name, start: s - bodyStart, end: B.length });
  }
  for (let i = 0; i < parts.length - 1; i++) parts[i].end = parts[i + 1].start;

  // ---- 章: 堆叠式标题(第 / 一 / 章 三行 + 章名) ----
  const chapters = [];
  for (const p of parts) {
    const seg = B.slice(p.start, p.end);
    const found = [];
    for (let i = 0; i < seg.length - 3; i++) {
      if (
        /^第$/.test(seg[i].text.trim()) &&
        new RegExp(`^[${CN}]+$`).test(seg[i + 1].text.trim()) &&
        /^章$/.test(seg[i + 2].text.trim())
      ) {
        let name = '';
        for (let j = i + 3; j < Math.min(i + 8, seg.length); j++) {
          const c = seg[j].text.trim();
          if (c && !isHeader(c)) { name = deSpace(c); break; }
        }
        found.push({ no: CN.indexOf(seg[i + 1].text.trim()) + 1, name, start: i, end: seg.length });
      }
    }
    for (let i = 0; i < found.length - 1; i++) found[i].end = found[i + 1].start;
    if (found.length === 0) {
      // 第六篇(社会保险)整篇即一章
      chapters.push({ part: p, no: 0, name: p.name, seg, partLevel: true });
    } else {
      for (const f of found) {
        chapters.push({ part: p, no: f.no, name: f.name, seg: seg.slice(f.start, f.end) });
      }
    }
  }

  // ---- 节: 第X节 标记 ----
  const out = [];
  for (const ch of chapters) {
    const marks = [];
    for (let i = 0; i < ch.seg.length; i++) {
      const m = ch.seg[i].text.trim().match(new RegExp(`^第([${CN}])节\\s*(.*)$`));
      if (!m) continue;
      const rest = deSpace(m[2]);
      const s = SECTIONS.find((x) => rest.includes(x.title));
      if (s) marks.push({ ...s, idx: i });
    }
    const sections = {};
    for (let i = 0; i < marks.length; i++) {
      const end = i + 1 < marks.length ? marks[i + 1].idx : ch.seg.length;
      sections[marks[i].key] = ch.seg.slice(marks[i].idx + 1, end);
    }
    out.push({ ...ch, sections });
  }
  return { parts, chapters: out, bodyStart };
}

const ST_LAY = buildStructure(LAY);
const ST_RAW = buildStructure(RAW, { mode: 'raw' });

if (ST_LAY.parts.length !== 9) console.warn(`⚠ layout 识别到 ${ST_LAY.parts.length} 篇 (期望 9)`);
if (ST_RAW.parts.length !== 9) console.warn(`⚠ raw 识别到 ${ST_RAW.parts.length} 篇 (期望 9)`);

/**
 * 清洗: 去页眉/页脚噪声, 保留空行(段落边界是表格/工具的切分依据)。
 *
 * ⚠ pdftotext -raw 把**页脚排在下一页的开头**, 所以原始文本里会出现:
 *    "026"                <- 印刷页码单独一行
 *    "　 企业劳动用工风险管理实操指南"  <- 页脚文字单独一行
 *    两者之间夹着若干空行。
 *    如果不剔除, 它们会被 deSpace 拼到上一条正文尾巴上,
 *    变成 "...合伙项目经营026企业劳动用工风险管理实操指南" 这种脏尾巴。
 */
const RE_FOOTER_TEXT = /企业劳动用工风险管理实操指南/;
const RE_BARE_PAGENO = /^\d{1,3}$/;

function isPageFurniture(seg, i) {
  const t = seg[i].text.trim();
  if (!t) return false;
  if (RE_FOOTER_TEXT.test(t)) return true;
  // 孤立页码行: 只有当往后 6 行内出现页脚文字时才认定为页码(避免误杀正文里的数字)
  // ⚠ 窗口大小是量出来的: 实测"页码行 → 页脚行"的行距分布是 2(168次)/3(41次)/4(16次),
  //   书前"摸底小测"部分的页码与页脚之间隔了 3 个空行(行距 4)——
  //   窗口小于 5 就会漏掉它们, 页码会被拼到题干/选项尾巴上
  //   (实测漏过: "…第三周002" / "…工作岗位?()004")。
  if (RE_BARE_PAGENO.test(t)) {
    for (let k = i + 1; k < Math.min(seg.length, i + 7); k++) {
      if (RE_FOOTER_TEXT.test(seg[k].text)) return true;
      if (seg[k].text.trim() !== '') break; // 只允许中间是空行
    }
  }
  return false;
}

/** 去掉页眉/页脚/孤立页码行, 只留正文 —— 给书前附录类区域用(不走 clean 的段落语义) */
function dropFurniture(lines) {
  const bad = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (isHeader(lines[i].text)) { bad.add(i); continue; }
    if (isPageFurniture(lines, i)) bad.add(i);
  }
  return lines.filter((_, i) => !bad.has(i));
}

/** 清洗: 去页眉噪声, 保留空行(段落边界是表格/工具的切分依据) */
function clean(seg) {
  const out = [];
  for (let i = 0; i < seg.length; i++) {
    const row = seg[i];
    const raw0 = row.text;
    if (isHeader(raw0)) continue;
    if (isPageFurniture(seg, i)) continue;
    if (/^\s*(目\s*录|Contents)\s*$/.test(raw0)) continue;
    if (/^\s*ＰＡＲＴ\s*[０-９0-9]+\s*$/.test(raw0)) continue;
    const t = raw0.replace(/^[\s　]+/, '').replace(/\s+$/, '');
    if (!t) { out.push({ text: '', pdfPage: row.pdfPage, blank: true }); continue; }
    out.push({ text: t, pdfPage: row.pdfPage, blank: false });
  }
  return out;
}

// =====================================================
// 解析器
// =====================================================

// ---------- 第一节: 问题及答疑 ----------
function parseRiskPoints(lines) {
  const focus = [];
  const items = [];
  let inFocus = false;
  let cur = null;
  for (const row of lines) {
    const s = row.text.trim();
    if (/^本节重点/.test(s)) { inFocus = true; continue; }
    if (inFocus && /^·/.test(s)) { focus.push(deSpace(s.replace(/^·/, ''))); continue; }
    const q = s.match(new RegExp(`^([${CN}]+)、(.+)$`));
    if (q) {
      if (cur) items.push(cur);
      cur = { no: q[1], question: deSpace(q[2]), answer: '', pdfPage: row.pdfPage };
      inFocus = false;
      continue;
    }
    if (!cur) continue;
    if (/^说明[:：]/.test(s)) cur.answer = deSpace(s.replace(/^说明[:：]/, ''));
    else cur.answer += deSpace(s);
  }
  if (cur) items.push(cur);
  return { focus, items };
}

// ---------- 第二节: 案例 ----------
// ⚠ 一个案例由 4 个标记组成(简介/焦点/判决/解读), 每个标记都是一行【】,
//   不能一行【】就 push 一个块(那样一章会抽出 15 个"案例")。
//   按"案例简介"分组, 其余标记并入当前案例。
const CASE_FIELDS = [
  ['争议焦点', 'focus'], ['焦点', 'focus'],
  ['判决结果', 'judgment'], ['裁判结果', 'judgment'], ['判决', 'judgment'],
  ['律师解读', 'analysis'], ['解读', 'analysis'], ['评析', 'analysis'],
];
const CASE_START = ['案例简介', '案情简介'];
function parseCases(lines) {
  const blocks = [];
  let cur = null;
  let field = null;
  const keyOf = (label) => {
    for (const [k, f] of CASE_FIELDS) if (label.includes(k)) return f;
    return null;
  };
  const isStart = (label) => CASE_START.some((k) => label.includes(k)) || label === '简介';
  for (const row of lines) {
    const t = row.text.trim();
    const m = t.match(/^【\s*([^\]】]+)\s*】\s*(.*)$/);
    if (m) {
      const label = deSpace(m[1]);
      const rest = deSpace(m[2]);
      if (isStart(label)) {
        if (cur) blocks.push(cur);
        cur = { brief: rest, pdfPage: row.pdfPage };
        field = 'brief';
        continue;
      }
      const k = keyOf(label);
      if (k && cur) { cur[k] = (cur[k] || '') + rest; field = k; continue; }
      if (cur) { cur.extra = cur.extra || []; cur.extra.push({ label, text: rest }); field = null; continue; }
      continue;
    }
    if (!cur || !field) continue;
    cur[field] = (cur[field] || '') + deSpace(t);
  }
  if (cur) blocks.push(cur);
  return blocks.filter((b) => b.brief || b.focus || b.judgment || b.analysis);
}

// ---------- 第三节: 操作指引 + 图表锚点 ----------
// ⚠ 图表名**不是**只有"流程图/指引图"几种, 还有"规章制度制定注意事项图",
//   白名单式匹配会漏。判据用"以图/表结尾"。
const CHART_RE = /(图|表)$/;
const CHART_EXCLUDE = /^(概论|说明|适用|基本要素|法律风险|风险提示|注意事项)$/;
function parseOperation(lines) {
  const charts = [];
  let overview = '';
  const body = [];
  for (const row of lines) {
    const t = row.text.trim();
    const cm = t.match(/^【\s*([^\]】]+)\s*】/);
    if (cm) {
      const label = deSpace(cm[1]);
      if (CHART_RE.test(label) && !CHART_EXCLUDE.test(label)) {
        charts.push({ name: label, pdfPage: row.pdfPage });
        continue;
      }
    }
    const gm = t.match(/^【\s*概论\s*】\s*(.*)$/);
    if (gm) { overview += deSpace(gm[1]); continue; }
    body.push(t);
  }
  return { overview, charts, body: deSpace(body.join('')) };
}

// ---------- 第四节: 实用工具 ----------
//
// raw 版的真实结构:
//     <工具名>            <- 独立一行, 紧挨在【说明】**上面**
//     【说明】<正文>
//     【适用】<正文>
//     【基本要素】<正文>
//     【法律风险】<正文>
//     【<工具名>范本】    <- 范本正文从这里开始
//     <范本内容>
//     <下一个工具名>
//     【说明】...
//
// ⚠ 坑1: 工具名 = 【说明】**紧邻的上一行**, 不是"上一段"。上一件工具的范本正文
//    很长, 所以"上一行"必须持续跟踪, 不能在遇到【】标记时清空。
// ⚠ 坑2: 范本正文里的行不能被当成工具名 —— 所以判断工具名时要求
//    "不是句子"(不以。;:结尾, 长度适中)。
// ⚠ 坑3: 一章里有多件工具(第2章3件), 新工具的起始标记是【说明】。
function parseTools(lines) {
  const tools = [];
  let cur = null;
  let field = null;
  let lastLine = ''; // 最近一行非标记文本(工具名候选)

  const looksLikeTitle = (s) =>
    s && s.length <= 40 && !/[。;:：]$/.test(s) && !/^【/.test(s) && !/^\d/.test(s);

  const startTool = (name) => {
    if (cur) { cur.template = cur.template.trim(); tools.push(cur); }
    cur = { title: looksLikeTitle(name) ? name : '', fields: {}, template: '' };
    field = null;
  };

  for (const row of lines) {
    if (row.blank) continue;
    const t = row.text.trim();
    const m = t.match(/^【\s*([^\]】]+)\s*】\s*(.*)$/);
    if (m) {
      const label = deSpace(m[1]);
      const rest = deSpace(m[2]);
      if (label.includes('说明')) {
        startTool(lastLine);
        field = '说明';
        if (rest) cur.fields['说明'] = rest;
        continue;
      }
      if (!cur) startTool(lastLine);
      if (label.includes('范本')) {
        field = '范本';
        if (rest) cur.template += rest;
        continue;
      }
      field = label;
      if (rest) cur.fields[label] = (cur.fields[label] || '') + rest;
      continue;
    }
    // 普通文本行
    lastLine = t;
    if (!cur) continue;
    if (field === '范本') cur.template += deSpace(t);
    else if (field) cur.fields[field] = (cur.fields[field] || '') + deSpace(t);
  }
  if (cur) { cur.template = cur.template.trim(); tools.push(cur); }
  return tools.filter((t) => t.title || Object.keys(t.fields).length || t.template);
}

// ---------- 第五节: 法律法规 ----------
function parseLaw(lines) {
  const laws = [];
  let cur = null;
  for (const row of lines) {
    const t = row.text.trim();
    const lm = t.match(/^《\s*([^》]+)\s*》\s*(.*)$/);
    if (lm) {
      if (cur) laws.push(cur);
      cur = { name: deSpace(lm[1]), articles: [] };
      const rest = deSpace(lm[2]);
      if (rest) cur.articles.push(rest);
      continue;
    }
    if (cur) cur.articles.push(deSpace(t));
  }
  if (cur) laws.push(cur);
  return laws.filter((l) => l.name);
}

// ---------- 表格(只用 layout 版, 需要列对齐) ----------
// ⚠ 表标题与表体之间**有一个空行** —— 所以"标题行后紧跟空行就结束"会把表全丢掉。
// ⚠ 表后紧跟正文段落, 不设边界会把正文吞进表体。
function parseTables(lines) {
  const tables = [];
  let cur = null;
  let awaitingBody = false;
  const pushTable = () => {
    if (cur && cur.rows.length) tables.push(cur);
    cur = null;
    awaitingBody = false;
  };
  for (const row of lines) {
    const t = row.text.trim();
    const m = t.match(/^表\s*(\d+)\s*-\s*(\d+)\s+(.+)$/) || t.match(/^表\s*(\d+)\s*-\s*(\d+)\s*[\s　]+(.+)$/);
    if (m) {
      pushTable();
      cur = { no: `${m[1]}-${m[2]}`, title: deSpace(m[3]), pdfPage: row.pdfPage, rows: [] };
      awaitingBody = true;
      continue;
    }
    if (!cur) continue;
    if (row.blank) {
      if (awaitingBody && cur.rows.length === 0) continue;
      pushTable();
      continue;
    }
    awaitingBody = false;
    cur.rows.push(t);
  }
  pushTable();
  for (const tb of tables) {
    tb.cells = tb.rows.map((r) => r.split(/ {2,}|\t|　{2,}/).map((c) => deSpace(c)).filter(Boolean));
  }
  return tables;
}

// ---------- 选择题选项切分(一行可能多个选项) ----------
const OPT_SPLIT = /(?=[A-Z]\s*[.．、]\s*)/g;
function splitOptions(line) {
  const parts = line.split(OPT_SPLIT).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    const m = p.match(/^([A-Z])\s*[.．、]\s*([\s\S]*)$/);
    if (m) out.push({ key: m[1], text: deSpace(m[2]) });
  }
  return out;
}

// ---------- 第六节: 企业用工风险测评 ----------
// ⚠ 题目有两种写法: (a) 无编号+问号 (b) 有编号+空括号"( )"。
//   判据要同时接受两种, 不能只看问号。
// ---------- 第六节: 企业用工风险测评 ----------
// ⚠ 题目有两种写法: (a) 无编号+问号 (b) 有编号+空括号"( )"。
//   判据要同时接受两种, 不能只看问号。
//
// ⚠⚠ 关键坑: **题干会跨行折断**, 而且折断后的第一行往往不以问号/空括号结尾。
//    例(第 62 页):
//        用人单位在招聘过程中,未经劳动者授权,背景调查涉及劳动者个人隐私的
//        信息有哪些? (　 　 )
//    早期实现用"行尾是否以 ? 或 ( ) 结尾"来找题干起点 → 第一行被直接丢弃,
//    题干只剩后半句("信息有哪些?")。编号题同样会被截断:
//        1. 公司以员工试用期不符合录用条件为由解除劳动合同的决定,是在试用
//        期内作出还是在试用期结束后作出? (　 　 )
//
// ✅ 现在改成 **以"选项行"为锚点反扫**:
//    - 先扫出全部"含 A./B./C. 选项标记"的行 => 它们是题目块的可靠锚点;
//    - 从某个选项行往前回溯, 收集"不含句末终止符(。！？；”)"的连续行 => 就是题干;
//    - 回溯遇到终止符行 / marker 行 / 超过 4 行即停 => 不会把上一题的法律分析吞进来。
function parseAssessment(lines) {
  const items = [];
  const n = lines.length;
  const isMarker = (t) => /^问题设计目的/.test(t) || /^法律分析/.test(t);
  const TERMINATOR = /[。！？；”]/;

  // ---- 1. 扫出题目块 ----
  // 一道题 = [题干行...][选项行...][问题设计目的: ...][法律分析: ...]
  // 选项组与选项组之间**必然隔着 marker**, 所以用 marker 作为"收组"信号,
  // 而不是用空行 —— 空行会把同一题的 A/B/C 选项拆成多组(选项常常跨行排版)。
  const blocks = [];
  let cur = null;
  const closeCur = () => { if (cur) { blocks.push(cur); cur = null; } };
  for (let i = 0; i < n; i++) {
    const t = lines[i].text.trim();
    if (isMarker(t)) { closeCur(); continue; }
    const o = splitOptions(t);
    if (o.length) {
      if (!cur) cur = { start: i, end: i, options: [], lastOpt: -1 };
      cur.options.push(...o);
      cur.lastOpt = cur.options.length - 1;
      cur.end = i;
      continue;
    }
    if (!t) continue;                        // 空行: 不收组, 也不当续行
    if (cur && cur.options.length) {          // 选项文本折行 -> 并入最后一个选项
      cur.options[cur.lastOpt].text += deSpace(t);
      cur.end = i;
      continue;
    }
  }
  closeCur();
  if (!blocks.length) return items;

  // ---- 2. 从选项行反扫出题干起点 ----
  const heads = [];
  for (let k = 0; k < blocks.length; k++) {
    const start = blocks[k].start;
    const lo = k === 0 ? 0 : blocks[k - 1].end + 1;
    let q = start - 1;
    let content = 0;
    while (q >= lo && content < 4) {
      const t = lines[q].text.trim();
      if (!t) { q--; continue; }              // 空行不算内容, 跳过但继续回溯
      if (isMarker(t)) break;
      if (TERMINATOR.test(t)) break;
      q--; content++;
    }
    heads.push(q + 1);
  }

  // ---- 3. 组装题目 / 问题设计目的 / 法律分析 ----
  for (let k = 0; k < blocks.length; k++) {
    const headRows = lines.slice(heads[k], blocks[k].start);
    const headLines = headRows.map((l) => l.text.trim()).filter(Boolean);
    if (!headLines.length) continue;
    // ⚠ pdfPage 要取**题干第一个非空行**的页码, 不能取 heads[k] ——
    //   heads[k] 可能落在题干前的空行上(空行常在上一页末尾), 会让页码整整差一页。
    const headRow = headRows.find((l) => l.text.trim());
    const noM = headLines[0].match(/^(\d{1,3})\s*[.．、]/);
    const question = deSpace(headLines.join(''))
      .replace(/^\d{1,3}\s*[.．、]\s*/, '')
      .replace(/\(\s*[　\s]*\)\s*$/u, '')
      .trim();
    if (!question) continue;

    // 目的/分析所在区间: 本题选项块之后 ~ 下一题题干之前
    const regionEnd = k + 1 < blocks.length ? heads[k + 1] - 1 : n - 1;
    const region = lines.slice(blocks[k].end + 1, regionEnd + 1);
    let purpose = '';
    let analysis = '';
    let mode = '';
    for (const row of region) {
      const t = row.text.trim();
      if (/^问题设计目的/.test(t)) {
        mode = 'purpose';
        purpose += deSpace(t.replace(/^问题设计目的[:：]?/, ''));
        continue;
      }
      if (/^法律分析/.test(t)) {
        mode = 'analysis';
        analysis += deSpace(t.replace(/^法律分析[:：]?/, ''));
        continue;
      }
      if (!t) continue;
      if (mode === 'purpose') purpose += deSpace(t);
      else if (mode === 'analysis') analysis += deSpace(t);
    }

    items.push({
      no: noM ? noM[1] : '',
      question,
      options: blocks[k].options,
      purpose: purpose.trim(),
      analysis: analysis.trim(),
      pdfPage: headRow ? headRow.pdfPage : lines[heads[k]].pdfPage,
    });
  }
  return items;
}
// ---------- 编号问卷(摸底小测 / 附录 HR 问卷) ----------
// ⚠ 题干会跨行折断(问号在下一行), 所以靠**题号连续递增**识别, 不靠问号。
// ⚠ pdfPage 取**题干第一行**的页码 —— 选项/续行可能在下一页。
function parseNumberedQuiz(lines) {
  const items = [];
  let cur = null;
  let lastOpt = -1;
  let expect = 1;
  // ⚠ 去掉题干尾部的空括号 "( )" **必须在拼接完之后**做:
  //   题干会折行, "( )" 常常单独占下一行, 是后面才拼上来的 ——
  //   在建题时就剥, 剥的是个空, 等于没剥。
  const flush = () => {
    if (cur && cur.question) {
      cur.question = cur.question.replace(/\(\s*[　\s]*\)\s*$/u, '').trim();
      if (cur.question) items.push(cur);
    }
    cur = null;
    lastOpt = -1;
  };
  for (const row of lines) {
    const t = row.text.trim();
    const qm = t.match(/^(\d{1,3})\s*[.．、]\s*(.+)$/);
    if (qm && Number(qm[1]) === expect && !/^[A-Z]\s*[.．、]/.test(t)) {
      flush();
      expect = Number(qm[1]) + 1;
      cur = {
        no: Number(qm[1]),
        question: deSpace(qm[2]),
        options: [],
        pdfPage: row.pdfPage,
      };
      continue;
    }
    const opts = splitOptions(t);
    if (opts.length && cur) { cur.options.push(...opts); lastOpt = cur.options.length - 1; continue; }
    if (!cur) continue;
    if (lastOpt >= 0) cur.options[lastOpt].text += deSpace(t);
    else cur.question += deSpace(t);
  }
  flush();
  return items;
}

// =====================================================
// 组装
// =====================================================
/**
 * ⚠ 末章(p9c4)的第六节会把**附录 HR 能力评估调查问卷**一起吞进来 ——
 *   因为附录排在最后一章之后, 又没有新的章标题把它截断。
 *   附录另有独立抽取(见下方 hr-capability-quiz), 这里必须先切掉, 否则重复。
 */
const RE_APPENDIX = /HR\s*能力评估调查问卷/;
const RE_APPENDIX_ONLY = /^\s*附\s*录\s*$/;
function cutAtAppendix(lines) {
  const i = lines.findIndex((l) => RE_APPENDIX.test(l.text) || RE_APPENDIX_ONLY.test(l.text));
  return i >= 0 ? lines.slice(0, i) : lines;
}

const chapterOut = [];
const allCharts = [];
const allTables = [];

for (let ci = 0; ci < ST_RAW.chapters.length; ci++) {
  const chR = ST_RAW.chapters[ci];
  const chId = `p${chR.part.no}c${chR.no}`;
  // ⚠ 按 id 对齐, 不按下标 —— 两份文本的章顺序可能因排版差异错位一格
  const chL = ST_LAY.chapters.find((c) => `p${c.part.no}c${c.no}` === chId);
  if (!chL) { console.warn(`⚠ layout 缺章 ${chId}`); continue; }

  const secR = {};
  for (const [k, v] of Object.entries(chR.sections)) secR[k] = clean(cutAtAppendix(v));
  const secL = {};
  for (const [k, v] of Object.entries(chL.sections)) secL[k] = clean(cutAtAppendix(v));

  const rp = secR.riskPoints ? parseRiskPoints(secR.riskPoints) : { focus: [], items: [] };
  const cs = secR.cases ? parseCases(secR.cases) : [];
  const op = secR.operation ? parseOperation(secR.operation) : { overview: '', charts: [], body: '' };
  const tl = secR.tools ? parseTools(secR.tools) : [];
  const lw = secR.law ? parseLaw(secR.law) : [];
  const asm = secR.assessment ? parseAssessment(secR.assessment) : [];
  // 表格必须用 layout 版(要列对齐)
  const tb = parseTables([...(secL.riskPoints || []), ...(secL.operation || []), ...(secL.law || [])]);

  const id = `p${chR.part.no}c${chR.no}`;
  for (const c of op.charts) {
    allCharts.push({
      ...c, chapterId: id, partNo: chR.part.no, partName: chR.part.name,
      chapterNo: chR.no, chapterName: chR.name,
    });
  }
  for (const t of tb) {
    allTables.push({ ...t, chapterId: id, chapterName: chR.name, partNo: chR.part.no });
  }

  chapterOut.push({
    id,
    partNo: chR.part.no,
    partName: chR.part.name,
    chapterNo: chR.no,
    chapterName: chR.name,
    isPartLevel: !!chR.partLevel,
    riskPoints: rp,
    cases: cs,
    operation: op,
    tools: tl,
    law: lw,
    tables: tb,
    assessment: asm,
  });
}

// ---------- 摸底小测 ----------
let baseline = [];
{
  const startIdx = RAW.findIndex((l) => l.text.trim() === '摸底小测');
  if (startIdx >= 0) {
    let endIdx = RAW.findIndex((l, i) => i > startIdx && /目\s*录\s*Contents/.test(l.text));
    if (endIdx < 0) endIdx = RAW.length;
    baseline = parseNumberedQuiz(dropFurniture(RAW.slice(startIdx + 1, endIdx)));
  }
}

// ---------- 附录 HR 能力评估调查问卷 ----------
let hrQuiz = [];
{
  const idx = RAW.findIndex((l, i) => i > 15000 && /HR\s*能力评估调查问卷/.test(l.text));
  if (idx >= 0) {
    let endIdx = RAW.findIndex((l, i) => i > idx && /后\s*记/.test(l.text));
    if (endIdx < 0) endIdx = RAW.length;
    hrQuiz = parseNumberedQuiz(dropFurniture(RAW.slice(idx + 1, endIdx)));
  }
}

// ---------- 统计与写出 ----------
const stats = {
  parts: ST_RAW.parts.length,
  chapters: chapterOut.length,
  riskPoints: chapterOut.reduce((s, c) => s + c.riskPoints.items.length, 0),
  focusBullets: chapterOut.reduce((s, c) => s + c.riskPoints.focus.length, 0),
  cases: chapterOut.reduce((s, c) => s + c.cases.length, 0),
  charts: allCharts.length,
  tools: chapterOut.reduce((s, c) => s + c.tools.length, 0),
  laws: chapterOut.reduce((s, c) => s + c.law.length, 0),
  tables: allTables.length,
  assessmentItems: chapterOut.reduce((s, c) => s + c.assessment.length, 0),
  baselineQuestions: baseline.length,
  hrQuestions: hrQuiz.length,
};

fs.mkdirSync(DATA_DIR, { recursive: true });
const write = (name, obj) => {
  fs.writeFileSync(path.join(DATA_DIR, name), JSON.stringify(obj, null, 2), 'utf8');
  console.log(`  ${name.padEnd(26)} ${(JSON.stringify(obj).length / 1024).toFixed(1)} KB`);
};

write('chapters.json', chapterOut);
write('charts.json', allCharts);
write('tables.json', allTables);
write('baseline-quiz.json', baseline);
write('hr-capability-quiz.json', hrQuiz);
write('parts.json', ST_RAW.parts.map((p) => ({
  no: p.no, name: p.name,
  chapters: chapterOut.filter((c) => c.partNo === p.no).map((c) => ({ id: c.id, no: c.chapterNo, name: c.chapterName })),
})));
write('stats.json', stats);

console.log('\n抽取统计:');
for (const [k, v] of Object.entries(stats)) console.log(`  ${k.padEnd(20)} ${v}`);
