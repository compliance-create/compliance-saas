import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser, hasMethodologyAccess } from '@/lib/auth-helpers';
import { generateSummaryDocx, saveDocxToStorage } from '@/lib/doc-generator';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';
import {
  redactReportQuantification,
  buildExportTotals,
  buildSummaryBullets,
} from '@/lib/quantification-gate';
import {
  buildDetailNotice,
  detectReportDetailStatus,
  logReportDetailMissing,
} from '@/lib/report-detail-status';
import {
  buildEstimateBasisNotice,
  detectLegacyEstimate,
  logLegacyEstimateFound,
} from '@/lib/report-estimate-basis';
import { getIndustryLabel } from '@/lib/industry-codes';
import { buildReportSections } from '@/lib/industry-scope';
import { resolveItemQuantBasis } from '@/lib/quant-basis-report';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const report = await prisma.report.findUnique({
    where: { id },
    include: { run: { include: { answers: { include: { item: true } } } }, module: true },
  });
  if (!report || report.userId !== user.id)
    return NextResponse.json({ error: 'not_found' }, { status: 404 });

  // ⚠ 2026-11-19 安全整改(中风险 #4): 行业方法论量化是专业年包专属。
  //   以前这个接口**原样返回整个 report**(含 totalImpactCents / revenueImpactPct /
  //   profitImpactPct 与每条 answer 的 impactCents), 付费墙只在页面上,
  //   低档用户直接调接口就能拿到完整金额。现在闸门下沉到接口层。
  const quantified = await hasMethodologyAccess(user.id);
  return NextResponse.json({ report: redactReportQuantification(report, quantified) });
}

// 下载为 docx
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'report', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  const report = await prisma.report.findUnique({
    where: { id },
    include: { run: { include: { answers: { include: { item: true } } } }, module: true, user: true },
  });
  if (!report || report.userId !== user.id)
    return NextResponse.json({ error: 'not_found' }, { status: 404 });

  // 量化权限 (专业年包专属) —— 决定导出文件里能不能出现金额
  const quantified = await hasMethodologyAccess(user.id);

  // ⚠ 2026-11-21: 明细缺失检测。
  //   历史上有报告的逐项作答被 seed 的级联删删光, 汇总快照却还在 ——
  //   导出文件当时是一份"有评级有金额、但明细章节空着"的报告, 用户毫无察觉。
  //   现在有汇总没明细时: ① 文件里写清"明细缺失"并标明汇总数字的生成时间;
  //   ② 不导出空白明细章节; ③ 服务端留一条告警日志。
  const detailStatus = detectReportDetailStatus({
    answerCount: report.run.answers.length,
    summaryJson: report.summaryJson,
    highRiskCount: report.highRiskCount,
    midRiskCount: report.midRiskCount,
    lowRiskCount: report.lowRiskCount,
    generatedAt: report.generatedAt,
  });
  const detailNotice = buildDetailNotice(detailStatus, 'export');
  if (detailStatus.missing) {
    logReportDetailMissing({
      reportId: report.id,
      userId: user.id,
      moduleName: report.module.name,
      generatedAt: report.generatedAt,
      riskCounts: {
        high: report.highRiskCount,
        mid: report.midRiskCount,
        low: report.lowRiskCount,
      },
    });
  }

  // 整理 sections
  type DocItem = {
    chapter: string;
    chapterTitle: string;
    orderIndex: number;
    industryScope: string;
    title: string;
    riskLevel: string;
    keyPoints: string;
    legalBasis: string;
    answer: string;
    impactCents?: number;
    impactNarrative?: string;
    quantBasis?: string;
  };
  // ⚠ 2026-12-03(第二十四版) 逐项「计算依据」的基数来源:
  //   用工总人数取审核记录, 人均月工资取行业假设 —— 与报告页/审核写入同一份口径。
  const storedAssumption = await prisma.industryAssumption.findFirst({
    where: { userId: user.id },
  });
  const quantAssumption = {
    headcount: report.run.headcount ?? 0,
    avgSalaryCents: storedAssumption?.avgSalaryCents ?? 0,
  };
  const docRows: DocItem[] = [];
  for (const ans of report.run.answers) {
    let parsedAnswer: Record<string, unknown> = {};
    try {
      parsedAnswer = JSON.parse(ans.answerJson);
    } catch {
      parsedAnswer = {};
    }
    const answerText =
      parsedAnswer.compliant === true
        ? '✅ 合规'
        : parsedAnswer.compliant === false
          ? `❌ 不合规: ${String(parsedAnswer.note ?? '未说明')}`
          : String(parsedAnswer.note ?? '未填写');
    docRows.push({
      chapter: ans.item.chapter,
      chapterTitle: ans.item.chapterTitle,
      orderIndex: ans.item.orderIndex,
      industryScope: ans.item.industryScope ?? '',
      title: ans.item.title,
      riskLevel: ans.item.riskLevel,
      keyPoints: ans.item.keyPoints,
      legalBasis: safeJson<string[]>(ans.item.legalBasis, []).join('; '),
      answer: answerText,
      // 无量化权限时不带金额(导出文件里也不能漏)
      impactCents: quantified ? (ans.impactCents ?? undefined) : undefined,
      impactNarrative: quantified ? (ans.impactNarrative ?? undefined) : undefined,
      // ⚠ 2026-12-03(第二十四版): 每一项的具体量化公式。
      //   无量化权限时只剩公式结构(不含代入值) —— 代入值里就是金额。
      quantBasis: resolveItemQuantBasis({
        module: report.module.slug,
        chapter: ans.item.chapter,
        orderIndex: ans.item.orderIndex,
        impactKey: ans.item.impactKey,
        answer: parsedAnswer,
        assumption: quantAssumption,
        quantified,
        // ⚠ 存量报告: 审核发生在量化公式上线前, 这笔敞口没进过总额 —— 导出里要讲清楚。
        recordedCents: ans.impactCents,
        // ⚠ 存量旧口径(修复前第9章一律按 2N 算): 认出它就在这一项后面挂说明。
        recordedNarrative: ans.impactNarrative,
      }).basisText,
    });
  }
  // ⚠ 2026-11-27 行业风险类型化: 导出按「行业专属 / 通用」分区, 行业专属在前。
  //   分组规则与审核页、报告页共用同一套纯函数(src/lib/industry-scope.ts)。
  const industryLabel = getIndustryLabel(report.run.industryCode);
  const sections = buildReportSections(docRows, industryLabel).map((g) => ({
    chapterTitle: g.chapterTitle,
    blockTitle: g.blockTitle,
    items: g.rows,
  }));

  // ⚠ 2026-11-29: 存量旧口径金额的口径说明(与报告页、pdf 导出同一份口径)。
  //   兜底公式凭空造钱的问题已修, 但存量审核记录不改写 —— 导出文件里
  //   必须写清这部分金额的来历, 否则客户拿到的是一份看不出数字口径的报告。
  const estimateStatus = detectLegacyEstimate({
    answers: report.run.answers,
    summaryJson: report.summaryJson,
    totalImpactCents: report.totalImpactCents,
    generatedAt: report.generatedAt,
  });
  const estimateBasisNotice = buildEstimateBasisNotice(estimateStatus, 'export', quantified);
  if (estimateStatus.hasLegacyEstimate) {
    logLegacyEstimateFound({
      reportId: report.id,
      userId: user.id,
      moduleName: report.module.name,
      legacyItemCount: estimateStatus.legacyItemCount,
      legacyImpactCents: estimateStatus.legacyImpactCents,
      totalImpactCents: estimateStatus.totalImpactCents,
    });
  }

  // ⚠ 摘要要点里也要标出旧口径那部分 —— 否则「按《行业分析方法论》折算」
  //   这句话会跟上面的口径说明自相矛盾(要点是最常被客户转发的一行)。
  const bullets = buildSummaryBullets(
    report,
    quantified,
    estimateStatus.hasLegacyEstimate
      ? {
          legacyItemCount: estimateStatus.legacyItemCount,
          legacyImpactCents: estimateStatus.legacyImpactCents,
        }
      : null,
  );

  const buffer = await generateSummaryDocx({
    title: `${report.module.name} · 高管摘要`,
    subtitle: `——基于《行业分析方法论》量化呈现`,
    companyName: report.user.companyName ?? report.user.name ?? '委托方',
    moduleName: report.module.name,
    rating: report.rating as 'RED' | 'YELLOW' | 'GREEN',
    generatedAt: report.generatedAt,
    totals: buildExportTotals(report, quantified),
    sections,
    summaryBullets: bullets,
    detailNotice: detailNotice
      ? { title: detailNotice.title, body: detailNotice.body }
      : undefined,
    estimateBasisNotice: estimateBasisNotice
      ? { title: estimateBasisNotice.title, body: estimateBasisNotice.body }
      : undefined,
    aiAdvice: (() => {
      try {
        const s = report.summaryJson ? JSON.parse(report.summaryJson) : null;
        // 带金额的 AI 建议只对有量化权限的人可见
        if (s?.aiAdviceQuantified === true && !quantified) return undefined;
        return s?.aiAdvice;
      } catch {
        return undefined;
      }
    })(),
  });
  const filename = `${report.module.slug}_summary_${report.id.slice(-8)}_${Date.now()}.docx`;
  // ⚠ 2026-11-19: 改存 storage/(public/ 之外), 下载走鉴权接口
  const storageKey = await saveDocxToStorage(buffer, user.id, filename);
  // 记录
  const doc = await prisma.document.create({
    data: {
      userId: user.id,
      reportId: report.id,
      docType: 'SUMMARY',
      format: 'DOCX',
      storageKey,
      sizeBytes: buffer.length,
    },
  });
  return NextResponse.json({
    ok: true,
    documentId: doc.id,
    url: `/api/documents/${doc.id}/download`,
    sizeBytes: buffer.length,
  });
}

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
