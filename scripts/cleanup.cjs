#!/usr/bin/env node
// =====================================================
// 定时清理脚本 (2026-11-08; 2026-11-19 改为按保留期策略表执行)
// =====================================================
// 由 crontab / PM2 定时调用, 不依赖 Next.js 运行时。
//
// 为什么不用 Next 的 instrumentation.ts:
//   instrumentation 会被编到 edge runtime, 一旦引入 node:fs / node:zlib
//   之类的 Node 内置模块, webpack 直接报 "UnhandledSchemeError: Reading from
//   node:fs is not handled by plugins" —— 构建直接失败。
//   (2026-11-08 实测踩过, 已回退到独立脚本方案)
//
// 清理内容(**期限全部来自 scripts/retention-policy.cjs, 这里不写死任何天数**):
//   1. 应用目录里的用户产物文件:
//      · .cache/contract-review/ 合同原件 (24 小时)
//      · storage/reports/         合规报告 PDF/DOCX (90 天)
//      · storage/legal/           法律文书 docx (90 天)
//      · public/docs/generated/   旧实现对外可下载的历史报告 (立即)
//   2. **备份目录**里的同一批数据(见下面 sweepBackupFiles)
//   3. 数据库里过期的限流计数 / 验证码 / AI 日配额 / 埋点事件
//
// ⚠ 核心业务数据(审核记录 / 表单填写内容 / 案件描述 / 财务模型) **不在清理范围内**:
//   用户的合规底稿是付费交付物, 自动删等于产品事故。
//   它们的生命周期是「用户可主动导出 / 注销账号即删」(POST /api/users/me/delete)。
//   策略表里这些条目显式标着 autoPurge:false, 本脚本只按策略表里
//   autoPurge:true 的条目动手 —— 口径改一处就够, 不会出现「策略表说留、脚本删了」。
//
// 用法: node scripts/cleanup.cjs
// 退出码: 0 = 成功
// =====================================================
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const policy = require('./retention-policy.cjs');

const ROOT = path.join(__dirname, '..');
// 锁文件放在合同缓存目录里(跟被扫的目录同源), 目录不存在时会被创建
const CACHE_DIR = path.join(ROOT, policy.get('contract-cache').target);
const LOCK_PATH = path.join(CACHE_DIR, '.sweep.lock');
const LOCK_STALE_MS = 15 * 60 * 1000;

/**
 * 加载 .env 到 process.env
 *
 * crontab 的环境变量非常干净, 没有 DATABASE_URL 的话 Prisma 连不上库。
 * 所以这里手动读一遍生产 .env (不覆盖已存在的变量)。
 */
function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    if (process.env[key] !== undefined) continue;
    let val = m[2].trim();
    // 去掉行尾注释(引号内的不算, 但生产 .env 里很少有带 # 的值)
    if (!val.startsWith('"') && !val.startsWith("'")) {
      const hash = val.indexOf(' #');
      if (hash > 0) val = val.slice(0, hash).trim();
    }
    val = val.replace(/^["']|["']$/g, '');
    process.env[key] = val;
  }
}

/** 文件名是否命中策略表里的扩展名白名单 */
function matchesExtension(name, exts) {
  if (!Array.isArray(exts) || exts.length === 0) return true;
  if (exts.includes('*')) return true;
  const lower = name.toLowerCase();
  return exts.some((ext) => lower.endsWith(ext.toLowerCase()));
}

/**
 * 按策略条目清理「某个基目录」下的用户产物文件。
 *
 * @param entry    策略条目(file 类)
 * @param baseDir  基目录(应用目录, 或某个备份目录)
 * @param now      当前时间
 * @param immediate true = 不看年龄一律删(备份目录里的副本走这条)
 * @returns { removed, scanned }
 */
async function sweepFileEntry(entry, baseDir, now, immediate) {
  const dir = path.join(baseDir, entry.target);
  // retentionDays = 0 的含义是「立即删」(不看年龄) —— 比如旧实现留在
  // public/docs/generated/ 里那份对外可下载的历史报告, 一分钟都不能留。
  const cutoff =
    immediate || entry.retentionDays === 0 ? Infinity : now - policy.retentionMs(entry);
  let removed = 0;
  let scanned = 0;

  // 目录深度: storage/<kind>/<userId>/<file> → 目标目录下最多再往里 2 层
  const walk = async (d, depth) => {
    if (depth > 3) return;
    let items;
    try {
      items = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return; // 目录不存在 = 这类数据还没产生过
    }
    for (const it of items) {
      const p = path.join(d, it.name);
      if (it.isDirectory()) {
        await walk(p, depth + 1);
        continue;
      }
      if (!it.isFile()) continue;
      if (it.name === '.sweep.lock') continue;
      if (!matchesExtension(it.name, entry.extensions)) continue;
      scanned++;
      try {
        const st = await fsp.stat(p);
        if (st.mtimeMs < cutoff) {
          await fsp.unlink(p);
          removed++;
        }
      } catch {
        // 文件已被删
      }
    }
  };

  await walk(dir, 0);
  return { removed, scanned };
}

/**
 * 抢锁: crontab 每 30 分钟跑一次, 但一次运行可能超过 30 分钟(目录大)。
 * 两个进程同时扫同一批文件会互相干扰, 所以先抢一把独占锁。
 * 抢不到就本次跳过, 下次再来(锁超过 15 分钟视为陈旧锁, 可以强拆)。
 */
async function acquireLock() {
  await fsp.mkdir(CACHE_DIR, { recursive: true });
  try {
    const fh = await fsp.open(LOCK_PATH, 'wx');
    await fh.close();
    return true;
  } catch {
    try {
      const st = await fsp.stat(LOCK_PATH);
      if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
        await fsp.unlink(LOCK_PATH).catch(() => undefined);
        const fh = await fsp.open(LOCK_PATH, 'wx');
        await fh.close();
        return true;
      }
    } catch {
      // 锁处理不了 → 本次跳过, 下次再来
    }
    return false;
  }
}

/**
 * 扫应用目录(APP_DIR)里的用户产物文件, 按策略表里的保留期删。
 */
async function sweepAppFiles(now) {
  const removed = {};
  if (!(await acquireLock())) {
    console.error('[cleanup] 上一轮还没跑完(有锁), 本次跳过文件清理');
    return removed;
  }
  try {
    for (const entry of policy.fileEntries()) {
      if (entry.autoPurge !== true) continue;
      const r = await sweepFileEntry(entry, ROOT, now, false);
      removed[entry.id] = r.removed;
    }
  } catch (e) {
    console.error('[cleanup] 应用目录文件清理失败:', e.message);
  } finally {
    await fsp.unlink(LOCK_PATH).catch(() => undefined);
  }
  return removed;
}

/**
 * 扫**所有**备份目录里的用户数据 (2026-11-19, 风险 #5)。
 *
 * 背景: 部署第 3 步是 `mv "$APP_DIR" "$BACKUP_DIR"` —— 整个应用目录被搬进
 *   /opt/compliance-saas.bak.<时间戳>/, **连用户上传的合同原件和
 *   storage/ 里的合规报告、法律文书一起搬走了**。
 *   而本脚本只扫 ROOT(= APP_DIR), 备份目录里的那些东西**永远清不掉**。
 *   事实: 11/12 部署后 cleanup 报「合同原件 0 个」, 不是因为本来就没有,
 *         而是因为它们已经躲进备份目录里了 —— 等于没清。
 *
 * 为什么备份目录里的用户数据要清:
 *   备份目录只用来回滚**代码**, 不承担用户数据。留着用户数据等于
 *   「整目录带走」这件事在磁盘上永远留一份 —— 泄露面一直在, 也不受
 *   应用目录那份保留期约束。
 *
 * 保护阀 (deliverable=true 的条目):
 *   部署过程中会出现一个窗口: 第 3 步刚把 APP_DIR 搬进备份目录, 第 4.1b 步
 *   才把 storage/ 还原回来。这个窗口里备份目录里的那份**可能是唯一的一份**。
 *   所以: 线上对应的目录都不见了(存储根目录都没了)时, 这次先不删, 下次再清。
 */
async function sweepBackupFiles(now) {
  const removed = {};
  let scanned = 0;
  const skipped = [];
  try {
    const parent = path.dirname(ROOT);
    const entries = await fsp.readdir(parent, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (!e.name.startsWith(policy.BACKUP_PREFIX)) continue;
      scanned++;
      const dir = path.join(parent, e.name);
      for (const entry of policy.fileEntries()) {
        if (entry.autoPurge !== true) continue;
        if (entry.backupPolicy === 'keep') continue;
        const immediate = entry.backupPolicy === 'purge-immediately';

        // 保护阀: 线上目录都不见了 → 备份目录里这份可能是唯一的一份, 不能删
        if (immediate && entry.deliverable === true && entry.guardPath) {
          if (!fs.existsSync(path.join(ROOT, entry.guardPath))) {
            if (!skipped.includes(entry.id)) skipped.push(entry.id);
            continue;
          }
        }

        const r = await sweepFileEntry(entry, dir, now, immediate);
        removed[entry.id] = (removed[entry.id] || 0) + r.removed;
      }
    }
  } catch (e) {
    console.error('[cleanup] 备份目录清理失败:', e.message);
  }
  return { removed, scanned, skipped };
}

/**
 * 扫数据库: 只按策略表里 autoPurge=true 的库条目动手。
 * 「怎么删」在这里, 「留多久」在策略表里。
 */
async function sweepDatabase() {
  // 数据库清理需要 DATABASE_URL; 生产由 crontab 加载 .env 后调用
  const summary = {};
  let prisma = null;
  try {
    const { PrismaClient } = require('@prisma/client');
    prisma = new PrismaClient();
  } catch (e) {
    // 数据库不可用不是致命错误(比如本地没配 DATABASE_URL)
    console.error('[cleanup] 数据库清理跳过:', e.message);
    return summary;
  }
  try {
    for (const entry of policy.dbEntries()) {
      if (entry.autoPurge !== true) continue;
      try {
        const model = prisma[entry.prismaModel];
        if (!model || typeof model.deleteMany !== 'function') {
          throw new Error(`未知的数据模型: ${entry.prismaModel}`);
        }
        const cutoff = policy.cutoffFor(entry, new Date());
        const where = { [entry.deleteField]: { lt: cutoff } };
        const res = await model.deleteMany({ where });
        summary[entry.id] = res.count;
      } catch (e) {
        // 单张表失败不影响其它表(比如表还没建: 首次部署时 crontab 可能先跑)
        console.error(`[cleanup] ${entry.label} 清理跳过:`, e.message);
        summary[entry.id] = 0;
      }
    }
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
  return summary;
}

(async () => {
  loadEnv();
  const now = new Date();
  const app = await sweepAppFiles(now);
  const backup = await sweepBackupFiles(now);
  const db = await sweepDatabase();

  // 备份目录里被清掉的用户数据(交付物类)单独报一个数 —— 那是风险 #5 的核心指标
  let backupUserData = 0;
  for (const entry of policy.fileEntries()) {
    if (entry.deliverable === true) backupUserData += backup.removed[entry.id] || 0;
  }

  const total =
    Object.values(app).reduce((a, b) => a + b, 0) +
    Object.values(backup.removed).reduce((a, b) => a + b, 0) +
    Object.values(db).reduce((a, b) => a + b, 0);

  if (total > 0 || backup.scanned > 0) {
    const seg = [];
    seg.push(`合同原件 ${app['contract-cache'] || 0} 个`);
    seg.push(`备份合同 ${backup.removed['contract-cache'] || 0} 个(扫了 ${backup.scanned} 个备份目录)`);
    seg.push(`备份用户数据 ${backupUserData} 个`);
    for (const e of policy.fileEntries()) {
      if (e.id === 'contract-cache') continue;
      seg.push(`${e.label} ${app[e.id] || 0} 个`);
    }
    for (const e of policy.dbEntries()) {
      if (e.autoPurge !== true) continue;
      seg.push(`${e.label} ${db[e.id] || 0} 条`);
    }
    console.log('[cleanup] ' + seg.join(', '));
  }

  // 把本次生效的口径也打出来: 出问题时第一眼就能看出「按什么期限清的」
  const seg = [];
  for (const e of policy.fileEntries()) {
    seg.push(`${e.label} ${e.retentionDays === 0 ? '立即删' : e.retentionDays + ' 天'}`);
  }
  for (const e of policy.dbEntries()) {
    if (e.autoPurge !== true) continue;
    seg.push(
      `${e.label} ${
        typeof e.retentionHours === 'number'
          ? e.retentionHours + ' 小时'
          : e.compareType === 'now'
            ? '到期即删'
            : e.retentionDays + ' 天'
      }`,
    );
  }
  for (const e of policy.backupEntries()) {
    seg.push(`${e.label} ${e.retentionDays} 天`);
  }
  console.log('[cleanup] 保留期口径: ' + seg.join(' / '));

  if (backup.skipped.length > 0) {
    console.error(
      '[cleanup] 备份目录里的 ' +
        backup.skipped.join('/') +
        ' 本次没清(线上对应目录不存在, 可能正在部署) —— 下次再清',
    );
  }

  process.exit(0);
})();
