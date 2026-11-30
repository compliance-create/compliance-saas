#!/usr/bin/env node
// =====================================================
// 转化漏斗报表 (2026-11-14 起, 2026-11-15 重构)
// =====================================================
// 用法 (服务器上):
//   cd /opt/compliance-saas && node scripts/track-report.cjs [天数]
//   node scripts/track-report.cjs 30
//
// 输出:
//   1. 漏斗各级转化率(获客 → 注册 → 激活 → 付费意图)
//   2. 事件明细计数
//   3. 按天趋势
//   4. 来源归因(注册成功按渠道) + 渠道流量(全部事件)
//   5. 模块入口分布
//
// 口径说明(重要, 别自己瞎算):
//   - 访客数按 **visitorId 去重**(一个浏览器算一个访客), 不是按事件条数
//   - 事件条数 = 总次数, 一个访客可以产生多条
//   - 转化率 = 本级去重访客数 ÷ 上一级去重访客数
//
// ⚠ 聚合逻辑不在这里 —— 统一走 src/lib/track-report-core.js,
//   后台看板 /admin/track 用的是同一份代码, 两边数字永远一致。
//   别在这个文件里另写一套聚合, 会和看板对不上。
//
// ⚠ renderReport() 是纯函数(入参=事件行, 出参=报表文本),
//   不碰数据库 —— 这样单测能在**没有数据库**的机器上验证报表数字。
//
// 退出码: 0 = 正常(哪怕一条数据都没有), 1 = 执行失败
// =====================================================
const fs = require('fs');
const path = require('path');

const core = require('../src/lib/track-report-core.js');

const ROOT = path.join(__dirname, '..');
const DAYS = Math.max(1, Number(process.argv[2]) || 30);

/** 加载 .env (cron/裸 node 环境没有 DATABASE_URL, prisma 连不上) */
function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    let v = m[2].trim();
    if (!v.startsWith('"') && !v.startsWith("'")) {
      const h = v.indexOf(' #');
      if (h > 0) v = v.slice(0, h).trim();
    }
    process.env[m[1]] = v.replace(/^["']|["']$/g, '');
  }
}

/** 漏斗定义 —— 和 src/lib/track-events.ts 保持一致(单测会逐项比对) */
const FUNNEL = [
  // ⚠ 与 src/lib/track-events.ts 的 FUNNEL_STAGES **逐项一致** ——
  //   tests/unit/track-events.test.cjs 会比对两边的 key / 名称 / 事件集合,
  //   对不上直接判红。实务库是公开可读的获客页 -> 获客级;
  //   实务库 AI 问答要有有效订阅才能用 -> 激活级。
  { key: 'acquire', label: '获客', events: ['landing_view', 'pricing_view', 'cta_click', 'industry_index_view', 'industry_view', 'case_view', 'method_view', 'partner_check_view', 'labour_guide_view', 'signup_view'] },
  { key: 'signup', label: '注册', events: ['signup_view', 'signup_completed', 'signup_failed'] },
  {
    key: 'activate',
    label: '激活',
    events: [
      'login_success',
      'dashboard_view',
      'module_view',
      'audit_completed',
      'contract_reviewed',
      'finance_run',
      'export_clicked',
      'labour_guide_answer',
    ],
  },
  { key: 'pay', label: '付费意图', events: ['paywall_hit', 'upgrade_clicked', 'checkout_started'] },
];

const EVENT_LABELS = {
  landing_view: '落地页浏览',
  pricing_view: '查看定价',
  cta_click: '点击行动按钮',
  industry_index_view: '行业总览页浏览',
  industry_view: '行业落地页浏览',
  case_view: '案例页浏览',
  method_view: '方法论页浏览',
  partner_check_view: '背景核查页浏览',
  signup_view: '打开注册页',
  signup_completed: '注册成功',
  signup_failed: '注册失败',
  login_success: '登录成功',
  login_failed: '登录失败',
  dashboard_view: '进入工作台',
  module_view: '进入模块',
  audit_started: '开始一次审核',
  audit_completed: '完成一次审核',
  contract_reviewed: 'AI 合同审阅',
  finance_imported: 'Excel 导入财务数据',
  finance_run: '运行财务模型',
  export_clicked: '导出文件',
  paywall_hit: '撞到付费门禁',
  upgrade_clicked: '点击升级',
  checkout_started: '发起支付',
  // ---------- 劳动用工实务库 (2026-11-28 / 2026-11-30) ----------
  // ⚠ 这四条**必须**与 src/lib/track-events.ts 的 TRACK_EVENTS 同名同说明,
  //   否则事件明细里查不到(报表按 EVENT_LABELS 渲染)。
  labour_guide_view: '劳动用工实务库浏览',
  labour_guide_answer: '实务库 AI 问答',
  // ⚠ 诊断用事件, 不进漏斗阶段: 回答没通过内容校验, 说明提示词或端口有问题。
  labour_guide_answer_invalid: '实务库 AI 问答未通过校验',
  // ⚠ 诊断用事件: 触发了自修复重试 —— 没它就看不出软检查在生产上触发过没有。
  labour_guide_answer_repaired: '实务库 AI 问答触发自修复重试',
};

/**
 * 比率 → 百分比文本
 *
 * ⚠ 注意口径: 聚合核心返回的 rate 已经是**比值**(0.333),
 *   不是百分数(33.3)。别再用老的 pct(a, b) 两参数写法 ——
 *   那样传进来只会有 '—', 整列转化率会静默变成「—」(2026-11-15 单测抓到的)。
 */
function pctRatio(r) {
  if (r === null || r === undefined || !Number.isFinite(r)) return '—';
  return (r * 100).toFixed(1) + '%';
}

/**
 * 把事件行渲染成报表文本 —— **纯函数, 不碰数据库**
 * @param {Array} events 事件行
 * @param {number} days 统计窗口天数
 * @param {string} sinceDay YYYY-MM-DD
 * @returns {string}
 */
function renderReport(events, days, sinceDay) {
  const out = [];
  const say = (s) => out.push(s === undefined ? '' : s);

  say('════════════════════════════════════════');
  say(`  转化漏斗报表 · 最近 ${days} 天 (自 ${sinceDay})`);
  say('════════════════════════════════════════');

  if (!events.length) {
    say('');
    say('  这段时间还没有任何埋点数据。');
    say('  可能原因: 部署后还没人访问 / 埋点表还没建好(prisma db push)。');
    say('');
  }

  // ---------- 1. 漏斗 ----------
  say('');
  say('▶ 漏斗各级(去重访客, 逐级取交集)');
  say('  ' + '级别'.padEnd(12) + '事件数'.padStart(8) + '访客数'.padStart(8) + '相对上一级'.padStart(12));
  for (const stage of core.aggregateFunnel(events, FUNNEL)) {
    // 原始数与漏斗数不一致时把原始数带上 —— 不然会以为数据丢了
    const extra =
      stage.raw_visitors !== stage.visitors || stage.raw_events !== stage.events
        ? '  (原始 ' + stage.raw_visitors + ' 人 / ' + stage.raw_events + ' 次)'
        : '';
    say(
      '  ' +
        stage.label.padEnd(12) +
        String(stage.events).padStart(8) +
        String(stage.visitors).padStart(8) +
        String(pctRatio(stage.rate)).padStart(12) +
        extra,
    );
  }

  // ---------- 2. 事件明细 ----------
  say('');
  say('▶ 事件明细(总次数 / 去重访客)');
  for (const row of core.aggregateEvents(events, EVENT_LABELS)) {
    say(
      '  ' +
        (row.label + '').padEnd(22) +
        String(row.events).padStart(8) +
        String(row.visitors).padStart(8),
    );
  }

  // ---------- 3. 按天 ----------
  say('');
  say('▶ 按天(事件总数)');
  const days2 = core.dailySeries(events);
  if (!days2.length) {
    say('  (无数据)');
  } else {
    for (const d of days2) {
      say('  ' + d.day + '  ' + String(d.count).padStart(6) + '  ' + '█'.repeat(Math.min(60, d.count)));
    }
  }

  // ---------- 4. 来源归因 ----------
  say('');
  say('▶ 来源归因(注册成功按渠道)');
  const srcRows = core.sourceAttribution(events);
  if (!srcRows.length) {
    say('  (还没有注册成功事件)');
  } else {
    say('  ' + '来源'.padEnd(34) + '注册'.padStart(6) + '用户'.padStart(6));
    for (const s of srcRows) {
      say('  ' + s.source.slice(0, 33).padEnd(34) + String(s.signups).padStart(6) + String(s.users).padStart(6));
    }
  }

  // ---------- 4b. 渠道流量(全部事件) ----------
  say('');
  say('▶ 渠道流量(全部事件)');
  const trafficRows = core.trafficBySource(events);
  if (!trafficRows.length) {
    say('  (无数据)');
  } else {
    say('  ' + '来源'.padEnd(34) + '事件'.padStart(6) + '访客'.padStart(6));
    for (const t of trafficRows) {
      say('  ' + t.source.slice(0, 33).padEnd(34) + String(t.events).padStart(6) + String(t.visitors).padStart(6));
    }
  }

  // ---------- 5. 模块使用分布 ----------
  say('');
  say('▶ 模块入口分布(module_view)');
  const modRows = core.moduleDistribution(events);
  if (!modRows.length) {
    say('  (还没有进入模块的事件)');
  } else {
    say('  ' + '模块'.padEnd(20) + '次数'.padStart(8) + '访客'.padStart(8));
    for (const m of modRows) {
      say('  ' + m.slug.padEnd(20) + String(m.events).padStart(8) + String(m.visitors).padStart(8));
    }
  }

  say('');
  say('════════════════════════════════════════');
  say('  总事件数: ' + events.length + ' · 去重访客: ' + core.uniqueVisitors(events));
  say('════════════════════════════════════════');

  return out.join('\n');
}

/** 查库 + 打印 */
async function main() {
  loadEnv();
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();

  const since = new Date(Date.now() - DAYS * 24 * 3600 * 1000);
  const day = since.toISOString().slice(0, 10);

  const events = await prisma.trackEvent.findMany({
    where: { createdAt: { gte: since } },
    select: {
      event: true,
      day: true,
      visitorId: true,
      userId: true,
      slug: true,
      source: true,
      medium: true,
      campaign: true,
      referrer: true,
    },
  });

  console.log(renderReport(events, DAYS, day));

  await prisma.$disconnect();
}

// 被 require 时只取定义, 不跑报表(否则会连数据库); 被直接执行时才跑
if (require.main === module) {
  main().catch(async (e) => {
    console.error('报表执行失败:', e);
    try {
      const { PrismaClient } = require('@prisma/client');
      await new PrismaClient().$disconnect();
    } catch {}
    process.exit(1);
  });
}

/**
 * 导出定义 + 纯函数渲染器, 供单测比对。
 * (报表脚本读不了 TS, 所以这里有一份手抄的漏斗/事件说明 ——
 *  tests/unit/track-events.test.cjs 会把它和 src/lib/track-events.ts 逐项比对,
 *  对不上直接单测变红, 漂移不会流到报表里。)
 */
module.exports = { FUNNEL, EVENT_LABELS, renderReport, main };
