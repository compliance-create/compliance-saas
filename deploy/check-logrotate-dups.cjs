#!/usr/bin/env node
// =====================================================
// logrotate 规则重复登记检查 (2026-11-21)
// =====================================================
// 查什么:
//   /etc/logrotate.d 下如果**两个规则管同一个日志文件**, logrotate 会报
//   "duplicate log entry" 然后**整轮轮转都不做** —— 不只是那一个文件不转,
//   是所有服务的日志都不转。于是「日志保留 90 天」这个对外承诺悄悄落空,
//   而且磁盘只涨不消。
//
// 为什么不用 `logrotate -d /etc/logrotate.d` 干这件事:
//   线上那个命令跑不起来(见部署日志里的「没跑通」), 而且它在部分 logrotate
//   版本上干脆不接受目录参数 —— 用它当唯一判据, 等于把检查交给运气。
//   本脚本**不依赖 logrotate**, 自己解析配置找出重复, 结论稳定且可离线测试。
//
// 用法: node deploy/check-logrotate-dups.cjs [目录]
//   默认目录 /etc/logrotate.d
// 退出码:
//   0 = 没有重复登记
//   1 = 有重复登记(标准输出里逐条列出: 重复的日志路径 ← 声明它的规则文件)
//   2 = 用法错误 / 目录读不了
// =====================================================
'use strict';

const fs = require('fs');
const path = require('path');

const DIR = process.argv[2] || '/etc/logrotate.d';

/**
 * logrotate 跳过的扩展名(taboo 列表)。
 * 这些文件 logrotate 自己不会读, 我们也不该把它们算进来。
 */
const TABOO_EXT = [
  'rpmsave', 'rpmorig', 'rpmnew', 'swp', 'dpkg-old', 'dpkg-dist',
  'dpkg-bak', 'dpkg-new', 'cfsaved', 'ucf-old', 'ucf-dist', 'ucf-new',
  'disabled', '~',
];

/** 脚本块标记: 这些行到 endscript 之间是 shell 脚本, 不能当配置解析 */
const SCRIPT_OPENERS = ['postrotate', 'prerotate', 'preremove', 'lastaction', 'firstaction'];

/**
 * 从一份 logrotate 配置里抽出「被管理的日志路径」。
 *
 * 形如:
 *   /var/log/nginx/*.log {            ← 单路径
 *   /var/log/a.log /var/log/b.log {   ← 一行多路径
 *   /var/log/c.log                    ← 路径与 { 分两行
 *   {
 *
 * 注意:
 *   - `olddir /var/log/old`、`create 0644 www-data adm` 这类**不是**日志路径
 *     (它们不以 { 结尾), 要排除。
 *   - postrotate/prerotate 脚本块里的内容是 shell, 里面可能有 { } 和路径,
 *     必须整体跳过, 否则会把脚本里的字符串当成日志路径。
 *
 * @param {string} text
 * @returns {string[]}
 */
function parseLogPaths(text) {
  const lines = text.split(/\r?\n/);
  const paths = [];
  let inScript = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;

    if (inScript) {
      if (line === 'endscript') inScript = false;
      continue;
    }
    if (SCRIPT_OPENERS.includes(line)) {
      inScript = true;
      continue;
    }

    // 形如: <path>... {
    let m = line.match(/^((?:\/[^\s{]+\s+)*\/[^\s{]+)\s*\{$/);
    if (m) {
      for (const p of m[1].split(/\s+/)) if (p.startsWith('/')) paths.push(p);
      continue;
    }
    // 形如: <path>   (下一行只有一个 "{")
    m = line.match(/^((?:\/[^\s{]+\s+)*\/[^\s{]+)$/);
    if (m) {
      const next = (lines[i + 1] || '').trim();
      if (next === '{') {
        for (const p of m[1].split(/\s+/)) if (p.startsWith('/')) paths.push(p);
      }
    }
  }
  return paths;
}

/** 这个文件 logrotate 会不会读 */
function isScanned(name) {
  if (name.startsWith('.')) return false;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return true; // 没有扩展名 → logrotate 会读
  const ext = name.slice(dot + 1);
  return !TABOO_EXT.includes(ext);
}

/**
 * 主检查
 * @param {string} dir
 * @returns {{ ok: boolean, duplicates: Array<{path: string, files: string[]}>, files: number }}
 */
function check(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    const err = new Error(`读不了目录 ${dir}: ${e.message}`);
    err.code = 'DIR';
    throw err;
  }
  const owners = new Map(); // 日志路径 → 声明它的规则文件
  let scanned = 0;

  for (const ent of entries) {
    if (!ent.isFile()) continue;
    if (!isScanned(ent.name)) continue;
    const full = path.join(dir, ent.name);
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      continue; // 读不了就跳过, 别因为一个坏文件把整个检查搞挂
    }
    scanned++;
    for (const p of parseLogPaths(text)) {
      if (!owners.has(p)) owners.set(p, []);
      const list = owners.get(p);
      if (!list.includes(ent.name)) list.push(ent.name);
    }
  }

  const duplicates = [];
  for (const [p, files] of owners) {
    if (files.length > 1) duplicates.push({ path: p, files });
  }
  duplicates.sort((a, b) => a.path.localeCompare(b.path));
  return { ok: duplicates.length === 0, duplicates, files: scanned };
}

function main(argv) {
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log('用法: node deploy/check-logrotate-dups.cjs [目录]  (默认 /etc/logrotate.d)');
    return 0;
  }
  let r;
  try {
    r = check(DIR);
  } catch (e) {
    console.error('[logrotate-dups] ' + e.message);
    return 2;
  }
  if (r.ok) {
    console.log(`[logrotate-dups] 扫了 ${r.files} 个规则文件, 没有重复登记`);
    return 0;
  }
  console.error(`[logrotate-dups] 发现 ${r.duplicates.length} 个日志路径被多个规则登记 —— logrotate 会因此跳过整轮轮转:`);
  for (const d of r.duplicates) {
    console.error(`  ${d.path}  ←  ${d.files.join(', ')}`);
  }
  console.error('  处理办法: 把其中一份挪出 ' + DIR + '(比如挪到 /etc/logrotate.d.disabled-by-compliance-saas/)');
  return 1;
}

module.exports = { parseLogPaths, isScanned, check, TABOO_EXT };

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}
