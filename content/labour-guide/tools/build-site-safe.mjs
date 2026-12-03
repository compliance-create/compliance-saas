#!/usr/bin/env node
/**
 * =====================================================
 * 展示层数据集构建器
 *
 * 把各篇撰写的自有表述 (data/site-safe/part-N.json) + 已定稿的重绘图表
 * 合并成 **唯一允许进站的** 数据集: datasets/5-site-safe.json
 *
 * ⚠ 边界(见 docs/COPYRIGHT.md):
 *    内部素材层 datasets/1..4 保留书内原文, 只供检索与 AI 端口使用, 不公开。
 *    本数据集里的每一句文字都是"回到法律依据重新组织"的自有表述。
 *    流程图是本方自绘版式 (assets/charts-redrawn/*.svg), 不是书里的扫描图。
 *
 * 用法: node tools/build-site-safe.mjs          # 生成并写入 datasets/5-site-safe.json
 *       node tools/build-site-safe.mjs --check  # 只比对不写: 与已入库产物有差异就报红(exit 1)
 *       node tools/build-site-safe.mjs --root <dir>   # 在别的目录上构建(守卫用合成树自测)
 * =====================================================
 *
 * ⚠⚠ 为什么要 --check 模式(2026-12-03):
 *   `datasets/5-site-safe.json` 是**入库产物**, 而 `data/site-safe/part-N.json` 是
 *   **本地撰写源**(版权红线, 不入公开仓库)。两者一旦不同步, 后果是:
 *     · 谁在本地跑一次构建, 就会用**陈旧的撰写源覆盖掉已人工修订的入库产物** ——
 *       已经改准的事实(产假天数之类)会退回旧值, 条号修正也会被冲掉;
 *     · 而且这个覆盖**没有任何提示**, 产物看起来一切正常。
 *   → --check 把「产物与源是否同步」变成**可机械判定**的事:
 *     构建一次到内存里, 与入库产物逐条比, 不一致就报红并列出差异。
 *   → 仓库守卫 tests/unit/site-safe-drift.test.cjs 会调这个模式(源在本地时)。
 *
 * ⚠ 构建逻辑在 tools/lib/site-safe-build.mjs —— 回填脚本也用它,
 *   两边必须用同一套归一规则。
 * =====================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildDataset, diffDatasets } from './lib/site-safe-build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// ⚠ --root: 在别的目录上构建(守卫用**合成树**自测 CLI 行为, 不碰真数据)
const rootArgIdx = process.argv.indexOf('--root');
const ROOT =
  rootArgIdx !== -1 && process.argv[rootArgIdx + 1]
    ? path.resolve(process.argv[rootArgIdx + 1])
    : path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'datasets', '5-site-safe.json');

const { dataset, serialized, partFiles } = buildDataset(ROOT);
const chapters = dataset.chapters;
const tools = dataset.tools;
const charts = dataset.charts;
const risks = dataset.risks;
const laws = dataset.laws;

// ---- 出厂自检: 产物里不许再出现中文条号 ----
// ⚠ 守卫的同一口径(见 tests/unit/citation-numeral.test.cjs)。
//   脚本自检 + 仓库守卫两道, 任何一道都能拦住「中文条号漏到页面上」。
const cnHits = [...new Set(serialized.match(/第[零〇一二两三四五六七八九十百千万]+条/g) || [])];
if (cnHits.length) {
  console.error('✗ 产物里还有中文条号: ' + cnHits.join(' '));
  console.error('  展示层是公开页面的唯一数据源 —— 中文条号会直接印给客户。');
  console.error('  修法: 在 data/site-safe/part-N.json 里把条号改成阿拉伯, 或让 normalizeTextFields 覆盖到那个字段。');
  process.exit(1);
}

// ---- 模式: 写入 或 只比对 ----
const CHECK_ONLY = process.argv.includes('--check');

if (CHECK_ONLY) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (current === serialized) {
    console.log('✓ 展示层产物与撰写源一致(无漂移)');
    console.log(`  ${OUT}`);
    process.exit(0);
  }
  if (!current) {
    console.error('✗ 入库产物不存在: ' + OUT);
    process.exit(1);
  }
  const diffs = diffDatasets(dataset, JSON.parse(current));
  console.error('✗ 展示层产物与撰写源**已漂移** —— ' + diffs.length + ' 处差异');
  console.error('  入库产物: ' + OUT);
  console.error('  撰写源  : data/site-safe/part-N.json');
  for (const d of diffs.slice(0, 60)) {
    console.error(`  - ${d.section}: ${d.id}.${d.field}`);
    console.error(`      入库: ${String(JSON.stringify(d.current)).slice(0, 160)}`);
    console.error(`      源  : ${String(JSON.stringify(d.built)).slice(0, 160)}`);
  }
  if (diffs.length > 60) console.error(`  ...(还有 ${diffs.length - 60} 处)`);
  console.error('');
  console.error('  ⚠ 别直接跑构建覆盖 —— 那会用陈旧源冲掉已修订的事实。');
  console.error('  正确做法: node tools/backfill-site-safe-source.mjs  (把差异回填进撰写源)');
  console.error('            然后再跑一次 --check, 应当零漂移。');
  process.exit(1);
}

fs.writeFileSync(OUT, serialized, 'utf8');
console.log('✓ 展示层数据集 -> datasets/5-site-safe.json');
console.log('  (条号出厂自检: 产物里没有中文条号 ✓)');
console.log(
  `  章节 ${chapters.length} / 范本 ${tools.length} / 图表 ${charts.length} / 风险 ${risks.length} / 法条 ${laws.length}`,
);
console.log(`  文件大小 ${(fs.statSync(OUT).size / 1024).toFixed(1)} KB`);
console.log(`  撰写源 ${partFiles.length} 个 part 文件`);
