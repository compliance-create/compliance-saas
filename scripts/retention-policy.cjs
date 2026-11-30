#!/usr/bin/env node
// =====================================================
// 保留期策略表 —— **唯一数据源** (2026-11-19)
// =====================================================
// 为什么要有这个文件:
//   以前「哪些数据留多久」散在三个地方 —— cleanup.cjs 里硬编码的 7/90/2,
//   backup-db.sh 里的 KEEP_DAYS=7, 隐私政策页面里的「30 天」。
//   三处各改各的 → 承诺的期限和实际执行的期限对不上, 而且没人知道哪个是真的。
//   现在: **期限只在这里定义一次**, cleanup.cjs / backup-db.sh / 部署脚本
//   全部从这里读; 隐私政策那边是对外承诺(改文案的人另有其人), 本文件是内部执行口径。
//
// 三条硬规则 (改这个文件时必须守住):
//   1. 核心业务数据(用户的合规底稿) **不设自动删除期限** —— 删了是产品事故。
//      它们的生命周期是「用户可主动导出 / 注销账号即删」(见 POST /api/users/me/delete)。
//   2. 每个条目都要写 `basis`: 为什么是这个期限。说不清依据的条目不许加进来。
//   3. 策略表只描述「留多久、谁来清」, 不描述「怎么删」—— 删的实现放在 cleanup.cjs。
//
// 用法:
//   node scripts/retention-policy.cjs --list              打印策略表(人看的)
//   node scripts/retention-policy.cjs --get db-backups.retentionDays   取一个值(脚本用的)
//   node scripts/retention-policy.cjs --check             自检, 有问题退出码非 0
//   node scripts/retention-policy.cjs --json              打印 JSON
// =====================================================
'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** 备份目录名前缀: 部署第 3 步 `mv "$APP_DIR" "$BACKUP_DIR"` 产生的目录都长这样 */
const BACKUP_PREFIX = 'compliance-saas.bak.';

// =====================================================
// 策略表
// =====================================================
// 字段说明:
//   scope        'file' = 磁盘上的文件; 'db' = 数据库表; 'backup-file' = 备份文件
//   autoPurge    true = 清理脚本会自动删; false = **永不自动删**(核心业务数据)
//   retentionDays / retentionHours  保留期限(0 = 立即删)
//   backupPolicy 备份目录里那份副本怎么处理:
//                'purge-immediately' = 一律删(不留用户数据/不留中间态)
//                'by-age'           = 按同样的期限删
//                'keep'             = 不动
//   deliverable  true = 是付费交付物。备份目录清理时对它加「保护阀」(见 cleanup.cjs)
// =====================================================
const POLICY = [
  // ---------------- 磁盘文件 ----------------
  {
    id: 'contract-cache',
    label: '合同原件',
    unit: '个',
    scope: 'file',
    target: '.cache/contract-review',
    extensions: ['.docx'],
    retentionDays: 1, // 24 小时
    autoPurge: true,
    deliverable: false,
    backupPolicy: 'purge-immediately',
    basis:
      '合同原件是用户上传的商业秘密, 不是交付物 —— 审阅结果已经落库, 原件在磁盘上待的时间越短越好。' +
      '线上只留 24 小时(够一次跨天审阅); 备份目录里不留(那份是「整目录搬走」带出来的死副本)。',
  },
  {
    id: 'report-files',
    label: '合规报告文件',
    unit: '个',
    scope: 'file',
    target: 'storage/reports',
    guardPath: 'storage',
    extensions: ['.pdf', '.docx'],
    retentionDays: 90,
    autoPurge: true,
    deliverable: true,
    backupPolicy: 'purge-immediately',
    basis:
      '合规报告 PDF/DOCX 是付费交付物, 但它是**文件的副本**: 库里的报告内容还在, 可以重新生成。' +
      '留 90 天, 与「日志 / 埋点 90 天」同一档, 覆盖一个季度内的下载与归档需求。' +
      '备份目录里不留副本 —— 备份目录只用来回滚代码, 留着用户数据就等于多一份泄露面。',
  },
  {
    id: 'legal-files',
    label: '法律文书',
    unit: '个',
    scope: 'file',
    target: 'storage/legal',
    guardPath: 'storage',
    extensions: ['.docx'],
    retentionDays: 90,
    autoPurge: true,
    deliverable: true,
    backupPolicy: 'purge-immediately',
    basis:
      '法律文书 docx 含姓名/身份证号/住址, 敏感度最高; 正文存在 LegalDocument.generatedText 里可重生成, ' +
      '文件留 90 天。备份目录里不留副本(同上)。',
  },
  {
    id: 'legacy-public-docs',
    label: '对外可下载的历史报告',
    unit: '个',
    scope: 'file',
    target: 'public/docs/generated',
    extensions: ['*'],
    retentionDays: 0, // 立即删
    autoPurge: true,
    deliverable: false,
    backupPolicy: 'purge-immediately',
    basis:
      '旧实现把报告落在 public/docs/generated/, 而 Next.js 会把 public/ 当静态目录**对外服务** —— ' +
      '任何人拿到 URL 就能匿名下载含公司名与量化金额的报告。报告已改存 storage/reports/, ' +
      '这个目录里的历史文件必须立刻清掉, 一分钟都不能留。',
  },

  // ---------------- 数据库 ----------------
  {
    id: 'ai-usage-daily',
    label: 'AI 日配额',
    unit: '条',
    scope: 'db',
    prismaModel: 'aiUsageDaily',
    deleteField: 'day',
    compareType: 'dayString',
    retentionDays: 7,
    autoPurge: true,
    basis: 'AI 日配额只用于判断「今天还能调几次」, 过了当天就没用了; 留 7 天够查用量异常。',
  },
  {
    id: 'rate-limit',
    label: '限流计数',
    unit: '条',
    scope: 'db',
    prismaModel: 'rateLimit',
    deleteField: 'windowStart',
    compareType: 'date',
    retentionHours: 2,
    autoPurge: true,
    basis: '限流窗口本身只有 2 小时, 窗口过了这条记录就是纯垃圾(忙的时候每小时几千行)。',
  },
  {
    id: 'captcha',
    label: '验证码',
    unit: '条',
    scope: 'db',
    prismaModel: 'captcha',
    deleteField: 'expiresAt',
    compareType: 'now',
    retentionDays: 0,
    autoPurge: true,
    basis: '验证码自带 expiresAt, 过期即删 —— 按「到期」判断, 不需要按天算。',
  },
  {
    id: 'track-events',
    label: '埋点事件',
    unit: '条',
    scope: 'db',
    prismaModel: 'trackEvent',
    deleteField: 'createdAt',
    compareType: 'date',
    retentionDays: 90,
    autoPurge: true,
    basis:
      '埋点是运营分析用的, 90 天够看同比/环比; 再往前的原始事件没有留存价值, ' +
      '留着只是白占表空间(每天几千行的话一年就是几百万行)。埋点里不含 PII。',
  },

  // ---------------- 备份文件 ----------------
  {
    id: 'db-backups',
    label: '数据库备份',
    unit: '个',
    scope: 'backup-file',
    target: '/var/backups/compliance',
    retentionDays: 30,
    autoPurge: true,
    basis:
      '对齐隐私政策「备份保留 30 天」的对外承诺 —— 备份里是整库数据(含个人信息), ' +
      '留 60 天就等于把「注销后 30 天内清除」的承诺架空了。下限不得低于 30 天。',
  },

  // ---------------- 核心业务数据: **永不自动删** ----------------
  // 用户的合规底稿是付费交付物, 自动删等于产品事故。
  // 生命周期: 用户可随时导出; 注销账号时由 POST /api/users/me/delete 立即删除。
  {
    id: 'core-audit-data',
    label: '审核记录与表单填写内容',
    scope: 'db',
    prismaModels: ['auditRun', 'auditAnswer'],
    autoPurge: false,
    lifecycle: 'on-export-or-account-deletion',
    basis: '用户的合规底稿是付费交付物, 自动删等于产品事故; 用户可主动导出, 注销即删。',
  },
  {
    id: 'core-report-data',
    label: '报告内容与文档记录',
    scope: 'db',
    prismaModels: ['report', 'document', 'industryAssumption'],
    autoPurge: false,
    lifecycle: 'on-export-or-account-deletion',
    basis: '同 core-audit-data: 报告内容是交付物本体, 只在用户主动导出或注销时离开。',
  },
  {
    id: 'core-legal-data',
    label: '法律文书内容与案件描述',
    scope: 'db',
    prismaModels: ['legalDocument', 'caseAnalysis'],
    autoPurge: false,
    lifecycle: 'on-export-or-account-deletion',
    basis: '同 core-audit-data: 文书正文与案件描述是交付物本体。',
  },
  {
    id: 'core-finance-data',
    label: '财务模型',
    scope: 'db',
    prismaModels: ['financeModel', 'financeModelRun'],
    autoPurge: false,
    lifecycle: 'on-export-or-account-deletion',
    basis: '同 core-audit-data: 财务模型是用户花钱做出来的东西。',
  },
  {
    id: 'core-contract-review-data',
    label: '合同审阅记录',
    scope: 'db',
    prismaModels: ['contractReview'],
    autoPurge: false,
    lifecycle: 'on-export-or-account-deletion',
    basis:
      '审阅结论与量化金额是交付物; 上传的**合同原件文件**另按 contract-cache 的 24 小时清理, ' +
      '两者不是一回事 —— 这里留的是审阅结果, 不是原件。',
  },
  {
    id: 'core-account-data',
    label: '账号主体数据',
    scope: 'db',
    prismaModels: ['user', 'account', 'session', 'subscription', 'aiConversation', 'aiChatMessage'],
    autoPurge: false,
    lifecycle: 'on-export-or-account-deletion',
    basis: '账号数据只在用户注销时删除(法定留存如财务凭证除外), 绝不按时间自动清。',
  },
];

/** 必须存在的条目 —— 少了任何一个都说明策略表被改坏了(validate 会报错) */
const REQUIRED_IDS = [
  'contract-cache',
  'report-files',
  'legal-files',
  'legacy-public-docs',
  'ai-usage-daily',
  'rate-limit',
  'captcha',
  'track-events',
  'db-backups',
  'core-audit-data',
  'core-report-data',
  'core-legal-data',
  'core-finance-data',
  'core-contract-review-data',
  'core-account-data',
];

// =====================================================
// 取数辅助
// =====================================================

/** 按 id 取条目; 取不到返回 undefined */
function get(id, list = POLICY) {
  return list.find((e) => e.id === id);
}

/** 条目的保留时长(毫秒) */
function retentionMs(entry) {
  if (!entry) return 0;
  if (typeof entry.retentionHours === 'number') return entry.retentionHours * HOUR_MS;
  if (typeof entry.retentionDays === 'number') return entry.retentionDays * DAY_MS;
  return 0;
}

/**
 * 截止时间点(用来做 where: { field: { lt: 截止 } } 的比较)
 *  compareType: 'dayString' → 'YYYY-MM-DD'(day 是字符串列)
 *                'date'      → Date 对象
 *                'now'       → 就是现在(用于 expiresAt 这种「到期即删」)
 */
function cutoffFor(entry, now = new Date()) {
  if (entry.compareType === 'now') return now;
  const t = new Date(now.getTime() - retentionMs(entry));
  if (entry.compareType === 'dayString') return t.toISOString().slice(0, 10);
  return t;
}

/** 文件类条目(清理脚本扫的目录型数据) */
function fileEntries(list = POLICY) {
  return list.filter((e) => e.scope === 'file');
}

/** 数据库类条目 */
function dbEntries(list = POLICY) {
  return list.filter((e) => e.scope === 'db');
}

/** 备份文件类条目 */
function backupEntries(list = POLICY) {
  return list.filter((e) => e.scope === 'backup-file');
}

/** 需要被自动清理的条目 */
function autoPurgeEntries(list = POLICY) {
  return list.filter((e) => e.autoPurge === true);
}

// =====================================================
// 自检 (--check): 策略表本身坏了必须报错退出, 不能带着坏口径上线
// =====================================================

/**
 * @returns {{ ok: boolean, errors: string[] }}
 */
function validate(list = POLICY) {
  const errors = [];

  if (!Array.isArray(list) || list.length === 0) {
    return { ok: false, errors: ['策略表必须是非空数组'] };
  }

  const seen = new Set();
  for (const e of list) {
    if (!e || typeof e !== 'object') {
      errors.push('策略表里有非对象条目');
      continue;
    }
    if (!e.id) errors.push('有条目没有 id');
    if (seen.has(e.id)) errors.push(`id 重复: ${e.id}`);
    seen.add(e.id);
    if (!e.label) errors.push(`${e.id}: 缺少 label`);
    if (!e.scope) errors.push(`${e.id}: 缺少 scope`);
    if (!e.basis) errors.push(`${e.id}: 缺少 basis(说不清依据的条目不许进表)`);

    if (e.scope === 'file') {
      if (!e.target) errors.push(`${e.id}: 文件类条目必须有 target`);
      if (!Array.isArray(e.extensions) || e.extensions.length === 0) {
        errors.push(`${e.id}: 文件类条目必须有 extensions`);
      }
      if (typeof e.retentionDays !== 'number' || e.retentionDays < 0) {
        errors.push(`${e.id}: retentionDays 必须是非负数`);
      }
      if (!['purge-immediately', 'by-age', 'keep'].includes(e.backupPolicy)) {
        errors.push(`${e.id}: backupPolicy 必须是 purge-immediately / by-age / keep`);
      }
    }

    if (e.scope === 'db') {
      if (e.autoPurge === true) {
        if (!e.prismaModel) errors.push(`${e.id}: 自动清理的库条目必须有 prismaModel`);
        if (!e.deleteField) errors.push(`${e.id}: 自动清理的库条目必须有 deleteField`);
        if (!['dayString', 'date', 'now'].includes(e.compareType)) {
          errors.push(`${e.id}: compareType 必须是 dayString / date / now`);
        }
        if (e.compareType !== 'now' && retentionMs(e) <= 0) {
          errors.push(`${e.id}: 自动清理的库条目必须有正的保留期限`);
        }
      } else {
        // 核心业务数据: 绝不能带保留期限 —— 带了就有被自动删的风险
        if (e.retentionDays !== undefined || e.retentionHours !== undefined) {
          errors.push(`${e.id}: 不自动删的条目不许写保留期限(会被误当成可清理项)`);
        }
        if (!e.lifecycle) errors.push(`${e.id}: 不自动删的条目必须写明 lifecycle`);
      }
    }

    if (e.scope === 'backup-file') {
      if (typeof e.retentionDays !== 'number' || e.retentionDays <= 0) {
        errors.push(`${e.id}: 备份保留期限必须是正数`);
      }
      // 隐私政策对外承诺「备份保留 30 天」, 内部口径不得低于它
      if (e.retentionDays < 30) {
        errors.push(`${e.id}: 备份保留期限 ${e.retentionDays} 天低于隐私政策承诺的 30 天`);
      }
    }
  }

  for (const id of REQUIRED_IDS) {
    if (!seen.has(id)) errors.push(`缺少必需条目: ${id}`);
  }

  return { ok: errors.length === 0, errors };
}

// =====================================================
// 打印
// =====================================================

function formatTable(list = POLICY) {
  const lines = [];
  lines.push('保留期策略表 (scripts/retention-policy.cjs)');
  lines.push('');
  lines.push('— 文件 —');
  for (const e of list.filter((x) => x.scope === 'file')) {
    const days = e.retentionDays === 0 ? '立即删' : `${e.retentionDays} 天`;
    lines.push(`  ${e.id.padEnd(20)} ${String(e.label).padEnd(14)} 保留 ${days.padEnd(8)} 备份目录: ${e.backupPolicy}`);
  }
  lines.push('— 数据库 —');
  for (const e of list.filter((x) => x.scope === 'db')) {
    if (e.autoPurge) {
      const d =
        typeof e.retentionHours === 'number'
          ? `${e.retentionHours} 小时`
          : e.compareType === 'now'
            ? '到期即删'
            : `${e.retentionDays} 天`;
      lines.push(`  ${e.id.padEnd(20)} ${String(e.label).padEnd(14)} 保留 ${d}`);
    } else {
      lines.push(`  ${e.id.padEnd(20)} ${String(e.label).padEnd(14)} 不自动删 (${e.lifecycle})`);
    }
  }
  lines.push('— 备份 —');
  for (const e of list.filter((x) => x.scope === 'backup-file')) {
    lines.push(`  ${e.id.padEnd(20)} ${String(e.label).padEnd(14)} 保留 ${e.retentionDays} 天`);
  }
  return lines.join('\n');
}

// =====================================================
// CLI
// =====================================================
function main(argv) {
  const cmd = argv[0];

  if (cmd === '--check') {
    const r = validate();
    if (!r.ok) {
      console.error('[retention-policy] 策略表自检失败:');
      for (const e of r.errors) console.error('  - ' + e);
      return 1; // 非 0 退出码 —— 部署脚本靠它拦住坏口径上线
    }
    console.log('[retention-policy] 策略表自检通过 (' + POLICY.length + ' 个条目)');
    return 0;
  }

  if (cmd === '--json') {
    console.log(JSON.stringify(POLICY, null, 2));
    return 0;
  }

  if (cmd === '--get') {
    const key = argv[1];
    if (!key) {
      console.error('用法: node scripts/retention-policy.cjs --get <id>[.<字段>]');
      return 1;
    }
    const [id, field] = key.split('.');
    const e = get(id);
    if (!e) {
      console.error('[retention-policy] 找不到条目: ' + id);
      return 1;
    }
    if (!field) {
      console.log(JSON.stringify(e));
      return 0;
    }
    if (!(field in e)) {
      console.error(`[retention-policy] 条目 ${id} 没有字段 ${field}`);
      return 1;
    }
    const v = e[field];
    console.log(typeof v === 'object' ? JSON.stringify(v) : String(v));
    return 0;
  }

  console.log(formatTable());
  return 0;
}

module.exports = {
  POLICY,
  REQUIRED_IDS,
  BACKUP_PREFIX,
  DAY_MS,
  HOUR_MS,
  get,
  retentionMs,
  cutoffFor,
  fileEntries,
  dbEntries,
  backupEntries,
  autoPurgeEntries,
  validate,
  formatTable,
};

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}
