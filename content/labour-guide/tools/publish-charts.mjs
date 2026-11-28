#!/usr/bin/env node
/**
 * 可选: 把**自绘流程图**复制到仓库根目录的 public/charts/, 让 Next.js 能直接对外服务。
 *
 * ⚠⚠ 只复制 assets/charts-redrawn/ 里的自绘 SVG —— **绝不复制 assets/charts/**。
 *   assets/charts/*.png 是从书里渲染出来的扫描图, 是作者的原创图示作品;
 *   本站没有该书的授权且页面公开可见, 把它发布出去 = 直接复制受保护作品。
 *   本脚本刻意不接受任何指向 assets/charts 的参数, 防止误用。
 *
 * ⚠ 为什么默认不复制:
 *   - Next.js 只服务**根目录**的 public/, `content/labour-guide/assets/` 不会被自动服务;
 *   - 但往根 public/ 里塞图会让每次部署包变大(public/ 只排除了 public/docs);
 *   - 所以默认"数据留在 content/ 下", 要对外时再显式跑这个脚本。
 *
 * ⚠ 复制出来的文件名保持 ASCII(chart-01.svg …) —— 见 AGENTS.md 关于打包条目名必须是 ASCII 的硬守卫。
 *
 * 用法: node tools/publish-charts.mjs [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');            // content/labour-guide
const REPO = path.resolve(ROOT, '..', '..');           // compliance-saas
const SRC = path.join(ROOT, 'assets', 'charts-redrawn');
const DST = path.join(REPO, 'public', 'charts');
const DRY = process.argv.includes('--dry-run');

// 任何试图指向书的扫描图目录的入参都直接拒绝
for (const arg of process.argv.slice(2)) {
  if (arg.includes('charts/') && !arg.includes('charts-redrawn')) {
    console.error(`拒绝: 不能发布书里的扫描图(${arg})。只允许 assets/charts-redrawn/ 的自绘图。`);
    process.exit(1);
  }
}

if (!fs.existsSync(SRC)) {
  console.error(`找不到自绘图目录: ${SRC}\n先跑 node tools/render-redrawn-charts.mjs`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
if (!DRY) fs.mkdirSync(DST, { recursive: true });

let copied = 0;
let bytes = 0;
for (const m of manifest) {
  const src = path.join(SRC, m.file);
  if (!fs.existsSync(src)) {
    console.error(`⚠ 缺文件: ${m.file}`);
    continue;
  }
  const dst = path.join(DST, m.file);
  if (!DRY) fs.copyFileSync(src, dst);
  copied++;
  bytes += m.bytes;
}

console.log(`${DRY ? '[dry-run] ' : ''}复制自绘 SVG ${copied}/${manifest.length} 张 -> ${path.relative(REPO, DST)}`);
console.log(`合计 ${(bytes / 1024).toFixed(1)} KB`);
if (!DRY) {
  console.log('提示: 这些 SVG 会进交付包(public/docs 之外的 public/ 不被排除), 体积增加上面这个量。');
  console.log('提示: assets/charts/ 里的书页扫描图**没有**被复制 —— 那是有版权的, 不能对外。');
}
