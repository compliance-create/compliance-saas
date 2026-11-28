#!/usr/bin/env node
/**
 * =====================================================
 * 一键跑完本目录的全部守卫
 *
 * ⚠ 每个守卫的**工作目录要求不一样**, 这里是按各自的要求分别 spawn:
 *   · check-charts / check-tools  -> cwd = tools/   (它们按 ../data 定位)
 *   · run-ai-guard               -> cwd = 仓库根    (ai/datasets.ts 用 process.cwd() 找数据集)
 *   · 其余                        -> cwd = 本目录    (按 __dirname 定位)
 *
 * verify-assessment.mjs 需要原书 PDF 路径, 属于本机校验, 不进这条链。
 *
 * 用法: node content/labour-guide/tools/verify-all.mjs
 * 退出码: 0 = 全部通过; 1 = 有守卫判红
 * =====================================================
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = __dirname;
const ROOT = path.resolve(TOOLS, '..');           // content/labour-guide
const REPO = path.resolve(ROOT, '..', '..');       // 仓库根

const SUITE = [
  { script: 'verify.mjs', cwd: ROOT, desc: '四大件结构 30 项' },
  { script: 'check-charts.mjs', cwd: TOOLS, desc: '流程图索引 33/33' },
  { script: 'check-tools.mjs', cwd: TOOLS, desc: '实用工具索引 56/56' },
  { script: 'verify-datasets.mjs', cwd: ROOT, desc: '数据集 39 项' },
  { script: 'verify-site-safe.mjs', cwd: ROOT, desc: '★展示层合规(含 6 条反证)' },
  { script: 'run-ai-guard.mjs', cwd: REPO, desc: '★AI 端口守卫(含反证)' },
];

const results = [];
for (const g of SUITE) {
  const file = path.join(TOOLS, g.script);
  if (!fs.existsSync(file)) {
    results.push({ ...g, code: 127, note: '脚本不存在' });
    continue;
  }
  process.stdout.write(`\n──────── ${g.script} (${g.desc}) ────────\n`);
  const r = spawnSync(process.execPath, [file], { cwd: g.cwd, stdio: 'inherit' });
  results.push({ ...g, code: r.status ?? 1 });
}

console.log('\n════════ 守卫汇总 ════════');
let failed = 0;
for (const r of results) {
  const mark = r.code === 0 ? '✅' : '❌';
  if (r.code !== 0) failed++;
  console.log(`  ${mark} ${r.script.padEnd(24)} ${r.desc}${r.note ? ' — ' + r.note : ''}`);
}
console.log('');
if (failed) {
  console.log(`❌ ${failed} 个守卫未通过。`);
  process.exit(1);
}
console.log('✅ 全部守卫通过。');
