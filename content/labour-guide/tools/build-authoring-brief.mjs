#!/usr/bin/env node
/**
 * 生成"写作底稿" —— 供撰写**展示层自有表述**用的压缩素材。
 *
 * ⚠ 底稿只进我的上下文, 产出的展示层文本**不能照抄**底稿里的原文段落;
 *    底稿里的"原文"仅用于我判断语义与校对法条。
 *    展示层文本写完后由 tools/verify-site-safe.mjs 量化比对(最长公共子串/重叠率)。
 *
 * 输出: _work/authoring-brief.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WORK = path.resolve(ROOT, '..', '..', '_work');

const chapters = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'chapters.json'), 'utf8'));
const tools = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'chapters.json'), 'utf8'))
  .flatMap((c) => (c.tools || []).map((t) => ({ ...t, chapterId: c.id, chapterName: c.chapterName })));

const artRe = /^第[一二三四五六七八九十百零〇\d]+条/;

let out = `# 写作底稿(展示层自有表述用)\n\n`;
out += `> 每章: 重点问题(书的) + 法条名与条号(可原样引用的 A 类) + 案例标题\n\n`;

for (const c of chapters) {
  const laws = (c.law || []).map((l) => {
    const first = (l.articles || []).find((a) => artRe.test(a.trim()));
    const ref = first ? first.trim().match(artRe)[0] : '';
    return `${l.name}${ref ? ' ' + ref : ''}`;
  });
  const focus = (c.riskPoints?.focus || []).map((f) => f.replace(/[?？]$/, ''));
  const cases = (c.cases || []).map((k) => (k.brief || '').slice(0, 46));
  const ops = c.operation?.body || '';
  out += `\n## ${c.id} ${c.partName} · ${c.chapterName}\n`;
  out += `- 重点问题(${focus.length}): ${focus.join(' | ')}\n`;
  out += `- 法条(${laws.length}): ${laws.join(' ; ')}\n`;
  if (cases.length) out += `- 案例(${cases.length}): ${cases.join(' | ')}\n`;
  if (ops) out += `- 操作指引首段: ${ops.slice(0, 160)}\n`;
}

out += `\n\n# 实用工具(${tools.length} 套)\n\n`;
for (const t of tools) {
  const fields = Object.entries(t.fields || {});
  const labels = (t.template || '')
    .split(/[：:\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 14);
  out += `\n### ${t.chapterId} ${t.title}\n`;
  out += `- 字段区: ${fields.map(([k]) => k).join(' / ')}\n`;
  out += `- 模板条目: ${labels.join(' | ')}\n`;
}

fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(path.join(WORK, 'authoring-brief.md'), out, 'utf8');
console.log(`底稿 ${(out.length / 1024).toFixed(1)} KB -> ${path.join(WORK, 'authoring-brief.md')}`);
