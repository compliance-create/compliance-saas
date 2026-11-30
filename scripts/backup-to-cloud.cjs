#!/usr/bin/env node
/**
 * backup-to-cloud.cjs — 把整个项目备份到 minimax 云端 (修复递归 bug 版)
 *
 * 输出:
 *   1. C:\Users\Administrator\.minimax-agent-cn\projects\compliance-saas-backup-2026-09-23.zip (本地)
 *   2. D:\minimax\.minimax\workspace-backup\compliance-saas-backup-2026-09-23.zip (minimax 云端)
 *
 * 排除: node_modules, .next, .git, logs, .zip-stage, .backup-stage, dist, .turbo
 *
 * ⚠️ 关键: STAGE 放在 compliance-saas 外, 防止递归复制自身
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TIMESTAMP = new Date().toISOString().slice(0, 10); // 2026-09-23
const ZIP_NAME = `compliance-saas-backup-${TIMESTAMP}.zip`;
const MINI_ZIP = `compliance-mini-backup-${TIMESTAMP}.zip`;

// ⚠️ STAGE 必须在 ROOT 外, 防止递归
const STAGE = path.join(ROOT, '..', '.backup-stage-' + TIMESTAMP);

const EXCLUDE_DIRS  = new Set([
  'node_modules', '.next', '.git', 'logs', '.zip-stage', '.backup-stage',
  'dist', '.turbo', 'coverage', '.vercel', '.cache', '.tmp',
]);
const EXCLUDE_FILES = new Set(['build.log', 'package-lock.json.bak', '.env', '.env.live']);
const EXCLUDE_PATTERNS = [/\.log$/, /\.tsbuildinfo$/, /\.swp$/, /~$/];

const CLOUD_DIRS = [
  'D:\\minimax\\.minimax\\workspace-backup',
  'C:\\Users\\Administrator\\.minimax-agent-cn\\projects',
];

function shouldExcludeFile(rel, base) {
  if (EXCLUDE_FILES.has(base)) return true;
  for (const re of EXCLUDE_PATTERNS) if (re.test(base)) return true;
  return false;
}
function shouldExcludeDir(name) {
  return EXCLUDE_DIRS.has(name);
}

function copyDir(src, dest) {
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const e of entries) {
    const baseName = e.name;
    if (e.isDirectory()) {
      if (shouldExcludeDir(baseName)) continue;
      const srcSub = path.join(src, baseName);
      const destSub = path.join(dest, baseName);
      fs.mkdirSync(destSub, { recursive: true });
      copyDir(srcSub, destSub);
    } else {
      if (shouldExcludeFile(null, baseName)) continue;
      const destFile = path.join(dest, baseName);
      fs.copyFileSync(path.join(src, baseName), destFile);
    }
  }
}

function zipDir(srcDir, zipPath) {
  const cmd = `powershell -NoProfile -Command "Compress-Archive -Path '${srcDir}\\*' -DestinationPath '${zipPath}' -Force"`;
  try {
    execSync(cmd, { stdio: 'pipe' });
    return true;
  } catch (e) {
    return false;
  }
}

function countFiles(dir) {
  let count = 0;
  function walk(d) {
    const entries = fs.readdirSync(d, { withFileTypes: true });
    for (const e of entries) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) {
        if (shouldExcludeDir(e.name)) continue;
        walk(fp);
      } else {
        if (shouldExcludeFile(null, e.name)) continue;
        count++;
      }
    }
  }
  walk(dir);
  return count;
}

function getDirSize(dir) {
  let total = 0;
  function walk(d) {
    const entries = fs.readdirSync(d, { withFileTypes: true });
    for (const e of entries) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) {
        if (shouldExcludeDir(e.name)) continue;
        walk(fp);
      } else {
        if (shouldExcludeFile(null, e.name)) continue;
        total += fs.statSync(fp).size;
      }
    }
  }
  walk(dir);
  return total;
}

const c = (color, text) => process.stdout.write(`\x1b[${color}m${text}\x1b[0m\n`);
const green = (t) => c('32', `[✓] ${t}`);
const blue  = (t) => c('34', `[i] ${t}`);
const yellow= (t) => c('33', `[!] ${t}`);
const red   = (t) => c('31', `[✗] ${t}`);
const sep   = () => console.log('\x1b[34m──────────────────────────────────────────────\x1b[0m');

sep();
c('1;32', '  众泉咨询法商宝典 · 全量备份到 minimax 云端');
sep();

// 1. 准备暂存 (在 compliance-saas 外)
blue('[1/6] 准备暂存目录 (项目外, 防递归)...');
if (fs.existsSync(STAGE)) execSync(`rm -rf "${STAGE}"`, { shell: 'cmd.exe', stdio: 'pipe' });
fs.mkdirSync(STAGE, { recursive: true });
green(`STAGE = ${STAGE}`);

// 2. 复制主项目
blue('[2/6] 复制 compliance-saas ...');
const stageMain = path.join(STAGE, 'compliance-saas');
fs.mkdirSync(stageMain, { recursive: true });
copyDir(ROOT, stageMain);
const fileCount = countFiles(ROOT);
const totalSize = getDirSize(ROOT);
green(`compliance-saas 复制完成: ${fileCount} 个文件, ${(totalSize / 1024 / 1024).toFixed(2)} MB`);

// 3. 复制辅助项目
blue('[3/6] 复制 compliance-mini ...');
const MINI = path.join(ROOT, '..', 'compliance-mini');
let miniHas = false;
if (fs.existsSync(MINI)) {
  const stageMini = path.join(STAGE, 'compliance-mini');
  fs.mkdirSync(stageMini, { recursive: true });
  copyDir(MINI, stageMini);
  miniHas = true;
  green(`compliance-mini 复制完成`);
} else {
  yellow('compliance-mini 不存在, 跳过');
}

// 4. 打 zip
blue('[4/6] 打 zip...');
let uploaded = 0;
const mainZipPath = path.join(STAGE, ZIP_NAME);
if (zipDir(stageMain, mainZipPath)) {
  const size = (fs.statSync(mainZipPath).size / 1024 / 1024).toFixed(2);
  green(`主项目 zip: ${size} MB`);
} else {
  red('主项目打 zip 失败');
  process.exit(1);
}

if (miniHas) {
  const miniZipPath = path.join(STAGE, MINI_ZIP);
  if (zipDir(path.join(STAGE, 'compliance-mini'), miniZipPath)) {
    const size = (fs.statSync(miniZipPath).size / 1024 / 1024).toFixed(2);
    green(`辅助项目 zip: ${size} MB`);
  } else {
    yellow('辅助项目打 zip 失败, 跳过');
  }
}

// 5. 上传到所有云端位置
blue('[5/6] 上传到 minimax 云端...');
for (const dir of CLOUD_DIRS) {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(mainZipPath, path.join(dir, ZIP_NAME));
    green(`✓ ${dir}\\${ZIP_NAME}`);
    uploaded++;

    if (miniHas) {
      const miniSrc = path.join(STAGE, MINI_ZIP);
      if (fs.existsSync(miniSrc)) {
        fs.copyFileSync(miniSrc, path.join(dir, MINI_ZIP));
        green(`✓ ${dir}\\${MINI_ZIP}`);
      }
    }
  } catch (e) {
    yellow(`✗ ${dir} 失败: ${e.message}`);
  }
}

// 6. 清理
blue('[6/6] 清理暂存...');
try {
  execSync(`rm -rf "${STAGE}"`, { shell: 'cmd.exe', stdio: 'pipe' });
  green('暂存目录已清理');
} catch (e) {
  yellow(`清理失败: ${e.message}, 手动删除: ${STAGE}`);
}

sep();
c('1;32', `  ✅ 备份完成, 成功上传 ${uploaded} 个云端位置`);
sep();

console.log('\n📦 备份清单:');
console.log(`  • ${ZIP_NAME}`);
if (miniHas) console.log(`  • ${MINI_ZIP}`);

console.log('\n☁️  云端位置:');
for (const dir of CLOUD_DIRS) {
  console.log(`  • ${dir}\\${ZIP_NAME}`);
  if (miniHas) console.log(`  • ${dir}\\${MINI_ZIP}`);
}

console.log('\n📖 使用方式:');
console.log('  1. 在其他电脑打开 minimax, 进入 workspace-backup 目录');
console.log('  2. 下载 zip');
console.log('  3. 解压到任意目录 (建议 C:\\Users\\你的名字\\minimax-agent-cn\\projects\\)');
console.log('  4. 看 docs/HOW-TO-RESTORE.md (待生成)');