#!/usr/bin/env node
// =====================================================
// 渠道文档同步脚本 (2026-11-15)
// =====================================================
// 干什么:
//   改了 src/lib/channels.json 之后, 把 docs/CHANNELS.md 里的两张表
//   (第 2 节渠道清单 / 2.1 负责人和投放说明) 重新生成一遍。
//
// 为什么要有这个:
//   文档里的表必须和脚本输出**逐条一致** —— tests/unit/channels.test.cjs
//   会整表比对, 对不上直接变红。手改文档迟早会漏, 所以这一步是脚本化的。
//
// ⚠ 只改两张表, 正文说明段落不动(那些是人写的)。
//
// 用法:
//   node scripts/sync-channel-docs.cjs          # 同步
//   node scripts/sync-channel-docs.cjs --check  # 只检查是否已同步(不一致就 exit 1)
// =====================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DOC_PATH = path.join(ROOT, 'docs', 'CHANNELS.md');
const gen = require('./gen-channel-links.cjs');

const checkOnly = process.argv.includes('--check');

if (!fs.existsSync(DOC_PATH)) {
  console.error('找不到文档: ' + DOC_PATH);
  process.exit(1);
}

let doc = fs.readFileSync(DOC_PATH, 'utf8');
const lines = doc.split(/\r?\n/);

/** 找到表头所在行, 返回 {headerIdx, endIdx}(endIdx 是最后一行表的下一行) */
function findTable(headerText) {
  const headerIdx = lines.findIndex((l) => l.trim() === headerText);
  if (headerIdx < 0) return null;
  let endIdx = headerIdx + 1;
  while (endIdx < lines.length && lines[endIdx].trim().startsWith('|')) endIdx++;
  return { headerIdx: headerIdx, endIdx: endIdx };
}

// ---------- 表 1: 渠道清单(和 gen-channel-links.cjs --md 的输出完全一样) ----------
const mdTable = gen.renderMarkdown(gen.channels).trimEnd().split(/\r?\n/);
const t1 = findTable('| 渠道名 | utm_source | utm_medium | utm_campaign | 落地页 | 完整链接 |');
if (!t1) {
  console.error('在文档里找不到第 2 节的渠道清单表头');
  process.exit(1);
}

// ---------- 表 2: 负责人和投放说明 ----------
const t2rows = [
  '| utm_source | 负责人 | 投放说明 |',
  '| --- | --- | --- |',
  ...gen.channels.map(
    (c) => '| `' + c.id + '` | ' + c.owner + ' | ' + c.note + ' |',
  ),
];
const t2 = findTable('| utm_source | 负责人 | 投放说明 |');
if (!t2) {
  console.error('在文档里找不到 2.1 节的表头');
  process.exit(1);
}

// 从后往前替换, 免得前面的替换把后面的行号搞乱
const newLines = lines.slice();
newLines.splice(t2.headerIdx, t2.endIdx - t2.headerIdx, ...t2rows);
newLines.splice(t1.headerIdx, t1.endIdx - t1.headerIdx, ...mdTable);
const next = newLines.join('\n');

if (next === doc) {
  console.log('文档已是最新, 无需改动');
  process.exit(0);
}
if (checkOnly) {
  console.error('文档与 channels.json 不同步 —— 请跑: node scripts/sync-channel-docs.cjs');
  process.exit(1);
}
fs.writeFileSync(DOC_PATH, next, 'utf8');
console.log('已同步 docs/CHANNELS.md 的两张表');
console.log('  渠道清单: ' + (mdTable.length - 2) + ' 条');
console.log('  负责人说明: ' + (t2rows.length - 2) + ' 条');
