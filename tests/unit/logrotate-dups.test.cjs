#!/usr/bin/env node
// =====================================================
// logrotate 规则重复登记检查器 · 单测 (2026-11-21)
// =====================================================
// 守什么:
//   「两个规则管同一个日志文件」会让 logrotate **整轮轮转都不做** ——
//   不只是那一个文件不转, 是所有服务的日志都不转。
//   于是「日志保留 90 天」这个对外承诺悄悄落空, 磁盘只涨不消。
//
//   为什么不用 `logrotate -d /etc/logrotate.d` 当判据:
//   线上那条命令跑不起来(部署日志里的「没跑通」), 而且部分 logrotate 版本
//   不接受目录参数 —— 用它当唯一判据 = 把检查交给运气。
//   所以自己解析配置, 结论稳定、可离线测试。
//
// 反证: 每个用例都有「改坏的副本」—— 改坏后必须能被抓出来。
// 恒真的检查等于没有检查。
//
// 用法: node tests/unit/logrotate-dups.test.cjs
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const CHECKER = path.join(ROOT, 'deploy', 'check-logrotate-dups.cjs');
const WORK = path.join(os.tmpdir(), 'zq-logrotate-dups-test');

let PASS = 0,
  FAIL = 0;
const ok = (m) => {
  PASS++;
  console.log('  PASS  ' + m);
};
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d) console.log('        ' + d);
};
const assert = (cond, m, d) => (cond ? ok(m) : bad(m, d));

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

/** 写一份夹具目录: { 文件名: 内容 } */
function makeFixture(files) {
  rmrf(WORK);
  fs.mkdirSync(WORK, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(WORK, name), content);
  }
  return WORK;
}

// 直接 require 检查器(同一进程, 快); CLI 行为单独跑一次
const mod = require(CHECKER);

console.log('\n▶ logrotate 规则重复登记检查器');

// ---- 1. 解析: 基本形态 ----
{
  const p = mod.parseLogPaths('/var/log/nginx/*.log {\n  daily\n  rotate 90\n}\n');
  assert(p.length === 1 && p[0] === '/var/log/nginx/*.log', '1.1 抽出单条日志路径', JSON.stringify(p));
}
{
  const p = mod.parseLogPaths('/var/log/a.log /var/log/b.log {\n  daily\n}\n');
  assert(
    p.length === 2 && p.includes('/var/log/a.log') && p.includes('/var/log/b.log'),
    '1.2 一行多路径都抽出来',
    JSON.stringify(p),
  );
}
{
  const p = mod.parseLogPaths('/var/log/c.log\n{\n  daily\n}\n');
  assert(p.length === 1 && p[0] === '/var/log/c.log', '1.3 路径与 { 分两行也抽得到', JSON.stringify(p));
}
{
  // olddir / create 不是「被管理的日志路径」—— 误判会导致假重复
  const p = mod.parseLogPaths(
    '/var/log/x.log {\n  olddir /var/log/old-x\n  create 0644 www-data adm\n  rotate 90\n}\n',
  );
  assert(p.length === 1 && p[0] === '/var/log/x.log', '1.4 olddir/create 不算日志路径', JSON.stringify(p));
}
{
  // postrotate 脚本块里出现的路径不能被当成日志路径
  const p = mod.parseLogPaths(
    [
      '/var/log/real.log {',
      '  postrotate',
      '    /usr/bin/logger /var/log/fake-in-script.log {',
      '  endscript',
      '}',
    ].join('\n'),
  );
  assert(
    p.length === 1 && p[0] === '/var/log/real.log',
    '1.5 postrotate 脚本块里的路径不算',
    JSON.stringify(p),
  );
}
{
  // 注释行不算
  const p = mod.parseLogPaths('# /var/log/commented.log {\n/var/log/real2.log {\n}\n');
  assert(p.length === 1 && p[0] === '/var/log/real2.log', '1.6 注释行不算', JSON.stringify(p));
}

// ---- 2. taboo 扩展名 ----
{
  assert(mod.isScanned('nginx'), '2.1 无扩展名的文件 logrotate 会读');
  assert(mod.isScanned('compliance-saas'), '2.2 compliance-saas 会被读');
  assert(!mod.isScanned('nginx.disabled'), '2.3 .disabled 是 taboo 扩展名 → 不读');
  assert(!mod.isScanned('.hidden'), '2.4 点开头的文件不读');
  assert(!mod.isScanned('foo.rpmsave'), '2.5 .rpmsave 不读');
}

// ---- 3. 端到端: 无重复 / 有重复 ----
{
  const dir = makeFixture({
    'a.conf': '/var/log/app/*.log {\n  daily\n  rotate 90\n}\n',
    'b.conf': '/var/log/nginx/*.log {\n  daily\n  rotate 90\n}\n',
  });
  const r = mod.check(dir);
  assert(r.ok === true, '3.1 两份规则管不同文件 → 无重复', JSON.stringify(r.duplicates));
}
{
  const dir = makeFixture({
    'a.conf': '/var/log/app/*.log {\n  daily\n  rotate 90\n}\n',
    'c.conf': '/var/log/app/*.log {\n  daily\n  rotate 14\n}\n',
  });
  const r = mod.check(dir);
  assert(r.ok === false, '3.2 两份规则管同一个文件 → 报重复');
  assert(r.duplicates.length === 1, '3.3 重复项正好 1 条', JSON.stringify(r.duplicates));
  assert(
    r.duplicates[0].path === '/var/log/app/*.log' &&
      r.duplicates[0].files.includes('a.conf') &&
      r.duplicates[0].files.includes('c.conf'),
    '3.4 重复项列出了两个声明方',
    JSON.stringify(r.duplicates),
  );
}
{
  // taboo 文件里的重复不该算
  const dir = makeFixture({
    'a.conf': '/var/log/app/*.log {\n  daily\n}\n',
    'old.disabled': '/var/log/app/*.log {\n  daily\n}\n',
  });
  const r = mod.check(dir);
  assert(r.ok === true, '3.5 taboo 文件里的重复不算', JSON.stringify(r.duplicates));
}

// ---- 4. CLI 行为: 退出码 ----
{
  const dir = makeFixture({
    'a.conf': '/var/log/app/*.log {\n  daily\n}\n',
    'c.conf': '/var/log/app/*.log {\n  daily\n}\n',
  });
  let code = 0;
  let out = '';
  try {
    out = execFileSync(process.execPath, [CHECKER, dir], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    code = e.status === undefined ? -1 : e.status;
    out = (e.stdout || '') + (e.stderr || '');
  }
  assert(code === 1, '4.1 CLI 有重复时退出码 1', '实际=' + code);
  assert(out.includes('/var/log/app/*.log'), '4.2 CLI 打印了重复的路径', out.slice(0, 300));
}
{
  const dir = makeFixture({
    'a.conf': '/var/log/app/*.log {\n  daily\n}\n',
    'b.conf': '/var/log/nginx/*.log {\n  daily\n}\n',
  });
  let code = 0;
  let out = '';
  try {
    out = execFileSync(process.execPath, [CHECKER, dir], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    code = e.status === undefined ? -1 : e.status;
    out = (e.stdout || '') + (e.stderr || '');
  }
  assert(code === 0, '4.3 CLI 无重复时退出码 0', '实际=' + code + ' out=' + out.slice(0, 200));
}
{
  // 目录不存在 → 退出码 2(不能当成"没重复"!)
  let code = 0;
  try {
    execFileSync(process.execPath, [CHECKER, path.join(WORK, 'no-such-dir')], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (e) {
    code = e.status === undefined ? -1 : e.status;
  }
  assert(code === 2, '4.4 目录读不了 → 退出码 2(不许静默当通过)', '实际=' + code);
}

// ---- 5. 反证: 检查器不是恒真的 ----
{
  // 改坏副本: 把其中一个重复文件删掉 → 必须不再报重复
  const dir = makeFixture({
    'a.conf': '/var/log/app/*.log {\n  daily\n}\n',
    'c.conf': '/var/log/app/*.log {\n  daily\n}\n',
  });
  const before = mod.check(dir);
  fs.rmSync(path.join(dir, 'c.conf'));
  const after = mod.check(dir);
  assert(
    before.ok === false && after.ok === true,
    '5.1 删掉重复方后不再报重复(证明检查会跟着数据变)',
    `before=${before.ok} after=${after.ok}`,
  );
}
{
  // 改坏副本: 解析器被改坏(路径不抽了) → 重复就检不出来 → CLI 就不再退 1
  // ⚠ 顺序很重要: makeFixture 会清空 WORK, 所以必须**先建夹具再写改坏副本**,
  //   反过来会把改坏副本一起删掉(node 找不到文件 → 退出码 1 → 反证假装失败)。
  const dir = makeFixture({
    'a.conf': '/var/log/app/*.log {\n  daily\n}\n',
    'c.conf': '/var/log/app/*.log {\n  daily\n}\n',
  });
  const tmpChecker = path.join(dir, 'broken-checker.cjs');
  const src = fs.readFileSync(CHECKER, 'utf8');
  fs.writeFileSync(tmpChecker, src.replace(/paths\.push\(p\)/g, 'void p'));
  let code = 0;
  let out = '';
  try {
    out = execFileSync(process.execPath, [tmpChecker, dir], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    code = e.status === undefined ? -1 : e.status;
    out = (e.stdout || '') + (e.stderr || '');
  }
  assert(
    code === 0,
    '5.2 解析器改坏 → 检查失效(证明检查器真的在干活)',
    '实际=' + code + ' out=' + out.slice(0, 200),
  );
}

rmrf(WORK);

console.log('\n  通过 ' + PASS + ' / 失败 ' + FAIL);
process.exit(FAIL === 0 ? 0 : 1);
