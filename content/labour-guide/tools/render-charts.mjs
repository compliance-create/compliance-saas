#!/usr/bin/env node
// =====================================================
// 把书里的流程图渲染成 PNG 资产
//
// ⚠ 为什么必须自己渲染: 流程图是 PDF 里的**矢量图**, pdftotext 抽不出图内文字,
//    所以流程图的"文字内容"没有结构化数据可用 —— 只能出图。
//    (表 1-1 那类**表格**则是真文字, 已经结构化进 tables.json。)
//
// 渲染方式: Windows WinRT 的 Windows.Data.Pdf(系统自带, 不装任何依赖)。
//
// 用法: node render-charts.mjs <pdf路径> <charts.json> <输出目录>
// =====================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PDF = path.resolve(process.argv[2] || '');
const CHARTS = path.resolve(process.argv[3] || path.resolve(__dirname, '..', 'data', 'charts.json'));
const OUT = path.resolve(process.argv[4] || path.resolve(__dirname, '..', 'assets', 'charts'));

if (!PDF || !fs.existsSync(PDF)) {
  console.error(`找不到 PDF: ${PDF}`);
  process.exit(1);
}

const charts = JSON.parse(fs.readFileSync(CHARTS, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });

// ---------- PowerShell 渲染脚本(临时文件) ----------
// ⚠ 这个 .ps1 必须是**纯 ASCII**: PS 5.1 按 ANSI 解析 .ps1, 中文字节会被解成
//   乱码, 乱码里可能混进引号/反引号, 把脚本解析打断(报错指向 token 位置,
//   看不出是编码问题)。中文一律走 JSON 配置文件。
const ps = `
param([string]$Cfg)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await($op, $type) {
  $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
  $t.Result
}
function AwaitAction($op) {
  $m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
  })[0]
  $t = $m.Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
}

$cfg = Get-Content -LiteralPath $Cfg -Raw -Encoding UTF8 | ConvertFrom-Json
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($cfg.pdf)) ([Windows.Storage.StorageFile])
$doc  = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])

foreach ($job in $cfg.jobs) {
  $idx = [int]$job.page - 1
  if ($idx -lt 0 -or $idx -ge $doc.PageCount) { throw "page out of range: $($job.page)" }
  $page = $doc.GetPage($idx)
  $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $opts.DestinationWidth = [uint32]$cfg.width
  $fs = [System.IO.File]::Create($job.out)
  try {
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
    AwaitAction ($page.RenderToStreamAsync($stream, $opts))
  } finally {
    $fs.Close()
  }
}
Write-Output ("rendered=" + $cfg.jobs.Count)
`;

// ⚠ 临时脚本放系统临时目录, **不放资产目录** —— 资产目录要进交付包,
//    里面混着 .ps1/.json 临时件会被打进 zip。
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-render-'));
const psPath = path.join(TMP, '_render.ps1');
const cfgPath = path.join(TMP, '_render.json');
fs.writeFileSync(psPath, ps, 'utf8');

// ---------- 生成渲染任务 ----------
// ⚠ 文件名必须**纯 ASCII**(chart-01.png …):
//    `scripts/make-zip.cjs` 打完包会硬守卫"条目名必须全是 ASCII",
//    带中文的 PNG 名字会**直接让打包失败**(部署中断)。
//    中文标题留在 manifest 的 name 字段里(内容可以是中文)。
const jobs = charts.map((c, i) => {
  const id = `chart-${String(i + 1).padStart(2, '0')}`;
  return {
    page: c.pdfPage,
    out: path.join(OUT, `${id}.png`),
    name: c.name,
    chapterId: c.chapterId,
  };
});
fs.writeFileSync(cfgPath, JSON.stringify({ pdf: PDF, width: 1700, jobs }, null, 2), 'utf8');

// ---------- 执行 ----------
console.log(`渲染 ${jobs.length} 张流程图 (PDF 页码来自正文抽取) ...`);
try {
  // ⚠ -File 必须给**绝对路径**: 相对路径会被 PowerShell 相对于自己的工作目录解析
  const out = execFileSync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve(psPath), '-Cfg', cfgPath],
    { cwd: OUT, encoding: 'utf8', timeout: 600000 },
  );
  console.log(out.trim());
} catch (e) {
  console.error('渲染失败:', e.message);
  console.error(e.stdout || '', e.stderr || '');
  process.exit(1);
}

// ---------- 清理临时脚本 + 生成清单 ----------
fs.rmSync(TMP, { recursive: true, force: true });

const manifest = charts.map((c, i) => {
  const id = `chart-${String(i + 1).padStart(2, '0')}`;
  const file = `${id}.png`;
  const p = path.join(OUT, file);
  return {
    id,
    name: c.name,
    file,
    chapterId: c.chapterId,
    partNo: c.partNo,
    partName: c.partName,
    chapterNo: c.chapterNo,
    chapterName: c.chapterName,
    pdfPage: c.pdfPage,
    bytes: fs.existsSync(p) ? fs.statSync(p).size : 0,
    // Next 只服务**根目录**的 public/, 这里放在 content/ 下不会被自动对外服务。
    // 需要对外时: node tools/publish-charts.mjs  复制到 <repo>/public/charts/
    servedAs: `/charts/${file}`,
  };
});

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log(`\n✓ ${manifest.length} 张流程图已渲染, 清单: assets/charts/manifest.json`);
const total = manifest.reduce((s, m) => s + m.bytes, 0);
console.log(`  总大小: ${(total / 1024 / 1024).toFixed(2)} MB`);
const bad = manifest.filter((m) => m.bytes < 5000);
if (bad.length) console.log(`⚠ ${bad.length} 张图片过小, 可能是空白页: ${bad.map((b) => b.name).join(', ')}`);
