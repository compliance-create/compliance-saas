// =====================================================
// 密钥副本清理守卫 (2026-12-11, 第四十二版)
// =====================================================
//
// 查什么:
//   1. deploy.sh 每次部署都会把整个 $APP_DIR 搬进 /opt/compliance-saas.bak.*,
//      **.env 也在里面** → 备份目录里躺着一份完整的生产密钥明文;
//      加上 /opt 根目录里历史版本脚本留下的 .env.bak* / .secrets.env.bak*,
//      → **每部署一次就多一份密钥副本**(线上实测: 3 个备份目录 + 3 个历史文件 = 6 份)。
//   2. deploy.sh 必须真的调用清理脚本, 而且**必须检查它的退出码** ——
//      只调用不判退出码 = 清理失败照样「部署成功」。
//   3. 清理脚本必须**只删副本, 永不删正本**, 且在「正本不可信」时拒绝动手。
//
// 反证(本文件自带, 失败即算本测试失败):
//   A. 把 secrets 备份删掉   → 脚本必须 ABORT, 一个副本都不许删
//   B. 把线上 .env 换成 dev  → 脚本必须 ABORT, 一个副本都不许删
//   C. 候选文件含「.env.example 声明但正本缺」的键 → 必须保留并报出来(退出码 1)
//   D. 候选文件非空但一个键都解析不出来         → 必须保留并报出来(退出码 1)
//   E. 候选文件含「正本与 .env.example 都没有的死键」→ 必须删(旧定价变量那类)
//   F. --dry-run              → 一个字节都不许删
//   G. deploy.sh 去掉退出码检查 → 守卫必须报红
//   H. 正本落在「长得像备份目录」的路径下 → 正本不许被当成副本删掉
//   守卫恒真 = 没有守卫, 所以 A~H 任何一条不成立都算失败。
//
//   ⚠ H 是补上的: 第一轮反证时发现「正本保护」那段代码在正常路径下**根本够不着**
//     (正本压根不会进候选集) → 把那段代码删掉, 守卫照样 33/33 全绿
//     → 那是一条**恒绿断言** = 没有断言。H 让正本真的进候选集, 它才可证伪。
//
// 用法: node tests/unit/clean-secret-copies.test.cjs [ROOT]
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = process.argv[2] || path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'deploy', 'clean-secret-copies.sh');
const DEPLOY_SH = path.join(ROOT, 'deploy', 'deploy.sh');

let PASS = 0;
let FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS  ' + m); };
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d));
};

// ------------------------------------------------------------
// shell 注释剥离 —— deploy.sh 的注释里也会写「clean-secret-copies.sh」,
//   不剥注释的话, 断言会命中注释 → 守卫就成了「恒绿假象」。
// ------------------------------------------------------------
function stripShellComments(text) {
  return text.split(/\r?\n/).map((line) => {
    let out = '';
    let quote = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        out += ch;
        if (ch === quote && line[i - 1] !== '\\') quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; out += ch; continue; }
      if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
      out += ch;
    }
    return out;
  }).join('\n');
}

// 把 Windows 路径转成 bash 能吃的形式(C:/... 或 /c/...)
function toBashPath(p) {
  return p.replace(/\\/g, '/');
}

const BASH = process.env.BASH_BIN || 'bash';

function runCleaner(args) {
  const r = spawnSync(BASH, [toBashPath(SCRIPT)].concat(args), {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (r.error) {
    bad('bash 可用性', r.error.message);
    return { code: 999, out: '' };
  }
  return { code: r.status === null ? 998 : r.status, out: (r.stdout || '') + (r.stderr || '') };
}

const PROD_ENV = [
  'DATABASE_URL=postgresql://compliance:postgres@localhost:5432/compliance',
  'NEXTAUTH_SECRET=fake-secret-value-for-test',
  'GLM_API_KEY=fake-glm-key-for-test',
].join('\n') + '\n';

function writeFile(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content, 'utf8');
}

// 造一个沙箱: 返回各关键路径
function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zq-secret-'));
  const opt = path.join(root, 'opt');
  const app = path.join(opt, 'compliance-saas');
  const backup = path.join(opt, 'compliance-saas.bak.20260101-000000');
  const canon = {
    live: path.join(app, '.env'),
    example: path.join(app, '.env.example'),
    secrets: path.join(opt, '.compliance-saas.secrets.env'),
    backupEnv: path.join(backup, '.env'),
    backupExample: path.join(backup, '.env.example'),
    backupCode: path.join(backup, 'src', 'app.tsx'),
    legacyEnv: path.join(opt, '.compliance-saas.env.bak.20250101-000000'),
    legacySecrets: path.join(opt, '.compliance-saas.secrets.env.bak.v38'),
    demoPassword: path.join(opt, '.compliance-saas.demo-password'),
    adminPassword: path.join(opt, '.compliance-saas.admin-password'),
  };
  writeFile(canon.live, PROD_ENV);
  writeFile(canon.example, PROD_ENV);
  writeFile(canon.secrets, PROD_ENV);
  writeFile(canon.backupEnv, PROD_ENV);
  writeFile(canon.backupExample, PROD_ENV);
  writeFile(canon.backupCode, 'export default function App(){return null}\n');
  writeFile(canon.legacyEnv, 'DATABASE_URL=postgresql://x\nDEAD_OLD_PRICE_KEY=1\n');
  writeFile(canon.legacySecrets, PROD_ENV);
  writeFile(canon.demoPassword, 'demo-pw\n');
  writeFile(canon.adminPassword, 'admin-pw\n');
  return { root, opt, app, backup, ...canon };
}

function argsFor(sb, extra) {
  return [
    '--app-dir', toBashPath(sb.app),
    '--secrets-backup', toBashPath(sb.secrets),
    '--opt-root', toBashPath(sb.opt),
  ].concat(extra || []);
}

function exists(p) { return fs.existsSync(p); }

// ------------------------------------------------------------
// 用例 1: 常规场景 —— 备份目录的 .env、历史遗留文件都该被清掉;
//   正本 / 模板 / 无关文件一个都不许动。
// ------------------------------------------------------------
{
  const sb = makeSandbox();
  const r = runCleaner(argsFor(sb));

  if (r.code === 0) ok('常规场景退出码 0');
  else bad('常规场景退出码 0', '实际 ' + r.code + '\n' + r.out);

  if (!exists(sb.backupEnv)) ok('备份目录里的 .env 副本已删');
  else bad('备份目录里的 .env 副本已删', sb.backupEnv);

  if (!exists(sb.legacyEnv)) ok('历史遗留 .env.bak 文件已删');
  else bad('历史遗留 .env.bak 文件已删', sb.legacyEnv);

  if (!exists(sb.legacySecrets)) ok('历史遗留 secrets.env.bak 文件已删');
  else bad('历史遗留 secrets.env.bak 文件已删', sb.legacySecrets);

  if (exists(sb.live) && fs.readFileSync(sb.live, 'utf8') === PROD_ENV) ok('线上正本 .env 未被改动');
  else bad('线上正本 .env 未被改动');

  if (exists(sb.secrets) && fs.readFileSync(sb.secrets, 'utf8') === PROD_ENV) ok('secrets 正本未被改动');
  else bad('secrets 正本未被改动');

  if (exists(sb.backupExample)) ok('备份目录里的 .env.example 模板保留');
  else bad('备份目录里的 .env.example 模板保留');

  if (exists(sb.backupCode)) ok('备份目录里的源码保留(回滚能力不受影响)');
  else bad('备份目录里的源码保留(回滚能力不受影响)');

  if (exists(sb.demoPassword) && exists(sb.adminPassword)) ok('密码文件等无关文件未被误删');
  else bad('密码文件等无关文件未被误删');

  if (/SUMMARY cleaned=3 kept=0 residual=0/.test(r.out)) ok('汇总行 cleaned=3 kept=0 residual=0');
  else bad('汇总行 cleaned=3 kept=0 residual=0', r.out.trim());

  if (/CLEANED .*compliance-saas\.bak\.20260101-000000\/\.env/.test(r.out)) ok('输出点名了被清掉的备份 .env');
  else bad('输出点名了被清掉的备份 .env', r.out.trim());

  // 复查: 再跑一次应当无事可做(幂等)
  const r2 = runCleaner(argsFor(sb));
  if (r2.code === 0 && /SUMMARY cleaned=0 kept=0 residual=0/.test(r2.out)) ok('第二次运行幂等(cleaned=0 kept=0 residual=0)');
  else bad('第二次运行幂等(cleaned=0 kept=0 residual=0)', r2.code + '\n' + r2.out.trim());
}

// ------------------------------------------------------------
// 反证 A: secrets 正本缺失 → 必须 ABORT, 一个副本都不许删
// ------------------------------------------------------------
{
  const sb = makeSandbox();
  fs.unlinkSync(sb.secrets);
  const r = runCleaner(argsFor(sb));
  if (r.code === 1) ok('反证A: 缺 secrets 正本 → 退出码 1');
  else bad('反证A: 缺 secrets 正本 → 退出码 1', '实际 ' + r.code);
  if (/ABORT/.test(r.out)) ok('反证A: 输出 ABORT');
  else bad('反证A: 输出 ABORT', r.out.trim());
  if (exists(sb.backupEnv)) ok('反证A: 副本一个都没删');
  else bad('反证A: 副本一个都没删');
}

// ------------------------------------------------------------
// 反证 B: 线上 .env 是 dev 版本 → 必须 ABORT
// ------------------------------------------------------------
{
  const sb = makeSandbox();
  fs.writeFileSync(sb.live, 'DATABASE_URL=file:./dev.db\nNEXTAUTH_SECRET=x\n', 'utf8');
  const r = runCleaner(argsFor(sb));
  if (r.code === 1) ok('反证B: 线上 .env 是 dev → 退出码 1');
  else bad('反证B: 线上 .env 是 dev → 退出码 1', '实际 ' + r.code);
  if (exists(sb.backupEnv) && exists(sb.legacyEnv)) ok('反证B: 副本一个都没删');
  else bad('反证B: 副本一个都没删');
}

// ------------------------------------------------------------
// 反证 C: 候选含「.env.example 声明、正本却没有」的键 → 必须保留 + 报出来
// ------------------------------------------------------------
{
  const sb = makeSandbox();
  fs.writeFileSync(sb.example, PROD_ENV + 'NEXT_PUBLIC_NEW_KEY=\n', 'utf8');
  fs.writeFileSync(sb.backupEnv, PROD_ENV + 'NEXT_PUBLIC_NEW_KEY=from-stale-copy\n', 'utf8');
  const r = runCleaner(argsFor(sb));
  if (r.code === 1) ok('反证C: 正本缺键 → 退出码 1');
  else bad('反证C: 正本缺键 → 退出码 1', '实际 ' + r.code + '\n' + r.out);
  if (exists(sb.backupEnv)) ok('反证C: 该副本被保留');
  else bad('反证C: 该副本被保留', '文件被删了 —— 正本缺口时不该动手');
  if (/KEPT .*reason=missing_in_canonical/.test(r.out)) ok('反证C: 输出 KEPT + missing_in_canonical');
  else bad('反证C: 输出 KEPT + missing_in_canonical', r.out.trim());
}

// ------------------------------------------------------------
// 反证 D: 候选非空但一个键都解析不出来 → 必须保留 + 报出来
// ------------------------------------------------------------
{
  const sb = makeSandbox();
  fs.writeFileSync(sb.backupEnv, 'this is not an env file at all\n', 'utf8');
  const r = runCleaner(argsFor(sb));
  if (r.code === 1) ok('反证D: 无法解析的候选 → 退出码 1');
  else bad('反证D: 无法解析的候选 → 退出码 1', '实际 ' + r.code + '\n' + r.out);
  if (exists(sb.backupEnv)) ok('反证D: 该副本被保留');
  else bad('反证D: 该副本被保留', '文件被删了');
  if (/KEPT .*reason=unparseable_nonempty/.test(r.out)) ok('反证D: 输出 KEPT + unparseable_nonempty');
  else bad('反证D: 输出 KEPT + unparseable_nonempty', r.out.trim());
}

// ------------------------------------------------------------
// 反证 E: 候选含死键(正本与 .env.example 都没有)→ 必须删
// ------------------------------------------------------------
{
  const sb = makeSandbox();
  const r = runCleaner(argsFor(sb));
  if (!exists(sb.legacyEnv)) ok('反证E: 死键副本被删');
  else bad('反证E: 死键副本被删', sb.legacyEnv);
  if (/reason=dead_keys/.test(r.out)) ok('反证E: 输出标了 dead_keys');
  else bad('反证E: 输出标了 dead_keys', r.out.trim());
}

// ------------------------------------------------------------
// 反证 F: --dry-run → 一个字节都不许删
// ------------------------------------------------------------
{
  const sb = makeSandbox();
  const r = runCleaner(argsFor(sb, ['--dry-run']));
  if (r.code === 0) ok('反证F: --dry-run 退出码 0');
  else bad('反证F: --dry-run 退出码 0', '实际 ' + r.code);
  if (exists(sb.backupEnv) && exists(sb.legacyEnv) && exists(sb.legacySecrets)) ok('反证F: 副本一个都没删');
  else bad('反证F: 副本一个都没删');
  if (/DRYRUN/.test(r.out)) ok('反证F: 输出 DRYRUN');
  else bad('反证F: 输出 DRYRUN', r.out.trim());
}

// ------------------------------------------------------------
// 反证 H: 正本自己落在「长得像备份目录」的路径下时, 也绝不能被当成副本删掉。
//   为什么必须专门测这一条: 上一轮反证发现「正本保护」那段代码在正常路径下
//   **根本够不着**(正本压根不会进候选集) → 把那段代码删掉, 守卫照样全绿
//   → 那是一条「恒绿断言」= 没有断言。
//   这个用例让正本**真的**进入候选集, 那条保护才变成可证伪的。
// ------------------------------------------------------------
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zq-secret-h-'));
  const opt = path.join(root, 'opt');
  const app = path.join(opt, 'compliance-saas.bak.20990101-000000'); // 名字像备份目录
  fs.mkdirSync(app, { recursive: true });
  const live = path.join(app, '.env');
  const example = path.join(app, '.env.example');
  const secrets = path.join(opt, '.compliance-saas.secrets.env');
  writeFile(live, PROD_ENV);
  writeFile(example, PROD_ENV);
  writeFile(secrets, PROD_ENV);

  const r = runCleaner([
    '--app-dir', toBashPath(app),
    '--secrets-backup', toBashPath(secrets),
    '--opt-root', toBashPath(opt),
  ]);
  if (exists(live)) ok('反证H: 长得像备份目录里的正本 .env 未被删');
  else bad('反证H: 长得像备份目录里的正本 .env 未被删', '文件被删了 —— 正本保护失效');
  if (exists(secrets)) ok('反证H: secrets 正本未被删');
  else bad('反证H: secrets 正本未被删', '文件被删了');
  if (!/CLEANED .*\.env\b/.test(r.out.split('\n').filter((l) => l.includes(live.replace(/\\/g, '/'))).join('\n'))) ok('反证H: 输出没有把正本报成 CLEANED');
  else bad('反证H: 输出没有把正本报成 CLEANED', r.out.trim());
}

// ------------------------------------------------------------
// 反证 G: deploy.sh 的集成 —— 必须真的调用, 且必须检查退出码
//   (不剥注释的话, deploy.sh 的注释里写了脚本名 → 断言会命中注释 → 恒绿假象)
// ------------------------------------------------------------
{
  const raw = fs.readFileSync(DEPLOY_SH, 'utf8');
  const code = stripShellComments(raw);

  if (/clean-secret-copies\.sh/.test(code)) ok('deploy.sh 代码里调用了 clean-secret-copies.sh');
  else bad('deploy.sh 代码里调用了 clean-secret-copies.sh', '只在注释里出现不算');

  if (/CLEAN_RC/.test(code)) ok('deploy.sh 捕获了清理脚本的退出码');
  else bad('deploy.sh 捕获了清理脚本的退出码');

  // 退出码非 0 时必须把部署标记为有失败项(不能「只调用不判」)
  const ifIdx = code.search(/if\s*\[\s*"\$CLEAN_RC"\s*-ne\s*0\s*\]/);
  if (ifIdx >= 0) ok('deploy.sh 判断了退出码非 0 的分支');
  else bad('deploy.sh 判断了退出码非 0 的分支', '没找到 if [ "$CLEAN_RC" -ne 0 ]');

  const failBump = /FAIL=\$\(\(FAIL\+1\)\)/.test(code);
  if (failBump) ok('deploy.sh 在清理失败时累加 FAIL');
  else bad('deploy.sh 在清理失败时累加 FAIL');

  // 清理必须发生在「.env 已还原」之后 —— 否则正本不存在, 脚本只会 ABORT
  const envRestoreIdx = code.search(/\.env 已还原|已还原 \(生产密钥保留\)/);
  const cleanCallIdx = code.search(/clean-secret-copies\.sh/);
  if (envRestoreIdx >= 0 && cleanCallIdx > envRestoreIdx) ok('清理发生在 .env 还原之后');
  else bad('清理发生在 .env 还原之后', 'envRestoreIdx=' + envRestoreIdx + ' cleanCallIdx=' + cleanCallIdx);
}

console.log('');
console.log('  通过 ' + PASS + ' / 失败 ' + FAIL);
if (FAIL > 0) process.exit(1);
process.exit(0);
