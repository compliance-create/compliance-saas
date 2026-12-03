#!/usr/bin/env node
/**
 * =====================================================
 * 展示层撰写源回填器
 *
 * 把**入库产物**(datasets/5-site-safe.json)的内容回填进**撰写源**
 * (data/site-safe/part-N.json), 让两者重新一致。
 *
 * ⚠ 为什么需要这个脚本(2026-12-03):
 *   `datasets/5-site-safe.json` 入库, `data/site-safe/part-N.json` 不入库(版权红线)。
 *   两份数据会分叉 —— 通常是**入库产物被人工修订得更准**(比如产假天数、
 *   条号第7条), 而撰写源还停在旧值。
 *   这时如果谁在本地跑一次 `build-site-safe.mjs`, 就会用**陈旧源覆盖已修订的产物**,
 *   而且**没有任何提示** —— 事实悄悄退回旧值, 条号修正被冲掉。
 *
 *   → 这个脚本把「以入库产物为准」回填进源, 让源重新成为产物的镜像;
 *     再跑 `build-site-safe.mjs --check` 应当**零漂移**。
 *
 * ⚠ 回填是**字段级最小改动**:
 *   先按构建逻辑从源构建一次, 再与入库产物逐字段比 ——
 *   只有「构建结果 ≠ 入库产物」的字段才回填。
 *   这样源里那些「只是写法不同(中文数字条号)但构建后会归一」的地方不会被无谓改写。
 *
 * ⚠ 实体级差异(某条只在源里 / 只在产物里)不自动处理:
 *   该放哪个 part 文件是**人的判断**, 脚本只报出来。
 *
 * 用法: node tools/backfill-site-safe-source.mjs [--dry-run]
 * =====================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildDataset, diffDatasets } from './lib/site-safe-build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'data', 'site-safe');
const PRODUCT = path.join(ROOT, 'datasets', '5-site-safe.json');
const DRY = process.argv.includes('--dry-run');

/** 实体 → 它的 id 字段 */
const ID_FIELD = { chapters: 'chapterId', tools: 'id', risks: 'id', laws: 'id' };

if (!fs.existsSync(PRODUCT)) {
  console.error('✗ 入库产物不存在: ' + PRODUCT);
  process.exit(1);
}
if (!fs.existsSync(SRC_DIR)) {
  console.error('✗ 撰写源目录不存在: ' + SRC_DIR + ' —— 这一步需要本地素材层(不入库)');
  process.exit(1);
}

const current = JSON.parse(fs.readFileSync(PRODUCT, 'utf8'));

// ---- 1. 按构建逻辑从源构建一次 ----
let built;
try {
  built = buildDataset(ROOT).dataset;
} catch (e) {
  console.error('✗ 从撰写源构建失败: ' + (e && e.message ? e.message : String(e)));
  process.exit(1);
}

// ---- 2. 与入库产物逐字段比 ----
const diffs = diffDatasets(built, current);
const fieldDiffs = diffs.filter((d) => d.field !== '(整条)');
const entityDiffs = diffs.filter((d) => d.field === '(整条)');

// ---- 3. 把差异回填进源 ----
const partFiles = fs
  .readdirSync(SRC_DIR)
  .filter((f) => /^part-\d+\.json$/.test(f))
  .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
if (!partFiles.length) {
  console.error('✗ 撰写源目录里没有 part-N.json');
  process.exit(1);
}

/** id → { file, section, item } */
const locate = new Map();
/** file → 解析后的 part 对象(写回时必须写**同一个**对象, 重新解析会丢掉内存里的改动) */
const parts = new Map();
for (const f of partFiles) {
  const part = JSON.parse(fs.readFileSync(path.join(SRC_DIR, f), 'utf8'));
  parts.set(f, part);
  for (const section of Object.keys(ID_FIELD)) {
    for (const item of part[section] || []) {
      locate.set(`${section}::${item[ID_FIELD[section]]}`, { file: f, part, section, item });
    }
  }
}

const notes = [];
const changedFiles = new Set();
for (const d of fieldDiffs) {
  const hit = locate.get(`${d.section}::${d.id}`);
  if (!hit) {
    notes.push(`${d.section}/${d.id}.${d.field} —— 源里找不到这条, 跳过(需人工处理)`);
    continue;
  }
  const before = JSON.stringify(hit.item[d.field]);
  const after = JSON.stringify(d.current);
  if (before === after) continue;
  hit.item[d.field] = d.current;
  changedFiles.add(hit.file);
  notes.push(`${hit.file}: ${d.section}/${d.id}.${d.field} —— 回填入库产物版本`);
}

for (const f of changedFiles) {
  const p = path.join(SRC_DIR, f);
  const part = parts.get(f);
  if (!DRY) fs.writeFileSync(p, JSON.stringify(part, null, 2) + '\n', 'utf8');
}

console.log(
  (DRY ? '[dry-run] ' : '') +
    `撰写源回填 —— ${changedFiles.size} 个 part 文件、${fieldDiffs.length} 处字段差异`,
);
for (const n of notes) console.log('  - ' + n);

if (entityDiffs.length) {
  console.error('');
  console.error('✗ 有 ' + entityDiffs.length + ' 处**实体级**差异(某条只在源里或只在产物里)');
  for (const d of entityDiffs) {
    console.error(`  - ${d.section}: ${d.id} —— ${d.built === undefined ? '只在入库产物里' : '只在撰写源里'}`);
  }
  console.error('  该放哪个 part 文件是人的判断, 脚本不自动处理。');
  process.exit(1);
}

// ---- 4. 自检: 回填后应当零漂移 ----
if (!DRY) {
  const after = buildDataset(ROOT).dataset;
  const rest = diffDatasets(after, current);
  if (rest.length) {
    console.error('');
    console.error('✗ 回填后仍有 ' + rest.length + ' 处差异 —— 回填没有收敛');
    for (const d of rest.slice(0, 20)) {
      console.error(`  - ${d.section}: ${d.id}.${d.field}`);
    }
    process.exit(1);
  }
  console.log('');
  console.log('✓ 自检: 回填后产物与源已一致(零漂移)');
  console.log('  下一步: node tools/build-site-safe.mjs --check  (应当同样零漂移)');
} else {
  console.log('  (dry-run: 没有写任何文件)');
}
