#!/usr/bin/env node
// =====================================================
// cleanup.cjs 备份目录合同清理 实跑验证
// 用真实脚本 + 真实文件系统, 不 mock
// =====================================================
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const WORK = path.join(require('os').tmpdir(), 'zq-cleanup-test-work');
const SRC = path.join(__dirname, '..', '..', 'scripts', 'cleanup.cjs');
// 保留期策略表 (2026-11-19): cleanup.cjs 的期限不再写死在代码里, 一律从
// scripts/retention-policy.cjs 读 → 夹具里必须一起放策略表, 否则脚本启动就
// require 失败, 测的就不是同一套逻辑了。
const POLICY_SRC = path.join(__dirname, '..', '..', 'scripts', 'retention-policy.cjs');

let PASS = 0, FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS  ' + m); };
const bad = (m, d) => { FAIL++; console.log('  FAIL  ' + m); if (d) console.log('        ' + d); };
const assert = (cond, m, d) => (cond ? ok(m) : bad(m, d));
const assertGone = (p, m) => assert(!fs.existsSync(p), m, '文件还在: ' + p);
const assertExists = (p, m) => assert(fs.existsSync(p), m, '文件不见了: ' + p);

function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }
function mk(p) { fs.mkdirSync(p, { recursive: true }); }
function touch(p, ageHours = 0) {
  fs.writeFileSync(p, 'x');
  if (ageHours) {
    const t = new Date(Date.now() - ageHours * 3600 * 1000);
    fs.utimesSync(p, t, t);
  }
}

console.log('源脚本:', SRC);
if (!fs.existsSync(SRC)) { console.log('源脚本不存在!'); process.exit(1); }

// ---- 搭场景 ----
rmrf(WORK);
const APP = path.join(WORK, 'compliance-saas');
const BAK = path.join(WORK, 'compliance-saas.bak.20260101-000000');
const OTHER = path.join(WORK, 'compliance-saas-other');
mk(path.join(APP, 'scripts'));
mk(path.join(APP, '.cache', 'contract-review'));
mk(path.join(BAK, '.cache', 'contract-review'));
mk(path.join(OTHER, '.cache', 'contract-review'));

fs.copyFileSync(SRC, path.join(APP, 'scripts', 'cleanup.cjs'));
fs.copyFileSync(POLICY_SRC, path.join(APP, 'scripts', 'retention-policy.cjs'));

const oldDoc = path.join(APP, '.cache', 'contract-review', 'old.docx');       // 25 小时前
const freshDoc = path.join(APP, '.cache', 'contract-review', 'fresh.docx');   // 刚上传
const bakDoc = path.join(BAK, '.cache', 'contract-review', 'bak.docx');       // 备份里的, 很新
const bakTxt = path.join(BAK, '.cache', 'contract-review', 'note.txt');       // 非 docx
const otherDoc = path.join(OTHER, '.cache', 'contract-review', 'other.docx'); // 非备份目录
touch(oldDoc, 25);
touch(freshDoc);
touch(bakDoc);
touch(bakTxt);
touch(otherDoc);

console.log('\n执行 node cleanup.cjs ...');
let out = '', rc = 0;
try {
  out = execFileSync(process.execPath, [path.join(APP, 'scripts', 'cleanup.cjs')], {
    encoding: 'utf8', cwd: APP,
  });
} catch (e) {
  rc = e.status ?? 1;
  out = (e.stdout || '') + (e.stderr || '');
}
console.log('  输出:', out.trim() || '(无)');
assert(rc === 0, 'A.1 脚本退出码为 0', '退出码=' + rc);

console.log('\n断言:');
assertGone(oldDoc, 'A.2 APP_DIR 里 25 小时的旧合同被清掉');
assertExists(freshDoc, 'A.3 APP_DIR 里刚上传的合同保留(24h TTL 内)');
assertGone(bakDoc, 'A.4 备份目录里的合同原件被清掉(不设 TTL)');
assertExists(bakTxt, 'A.5 备份目录里的非 docx 文件不受影响');
assertExists(otherDoc, 'A.6 非备份目录(compliance-saas-other)不受影响');
assert(/备份合同/.test(out), 'A.7 输出里报告了备份合同清理数量');

console.log('\n--- 二次执行(幂等) ---');
rc = 0;
try {
  out = execFileSync(process.execPath, [path.join(APP, 'scripts', 'cleanup.cjs')], {
    encoding: 'utf8', cwd: APP,
  });
} catch (e) { rc = e.status ?? 1; out = (e.stdout || '') + (e.stderr || ''); }
assert(rc === 0, 'B.1 二次执行退出码 0');
assertGone(bakDoc, 'B.2 备份合同不会复活');
assertExists(freshDoc, 'B.3 新合同仍在');

console.log('\n--- 备份目录没有 .cache 时不崩 ---');
const BAK2 = path.join(WORK, 'compliance-saas.bak.20260202-000000');
mk(BAK2);
rc = 0;
try {
  execFileSync(process.execPath, [path.join(APP, 'scripts', 'cleanup.cjs')], {
    encoding: 'utf8', cwd: APP,
  });
} catch (e) { rc = e.status ?? 1; }
assert(rc === 0, 'C.1 没有缓存目录的备份不影响执行');

// =====================================================
// D ~ H: 2026-11-19 新增 (保留期策略 / 备份目录用户数据)
// =====================================================

/** 跑一次 cleanup.cjs, 返回 { out, rc } */
function runCleanup() {
  let out = '', rc = 0;
  try {
    out = execFileSync(process.execPath, [path.join(APP, 'scripts', 'cleanup.cjs')], {
      encoding: 'utf8', cwd: APP,
    });
  } catch (e) {
    rc = e.status ?? 1;
    out = (e.stdout || '') + (e.stderr || '');
  }
  return { out, rc };
}

console.log('\n--- D 备份目录里的用户数据(合规报告/法律文书)必须被清掉 ---');
// 背景 (风险 #5): 部署第 3 步 `mv "$APP_DIR" "$BACKUP_DIR"` 会把整个应用目录
//   连同 storage/ 搬进备份目录。以前的清理只扫当前目录 → 备份目录里的
//   客户报告与法律文书**永远清不掉**。
const BAK3 = path.join(WORK, 'compliance-saas.bak.20260303-000000');
mk(path.join(APP, 'storage', 'reports', 'u1'));
mk(path.join(APP, 'storage', 'legal', 'u1'));
mk(path.join(BAK3, 'storage', 'reports', 'u1'));
mk(path.join(BAK3, 'storage', 'legal', 'u1'));
const bakReport = path.join(BAK3, 'storage', 'reports', 'u1', 'r.pdf');
const bakLegal = path.join(BAK3, 'storage', 'legal', 'u1', 'l.docx');
const bakOther = path.join(BAK3, 'storage', 'reports', 'u1', 'note.txt');
const liveReport = path.join(APP, 'storage', 'reports', 'u1', 'r.pdf');
touch(bakReport);
touch(bakLegal);
touch(bakOther);
touch(liveReport);
const rD = runCleanup();
assert(rD.rc === 0, 'D.1 脚本退出码为 0', '退出码=' + rD.rc);
assertGone(bakReport, 'D.2 备份目录里的合规报告被清掉');
assertGone(bakLegal, 'D.3 备份目录里的法律文书被清掉');
assertExists(bakOther, 'D.4 备份目录里的非报告文件不受影响');
assertExists(liveReport, 'D.5 线上的报告没被误删');
assert(/备份用户数据/.test(rD.out), 'D.6 输出里报告了备份用户数据清理数量');

console.log('\n--- E 线上用户产物按 90 天保留期清理 ---');
const oldReport = path.join(APP, 'storage', 'reports', 'u1', 'old.pdf');  // 100 天前
const newReport = path.join(APP, 'storage', 'reports', 'u1', 'new.pdf');  // 10 天前
const oldLegal = path.join(APP, 'storage', 'legal', 'u1', 'old.docx');    // 100 天前
touch(oldReport, 24 * 100);
touch(newReport, 24 * 10);
touch(oldLegal, 24 * 100);
const rE = runCleanup();
assert(rE.rc === 0, 'E.1 脚本退出码为 0', '退出码=' + rE.rc);
assertGone(oldReport, 'E.2 超过 90 天的合规报告被清掉');
assertExists(newReport, 'E.3 90 天内的合规报告保留');
assertGone(oldLegal, 'E.4 超过 90 天的法律文书被清掉');

console.log('\n--- F 保护阀: 线上 storage 目录不在时, 备份目录里的用户数据不能删 ---');
// 部署过程中有一个窗口: 应用目录刚被搬进备份目录、还没还原回来 —— 这时
// 备份目录里的那份**可能是唯一的一份**, 删了就是数据事故。
const BAK4 = path.join(WORK, 'compliance-saas.bak.20260404-000000');
mk(path.join(BAK4, 'storage', 'reports', 'u1'));
const onlyCopy = path.join(BAK4, 'storage', 'reports', 'u1', 'only.pdf');
touch(onlyCopy);
rmrf(path.join(APP, 'storage'));
const rF = runCleanup();
assert(rF.rc === 0, 'F.1 脚本退出码为 0', '退出码=' + rF.rc);
assertExists(onlyCopy, 'F.2 线上 storage 不在时, 备份目录里的用户数据保留(它可能是唯一的一份)');
mk(path.join(APP, 'storage', 'reports', 'u1'));
mk(path.join(APP, 'storage', 'legal', 'u1'));

console.log('\n--- G 反证: 保留期必须由策略表决定(改策略表 → 行为跟着变) ---');
// 如果脚本把 90 天写死在代码里, 这条用例会红: 把策略表改成 0 天之后,
// 「刚生成」的报告仍然不会被删 → 说明策略表根本没被读, 改了口径也不会生效。
const POLICY_FIXTURE = path.join(APP, 'scripts', 'retention-policy.cjs');
const origPolicy = fs.readFileSync(POLICY_FIXTURE, 'utf8');
const mutated = origPolicy.replace(
  /(id: 'report-files',[\s\S]*?)retentionDays: 90,/,
  '$1retentionDays: 0,'
);
assert(mutated !== origPolicy, 'G.1 策略表副本改成功(否则这条用例没意义)');
fs.writeFileSync(POLICY_FIXTURE, mutated);
const freshReport = path.join(APP, 'storage', 'reports', 'u1', 'g.pdf');
touch(freshReport);
const rG = runCleanup();
assert(rG.rc === 0, 'G.2 脚本退出码为 0', '退出码=' + rG.rc);
assertGone(freshReport, 'G.3 策略表改成 0 天后, 刚生成的文件立刻被删(证明脚本读的是策略表)');
fs.writeFileSync(POLICY_FIXTURE, origPolicy);
const rG2 = runCleanup();
assert(rG2.rc === 0, 'G.4 策略表还原后脚本仍然正常', '退出码=' + rG2.rc);

console.log('\n--- H 输出必须带上保留期口径 ---');
assert(/保留期口径/.test(rG2.out), 'H.1 输出里带保留期口径');
assert(/合规报告文件 90 天/.test(rG2.out), 'H.2 输出里的报告保留期是 90 天');
assert(/数据库备份 30 天/.test(rG2.out), 'H.3 输出里的备份保留期是 30 天');

console.log('\n════════════════════════════════');
console.log(`  通过 ${PASS} / 失败 ${FAIL} / 共 ${PASS + FAIL}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(FAIL === 0 ? 0 : 1);
