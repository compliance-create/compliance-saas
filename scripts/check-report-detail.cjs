#!/usr/bin/env node
// =====================================================
// 报告明细缺失巡检 (2026-11-21)
// =====================================================
// 查什么:
//   「有汇总、没明细」的报告 —— 报告页会显示评级/风险数量/量化金额,
//   但逐项审核记录(AuditAnswer)不在了。用户看到的是一份看起来完整的报告,
//   实际缺了最关键的内容。
//
// 怎么产生的 (2026-11-21 已定位):
//   prisma/seed.ts 以前用 deleteMany 重建 ChecklistItem, 而 schema 里
//   AuditAnswer.itemId → ChecklistItem 是 onDelete: Cascade
//   → 每次部署都把用户的逐项作答级联删光。
//   seed 已经改成按稳定键幂等更新(不再删), 所以**不会再发生**;
//   本脚本是给"万一又发生了"留的一双眼睛, 以及给存量数据做体检。
//
// ⚠ 本脚本**只读**: 不删、不改、不补任何数据。
//   存量异常报告的处理口径是「只提示、不动数据」——
//   报告页与导出文件会明确提示"明细数据缺失", 历史的汇总快照原样保留。
//
// 用法 (服务器上):
//   cd /opt/compliance-saas && node scripts/check-report-detail.cjs
// 退出码: 0 = 没有异常, 1 = 有异常(便于接监控), 2 = 执行失败
// =====================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/** 加载 .env (cron 环境变量很干净, 没有 DATABASE_URL 连不上库) */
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
    if (!val.startsWith('"') && !val.startsWith("'")) {
      const hash = val.indexOf(' #');
      if (hash > 0) val = val.slice(0, hash).trim();
    }
    val = val.replace(/^["']|["']$/g, '');
    process.env[key] = val;
  }
}

/** 数字兜底(不猜) */
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

(async () => {
  loadEnv();
  let PrismaClient;
  try {
    ({ PrismaClient } = require('@prisma/client'));
  } catch (e) {
    console.error('[check-report-detail] 加载 Prisma 失败: ' + e.message);
    process.exit(2);
  }

  const client = new PrismaClient();
  let rows = [];
  try {
    rows = await client.report.findMany({
      select: {
        id: true,
        generatedAt: true,
        rating: true,
        highRiskCount: true,
        midRiskCount: true,
        lowRiskCount: true,
        totalImpactCents: true,
        summaryJson: true,
        userId: true,
        module: { select: { slug: true, name: true } },
        run: { select: { id: true, _count: { select: { answers: true } } } },
      },
    });
  } catch (e) {
    console.error('[check-report-detail] 查库失败: ' + e.message);
    await client.$disconnect().catch(() => {});
    process.exit(2);
  }

  const anomalies = [];
  for (const r of rows) {
    const answers = r.run ? r.run._count.answers : 0;
    if (answers > 0) continue;
    const riskTotal = num(r.highRiskCount) + num(r.midRiskCount) + num(r.lowRiskCount);
    let breakdown = 0;
    if (r.summaryJson) {
      try {
        const parsed = JSON.parse(r.summaryJson);
        const summary =
          parsed && typeof parsed === 'object' && parsed.summary
            ? parsed.summary
            : parsed;
        if (summary && Array.isArray(summary.breakdown)) breakdown = summary.breakdown.length;
      } catch {
        breakdown = 0;
      }
    }
    // 汇总说"我统计过 N 项", 但逐项作答一条都没有 → 明细缺失
    if (riskTotal === 0 && breakdown === 0) continue;
    anomalies.push({
      id: r.id,
      date: r.generatedAt ? new Date(r.generatedAt).toISOString().slice(0, 10) : '?',
      module: r.module ? r.module.name : '?',
      rating: r.rating,
      high: num(r.highRiskCount),
      mid: num(r.midRiskCount),
      low: num(r.lowRiskCount),
      total: num(r.totalImpactCents),
      breakdown,
      userId: r.userId,
    });
  }

  await client.$disconnect().catch(() => {});

  console.log('[check-report-detail] 报告总数: ' + rows.length);
  if (anomalies.length === 0) {
    console.log('[check-report-detail] 没有「有汇总、没明细」的报告 ✓');
    process.exit(0);
  }

  console.log('');
  console.log('[check-report-detail] ⚠ 发现 ' + anomalies.length + ' 份「有汇总、没明细」的报告:');
  console.log('');
  console.log('  报告ID        日期        模块        评级  高/中/低  汇总项  金额(元)  用户ID');
  for (const a of anomalies) {
    console.log(
      '  ' +
        a.id.padEnd(14) +
        ' ' +
        a.date.padEnd(12) +
        ' ' +
        String(a.module).padEnd(12) +
        ' ' +
        String(a.rating).padEnd(5) +
        ' ' +
        (a.high + '/' + a.mid + '/' + a.low).padEnd(9) +
        ' ' +
        String(a.breakdown).padEnd(8) +
        ' ' +
        (a.total / 100).toFixed(2).padStart(12) +
        '  ' +
        a.userId,
    );
  }
  console.log('');
  console.log('[check-report-detail] 处理口径: 只提示、不动数据。');
  console.log(
    '[check-report-detail] 报告页与 PDF/DOCX 导出会明确提示「明细数据缺失」, 并标明汇总数字的生成时间。',
  );
  console.log(
    '[check-report-detail] 若要重新得到逐项结论, 让用户在该模块重新发起一次审核(原报告的汇总快照保留)。',
  );
  process.exit(1);
})().catch((e) => {
  console.error('[check-report-detail] 未预期的错误: ' + (e && e.message ? e.message : e));
  process.exit(2);
});
