#!/usr/bin/env node
// =====================================================
// 保留期策略表 · 单测 (2026-11-19)
// =====================================================
// 守什么:
//   1. 保留期口径**只有一个来源**: scripts/retention-policy.cjs。
//      cleanup.cjs / deploy/backup-db.sh / deploy/deploy.sh 都必须从它读,
//      谁把天数写死, 这条就红。
//   2. 口径的值必须与约定一致(备份 30 天 / 报告 90 天 / 法律文书 90 天 /
//      合同缓存 24 小时 / 埋点 90 天 / AI 日配额 7 天 / 限流 2 小时)。
//   3. 核心业务数据(审核记录/表单/案件/财务模型)**不许自动删** ——
//      用户的合规底稿是付费交付物, 删了是产品事故。
//   4. 日志轮转配置存在、期限是 90 天, 且部署脚本真的会安装它。
//
// 反证: 每个检查都有对应的「改坏的副本」—— 把副本改坏后检查必须报错。
// 恒真的检查等于没有检查。
//
// 用法: node tests/unit/retention-policy.test.cjs
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const WORK = path.join(os.tmpdir(), 'zq-retention-test-work');

// 参与检查的文件(改坏的副本也要有这些文件, 检查器才能对着它跑)
const FILES = [
  'scripts/retention-policy.cjs',
  'scripts/cleanup.cjs',
  'deploy/backup-db.sh',
  'deploy/logrotate-compliance-saas.conf',
  'deploy/deploy.sh',
];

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

/** 把要检查的文件复制到一个临时 root 下(检查器只认 root 里的相对路径) */
function makeRoot(files = FILES) {
  rmrf(WORK);
  for (const f of files) {
    const src = path.join(ROOT, f);
    const dest = path.join(WORK, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return WORK;
}

/** 在临时 root 里改坏一个文件 */
function mutate(root, rel, fn) {
  const p = path.join(root, rel);
  const before = fs.readFileSync(p, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error('改坏副本没有生效: ' + rel);
  fs.writeFileSync(p, after);
  return after;
}

/** 替换全部出现(String.replace 只换第一个, 改坏副本必须换干净) */
function replaceAll(str, from, to) {
  return str.split(from).join(to);
}

// =====================================================
// 检查器: 每个都返回错误数组(空数组 = 通过)
// =====================================================

/** 加载指定 root 下的策略表模块 */
function loadPolicy(root) {
  const p = path.join(root, 'scripts', 'retention-policy.cjs');
  delete require.cache[require.resolve(p)];
  return require(p);
}

/** 检查 1: 策略表本身(口径值 / 核心数据不自动删 / 自检通过) */
function checkPolicyModule(root) {
  const errors = [];
  let mod;
  try {
    mod = loadPolicy(root);
  } catch (e) {
    return ['策略表加载失败: ' + e.message];
  }
  const P = mod.POLICY;
  if (!Array.isArray(P) || P.length === 0) return ['POLICY 不是非空数组'];

  // 口径: 天数必须与约定一致(这些是本项目的对外承诺, 不能随手改)
  const expected = {
    'db-backups': { retentionDays: 30 }, // 备份保留 30 天(对齐隐私政策)
    'report-files': { retentionDays: 90 }, // 合规报告文件 90 天
    'legal-files': { retentionDays: 90 }, // 法律文书 90 天
    'contract-cache': { retentionDays: 1 }, // 合同审阅缓存 24 小时
    'track-events': { retentionDays: 90 }, // 埋点事件 90 天
    'ai-usage-daily': { retentionDays: 7 }, // AI 日配额 7 天
    'rate-limit': { retentionHours: 2 }, // 限流计数 2 小时
  };
  for (const [id, fields] of Object.entries(expected)) {
    const e = mod.get(id);
    if (!e) {
      errors.push(`策略表缺少条目 ${id}`);
      continue;
    }
    for (const [k, v] of Object.entries(fields)) {
      if (e[k] !== v) errors.push(`${id}.${k} 应为 ${v}, 实际 ${e[k]}`);
    }
  }

  // 核心业务数据: 永不自动删, 且不许写保留期限
  for (const id of [
    'core-audit-data',
    'core-report-data',
    'core-legal-data',
    'core-finance-data',
    'core-contract-review-data',
    'core-account-data',
  ]) {
    const e = mod.get(id);
    if (!e) {
      errors.push(`策略表缺少核心业务数据条目 ${id}`);
      continue;
    }
    if (e.autoPurge !== false) errors.push(`${id} 必须标记 autoPurge:false(核心业务数据不许自动删)`);
    if (e.retentionDays !== undefined || e.retentionHours !== undefined) {
      errors.push(`${id} 不许写保留期限(会被当成可清理项)`);
    }
    if (!e.lifecycle) errors.push(`${id} 必须写明 lifecycle(可导出 / 注销即删)`);
  }

  // 策略表自检必须通过
  const v = mod.validate(P);
  if (!v.ok) for (const e of v.errors) errors.push('validate: ' + e);

  // 保留期换算必须对
  const msExpected = {
    'contract-cache': 24 * 3600 * 1000,
    'report-files': 90 * 24 * 3600 * 1000,
    'legal-files': 90 * 24 * 3600 * 1000,
    'track-events': 90 * 24 * 3600 * 1000,
    'ai-usage-daily': 7 * 24 * 3600 * 1000,
    'rate-limit': 2 * 3600 * 1000,
    'db-backups': 30 * 24 * 3600 * 1000,
  };
  for (const [id, want] of Object.entries(msExpected)) {
    const e = mod.get(id);
    if (!e) continue;
    const got = mod.retentionMs(e);
    if (got !== want) errors.push(`${id} 的保留期应为 ${want} 毫秒, 实际 ${got}`);
  }

  return errors;
}

/** 检查 2: cleanup.cjs 必须从策略表读, 且不许写死期限 / 不许删核心业务表 */
function checkCleanupUsesPolicy(root) {
  const errors = [];
  const p = path.join(root, 'scripts', 'cleanup.cjs');
  if (!fs.existsSync(p)) return ['缺少 scripts/cleanup.cjs'];
  const src = fs.readFileSync(p, 'utf8');

  if (!/require\(['"]\.\/retention-policy\.cjs['"]\)/.test(src)) {
    errors.push('cleanup.cjs 没有从策略表读保留期');
  }
  // 期限一旦写死在代码里, 改策略表就不会生效 —— 所以这些写法一律不许出现
  const forbidden = [
    [/24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/, 'cleanup.cjs 里写死了 24 小时的 TTL'],
    [/\b90\s*\*\s*24\s*\*\s*3600\b/, 'cleanup.cjs 里写死了 90 天的期限'],
    [/\b2\s*\*\s*3600\s*\*\s*1000\b/, 'cleanup.cjs 里写死了 2 小时的限流窗口'],
    [/getDate\(\)\s*-\s*\d+/, 'cleanup.cjs 里按天写死了清理截止点'],
  ];
  for (const [re, why] of forbidden) if (re.test(src)) errors.push(why + '(期限只能来自策略表)');

  // 核心业务数据: 一旦出现针对这些表的删除语句, 就是产品事故
  const coreModels = [
    'auditRun',
    'auditAnswer',
    'report',
    'document',
    'legalDocument',
    'caseAnalysis',
    'financeModel',
    'contractReview',
    'user',
  ];
  for (const m of coreModels) {
    if (src.includes('prisma.' + m) || src.includes("prisma['" + m + "']")) {
      errors.push(`cleanup.cjs 里直接操作了核心业务表 ${m}(核心业务数据不许自动删)`);
    }
  }
  return errors;
}

/** 检查 3: backup-db.sh 的保留期来自策略表, 且会打印实际值 */
function checkBackupDb(root) {
  const errors = [];
  const p = path.join(root, 'deploy', 'backup-db.sh');
  if (!fs.existsSync(p)) return ['缺少 deploy/backup-db.sh'];
  const src = fs.readFileSync(p, 'utf8');

  if (!src.includes('retention-policy.cjs')) errors.push('backup-db.sh 没有从策略表读保留期');
  if (!/--get\s+db-backups/.test(src)) errors.push('backup-db.sh 没有取 db-backups 的期限');
  if (!/保留期/.test(src)) errors.push('backup-db.sh 没有打印实际保留期');
  if (!/\b30\b/.test(src)) errors.push('backup-db.sh 没有 30 天的兜底默认值');
  if (/KEEP_DAYS=\$\{KEEP_DAYS:-7\}/.test(src)) errors.push('backup-db.sh 仍然写死 7 天');
  return errors;
}

/** 检查 4: logrotate 配置(期限 90 天 / 管住应用日志与 nginx 日志) */
function checkLogrotateConf(root) {
  const errors = [];
  const p = path.join(root, 'deploy', 'logrotate-compliance-saas.conf');
  if (!fs.existsSync(p)) return ['缺少 deploy/logrotate-compliance-saas.conf'];
  const src = fs.readFileSync(p, 'utf8');

  const required = [
    [/\bdaily\b/, '没有 daily(轮转周期)'],
    [/\brotate\s+90\b/, '没有 rotate 90(日志要留 90 天)'],
    [/\bcompress\b/, '没有 compress(旧日志会一直占盘)'],
    [/\bdelaycompress\b/, '没有 delaycompress'],
    [/\bmissingok\b/, '没有 missingok(日志文件不存在时会报错)'],
    [/\bnotifempty\b/, '没有 notifempty'],
    [/\bcopytruncate\b/, '没有 copytruncate(PM2/nginx 持有文件句柄, 重命名会导致日志写进老文件)'],
    [/compliance-saas\/logs/, '没有管应用日志目录'],
    [/\/var\/log\/nginx/, '没有管 nginx 日志'],
  ];
  for (const [re, why] of required) if (!re.test(src)) errors.push('logrotate 配置' + why);

  // rotate 只能是 90: 多写一个别的天数就说明口径漂了
  const rotates = [...src.matchAll(/rotate\s+(\d+)/g)].map((m) => Number(m[1]));
  if (rotates.length === 0) errors.push('logrotate 配置里没有 rotate');
  if (rotates.some((r) => r !== 90)) errors.push('logrotate 的 rotate 不是 90 天: ' + rotates.join(','));
  return errors;
}

/** 检查 5: 部署脚本会安装 logrotate 配置, 并校验保留期策略表 */
function checkDeployInstallsLogrotate(root) {
  const errors = [];
  const p = path.join(root, 'deploy', 'deploy.sh');
  if (!fs.existsSync(p)) return ['缺少 deploy/deploy.sh'];
  const src = fs.readFileSync(p, 'utf8');

  if (!src.includes('logrotate-compliance-saas.conf')) errors.push('deploy.sh 没有引用 logrotate 配置');
  if (!src.includes('/etc/logrotate.d/compliance-saas')) errors.push('deploy.sh 没有把配置装到 /etc/logrotate.d/');
  if (!/logrotate\s+-d/.test(src)) errors.push('deploy.sh 没有校验 logrotate 配置语法');
  if (!src.includes('retention-policy.cjs')) errors.push('deploy.sh 没有校验保留期策略表');
  if (!/retention-policy\.cjs" --check/.test(src)) errors.push('deploy.sh 没有跑保留期策略表自检');

  // ⚠ 挪开系统 nginx 轮转规则的方式 (2026-11-19 修的真问题):
  //   logrotate 会解析 /etc/logrotate.d 下的**所有**文件, 只有扩展名落在
  //   taboo 列表(.disabled / .rpmsave / ~ …)里的才跳过。
  //   原来只是给文件名加后缀 `.disabled-by-compliance-saas` ——
  //   那个扩展名不在 taboo 里 → logrotate 照样解析 → duplicate log entry
  //   → **整轮轮转都不做**(线上部署日志里那句「logrotate -d /etc/logrotate.d 没跑通」)。
  //   所以挪开的**目录**必须在 /etc/logrotate.d 外面。
  if (/\$\{f\}\.disabled-by-compliance-saas/.test(src)) {
    errors.push('deploy.sh 还在用「加后缀」的方式挪开 nginx 轮转规则 —— 那留在 /etc/logrotate.d 里, logrotate 照样解析 → 整轮轮转都不做');
  }
  if (!/\/etc\/logrotate\.d\.disabled-by-compliance-saas/.test(src)) {
    errors.push('deploy.sh 没有把挪开的 nginx 轮转规则移出 /etc/logrotate.d/');
  }
  // duplicate 检查不能靠 `logrotate -d /etc/logrotate.d` ——
  //   线上那条命令跑不起来, 而且部分 logrotate 版本不接受目录参数。
  //   必须用我们自己的、不依赖 logrotate 的检查器(可离线测试)。
  if (!/check-logrotate-dups\.cjs/.test(src)) {
    errors.push('deploy.sh 没有用 check-logrotate-dups.cjs 检查 logrotate 重复登记');
  }
  // ⚠ 我们自己的旧版规则含 /var/log/nginx → 每次部署都会被这个循环扫到。
  //   它必须**直接删掉**(马上会重装新的), 不能也挪进 stash 目录 ——
  //   否则每次部署都往 stash 里堆一份自己的旧版(2026-11-20 实测堆了一份)。
  if (!/compliance-saas\|compliance-saas\.\*\)/.test(src)) {
    errors.push('deploy.sh 没有识别并清理自己上一版的 logrotate 规则');
  }
  if (!/compliance-saas\|compliance-saas\.\*\)[\s\S]{0,200}rm -f "\$f"/.test(src)) {
    errors.push('deploy.sh 清理自己上一版 logrotate 规则时不是直接删(会往 stash 目录堆积)');
  }
  return errors;
}

/** 跑一遍全部检查 */
function checkAll(root) {
  return [
    ...checkPolicyModule(root),
    ...checkCleanupUsesPolicy(root),
    ...checkBackupDb(root),
    ...checkLogrotateConf(root),
    ...checkDeployInstallsLogrotate(root),
  ];
}

// =====================================================
// 用例
// =====================================================
console.log('项目根目录:', ROOT);
console.log('');

// ---- 1. 真实仓库必须全绿 ----
console.log('▶ 1 真实仓库的检查必须全过');
const realErrors = checkAll(ROOT);
assert(realErrors.length === 0, '1.1 真实仓库通过全部检查', realErrors.join(' | '));

// ---- 2. CLI: --check 必须退出码 0, --get 必须取到值 ----
console.log('');
console.log('▶ 2 策略表 CLI');
function runCli(root, args) {
  try {
    const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'retention-policy.cjs'), ...args], {
      encoding: 'utf8',
    });
    return { rc: 0, out };
  } catch (e) {
    return { rc: e.status ?? 1, out: (e.stdout || '') + (e.stderr || '') };
  }
}
const cliCheck = runCli(ROOT, ['--check']);
assert(cliCheck.rc === 0, '2.1 --check 退出码为 0', '退出码=' + cliCheck.rc);
const cliGet = runCli(ROOT, ['--get', 'db-backups.retentionDays']);
assert(cliGet.rc === 0 && cliGet.out.trim() === '30', '2.2 --get db-backups.retentionDays 输出 30', cliGet.out.trim());
const cliGetMissing = runCli(ROOT, ['--get', '不存在的条目']);
assert(cliGetMissing.rc !== 0, '2.3 --get 不存在的条目必须非 0 退出', '退出码=' + cliGetMissing.rc);

// ---- 3. 反证: 改坏的副本必须被抓出来 ----
console.log('');
console.log('▶ 3 反证: 改坏的副本必须让检查报错(恒真的检查等于没有检查)');

function expectCaught(label, mutateFn, mustMention) {
  const root = makeRoot();
  try {
    mutateFn(root);
  } catch (e) {
    bad(label, '改坏副本失败: ' + e.message);
    return;
  }
  const errs = checkAll(root);
  const hit = errs.some((e) => e.includes(mustMention));
  assert(hit, label, '检查没有报错: ' + JSON.stringify(errs));
}

// 3.1 备份保留期从 30 天改成 7 天 → 必须被抓出来
expectCaught(
  '3.1 备份保留期改成 7 天 → 报错',
  (root) =>
    mutate(root, 'scripts/retention-policy.cjs', (s) =>
      s.replace(
        /(id: 'db-backups',[\s\S]*?)retentionDays: 30,/,
        '$1retentionDays: 7,'
      )
    ),
  'db-backups'
);

// 3.2 策略表少一个必需条目 → 必须被抓出来
expectCaught(
  '3.2 策略表删掉一个必需条目 → 报错',
  (root) =>
    mutate(root, 'scripts/retention-policy.cjs', (s) =>
      s.replace(/\{\s*\n\s*id: 'captcha',[\s\S]*?\n  \},\n/, '')
    ),
  'captcha'
);

// 3.3 给核心业务数据加上保留期限 → 必须被抓出来
expectCaught(
  '3.3 核心业务数据被加上保留期限 → 报错',
  (root) =>
    mutate(root, 'scripts/retention-policy.cjs', (s) =>
      s.replace(
        /(id: 'core-finance-data',[\s\S]*?)autoPurge: false,/,
        "$1autoPurge: false,\n    retentionDays: 30,"
      )
    ),
  'core-finance-data'
);

// 3.4 cleanup.cjs 不再从策略表读 → 必须被抓出来
expectCaught(
  '3.4 cleanup.cjs 不读策略表 → 报错',
  (root) =>
    mutate(root, 'scripts/cleanup.cjs', (s) =>
      s.replace("require('./retention-policy.cjs')", "require('node:path')")
    ),
  '没有从策略表读保留期'
);

// 3.5 cleanup.cjs 把期限写死 → 必须被抓出来
expectCaught(
  '3.5 cleanup.cjs 写死 24 小时 TTL → 报错',
  (root) =>
    mutate(root, 'scripts/cleanup.cjs', (s) =>
      s.replace("const ROOT = path.join(__dirname, '..');", "const ROOT = path.join(__dirname, '..');\nconst TTL_MS = 24 * 60 * 60 * 1000;")
    ),
  '写死了 24 小时'
);

// 3.6 backup-db.sh 不再从策略表读 → 必须被抓出来
expectCaught(
  '3.6 backup-db.sh 不读策略表 → 报错',
  (root) => mutate(root, 'deploy/backup-db.sh', (s) => replaceAll(s, 'retention-policy.cjs', 'nothing-here')),
  '没有从策略表读保留期'
);

// 3.7 logrotate 期限从 90 天改成 7 天 → 必须被抓出来
expectCaught(
  '3.7 logrotate 保留期改成 7 天 → 报错',
  (root) => mutate(root, 'deploy/logrotate-compliance-saas.conf', (s) => s.replace(/rotate\s+90/g, 'rotate 7')),
  'rotate 不是 90 天'
);

// 3.8 部署脚本不装 logrotate 了 → 必须被抓出来
expectCaught(
  '3.8 deploy.sh 不再安装 logrotate → 报错',
  (root) => mutate(root, 'deploy/deploy.sh', (s) => replaceAll(s, 'logrotate-compliance-saas.conf', 'logrotate.conf')),
  '没有引用 logrotate 配置'
);

// 3.9 部署脚本不再自检策略表 → 必须被抓出来
expectCaught(
  '3.9 deploy.sh 不再自检策略表 → 报错',
  (root) =>
    mutate(root, 'deploy/deploy.sh', (s) =>
      s.replace('retention-policy.cjs" --check', 'retention-policy.cjs" --list')
    ),
  '没有跑保留期策略表自检'
);

// 3.10 挪开 nginx 轮转规则又改回「加后缀」→ 必须被抓出来
// (2026-11-19 修的真问题: 加后缀的文件仍留在 /etc/logrotate.d 里,
//  logrotate 照样解析 → duplicate log entry → 整轮轮转都不做)
expectCaught(
  '3.10 挪开 nginx 规则改回「加后缀」→ 报错',
  (root) =>
    mutate(root, 'deploy/deploy.sh', (s) =>
      replaceAll(
        s,
        'NGINX_STASH_DIR="/etc/logrotate.d.disabled-by-compliance-saas"',
        'NGINX_STASH_DIR="/etc/logrotate.d"'
      )
    ),
  '没有把挪开的 nginx 轮转规则移出'
);

// 3.11 不再清理自己上一版的 logrotate 规则 → 必须被抓出来
// (2026-11-20 实测: 我们的规则自己也含 /var/log/nginx, 每次部署都会被扫到;
//  不删掉就会往 stash 目录里堆一份自己的旧版)
expectCaught(
  '3.11 不清理自己上一版的 logrotate 规则 → 报错',
  (root) =>
    mutate(root, 'deploy/deploy.sh', (s) =>
      replaceAll(s, 'compliance-saas|compliance-saas.*)', 'zzz-compliance-saas|zzz-compliance-saas.*)')
    ),
  '没有识别并清理自己上一版的 logrotate 规则'
);

// 3.12 不用独立检查器做重复登记检查 → 必须被抓出来
// (2026-11-21: `logrotate -d /etc/logrotate.d` 在线上跑不起来, 不能当唯一判据)
expectCaught(
  '3.12 不用 check-logrotate-dups.cjs 查重复登记 → 报错',
  (root) =>
    mutate(root, 'deploy/deploy.sh', (s) =>
      replaceAll(s, 'check-logrotate-dups.cjs', 'logrotate-dups-disabled.cjs')
    ),
  '没有用 check-logrotate-dups.cjs 检查 logrotate 重复登记'
);

// ---- 4. 反证: 策略表坏了, --check 必须非 0 退出(守卫不能只会打印) ----
console.log('');
console.log('▶ 4 反证: 策略表坏了, --check 必须非 0 退出');
{
  const root = makeRoot();
  mutate(root, 'scripts/retention-policy.cjs', (s) =>
    s.replace(/(id: 'db-backups',[\s\S]*?)retentionDays: 30,/, '$1retentionDays: 7,')
  );
  const badCli = runCli(root, ['--check']);
  assert(badCli.rc !== 0, '4.1 坏的策略表 --check 非 0 退出', '退出码=' + badCli.rc);
  assert(/策略表自检失败/.test(badCli.out), '4.2 坏的策略表 --check 明确报失败', badCli.out.trim());
}
{
  const root = makeRoot();
  mutate(root, 'scripts/retention-policy.cjs', (s) => s.replace("id: 'captcha',", "id: 'captcha-x',"));
  const badCli = runCli(root, ['--check']);
  assert(badCli.rc !== 0, '4.3 缺必需条目时 --check 非 0 退出', '退出码=' + badCli.rc);
}

rmrf(WORK);

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${PASS} / 失败 ${FAIL} / 共 ${PASS + FAIL}`);
console.log('════════════════════════════════');
process.exit(FAIL === 0 ? 0 : 1);
