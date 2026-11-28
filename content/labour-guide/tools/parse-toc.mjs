#!/usr/bin/env node
// =====================================================
// 从 PDF 的**目录页**解析权威结构(ground truth)
//
// 目录页(PDF 第 28~36 页)逐章列出了六个节, 所以它能回答:
//   - 一共有几篇、几章
//   - 每章有没有"第六节 企业用工风险测评"
//   - 每节起始印刷页码
// 用它来校验正文抽取, 而不是靠手写清单(手写清单会错)。
// =====================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', 'data');

const TXT = process.argv[2] || path.resolve(__dirname, '..', '..', '..', '_work', 'aaa_guide_raw.txt');
const raw = fs.readFileSync(TXT, 'utf8');
const PAGES = raw.split('\f');

// 目录页: 含"目　录 Contents"的那一页起, 到"第一篇"正文篇封面前
const tocStart = PAGES.findIndex((p) => /目\s*录\s*Contents/.test(p));
const tocPages = [];
for (let i = tocStart; i < PAGES.length; i++) {
  const t = PAGES[i];
  if (i > tocStart && /^\s*第一篇\s*$/m.test(t) && /Ｐ/.test(t)) break; // 正文篇封面
  tocPages.push({ page: i + 1, text: t });
}

const CN = '一二三四五六七八九十';
const SECTION_TITLES = [
  '企业常见用工风险点', '经典案例', '操作指引', '实用工具',
  '法律法规及政策指南', '企业用工风险测评',
];

// 把目录页拼成行序列(跨页的行要接续)
const tocLines = [];
for (const p of tocPages) {
  for (const line of p.text.split(/\r?\n/)) {
    const t = line.replace(/^[\s　]+/, '').replace(/\s+$/, '');
    if (t) tocLines.push(t);
  }
}

// 章标题行: "第一章　 招聘广告 003" / "第七章 规章制度" / "第X篇　 名称"
const CHAPTER_RE = new RegExp(`^第([${CN}])章[\\s　]+(\\S.*?)(\\d{1,3})?\\s*$`);
// 篇在目录里是**独立成行**的 "第一篇", 篇名在下一行(例如 "招聘入职")
const PART_ONLY_RE = new RegExp(`^第([${CN}])篇\\s*$`);
const PART_RE = new RegExp(`^第([${CN}])篇[\\s　]+(\\S.*?)\\s*$`);

const chapters = [];
let currentPart = null;
let currentChapter = null;
let pendingPartNo = null;

for (let i = 0; i < tocLines.length; i++) {
  const line = tocLines[i];

  const pom = line.match(PART_ONLY_RE);
  if (pom) {
    pendingPartNo = CN.indexOf(pom[1]) + 1;
    // 篇名在下一行(如果下一行既不是章也不是节, 就是篇名)
    const nxt = tocLines[i + 1] ?? '';
    let name = '';
    if (nxt && !/^第[一二三四五六七八九十][篇章节]/.test(nxt)) name = nxt.trim();
    currentPart = { no: pendingPartNo, name };
    currentChapter = null;
    continue;
  }
  const pm = line.match(PART_RE);
  if (pm) {
    currentPart = { no: CN.indexOf(pm[1]) + 1, name: pm[2].trim() };
    currentChapter = null;
    continue;
  }
  const cm = line.match(CHAPTER_RE);
  if (cm) {
    currentChapter = {
      no: CN.indexOf(cm[1]) + 1,
      name: cm[2].trim(),
      partNo: currentPart?.no ?? 0,
      partName: currentPart?.name ?? '',
      page: cm[3] ? Number(cm[3]) : null,
      sections: [],
    };
    chapters.push(currentChapter);
    continue;
  }
  // 节行: "第一节　 企业常见用工风险点 003"
  const sm = line.match(new RegExp(`^第([${CN}])节[\\s　]+(\\S.*?)(\\d{1,3})?\\s*$`));
  if (sm && currentChapter) {
    const rest = sm[2].trim();
    const idx = SECTION_TITLES.findIndex((t) => rest.includes(t));
    if (idx >= 0) {
      currentChapter.sections.push({
        no: CN.indexOf(sm[1]) + 1,
        title: SECTION_TITLES[idx],
        page: sm[3] ? Number(sm[3]) : null,
      });
    }
  }
}

// 合并同名章(目录里每章只出现一次, 但保险起见按 id 合并)
const merged = [];
const byKey = new Map();
for (const c of chapters) {
  const key = `p${c.partNo}c${c.no}`;
  if (!byKey.has(key)) { byKey.set(key, c); merged.push(c); }
}

const withAssessment = merged.filter((c) => c.sections.some((s) => s.title === '企业用工风险测评'));
const parts = [...new Map(merged.map((c) => [c.partNo, { no: c.partNo, name: c.partName }])).values()];

const out = {
  source: 'toc',
  parts,
  chapters: merged,
  chapterCount: merged.length,
  partCount: parts.length,
  chaptersWithAssessment: withAssessment.length,
};

fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'toc-ground-truth.json'), JSON.stringify(out, null, 2), 'utf8');

console.log('=== 目录解析出的权威结构 ===');
console.log('篇数:', parts.length);
console.log('章数:', merged.length);
console.log('含第六节(风险测评)的章:', withAssessment.length);
console.log('\n每章的节数分布:');
const dist = {};
for (const c of merged) dist[c.sections.length] = (dist[c.sections.length] || 0) + 1;
console.log(' ', JSON.stringify(dist));
console.log('\n有第六节的章:');
console.log(' ', withAssessment.map((c) => `${c.id ?? ''}p${c.partNo}c${c.no}`).join(', '));
console.log('\n无第六节的章:');
console.log(' ', merged.filter((c) => !c.sections.some((s) => s.title === '企业用工风险测评'))
  .map((c) => `p${c.partNo}c${c.no}(${c.name})`).join(', '));
