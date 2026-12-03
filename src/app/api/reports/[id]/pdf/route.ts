// PDF 导出 - POST /api/reports/[id]/pdf
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser, hasMethodologyAccess } from '@/lib/auth-helpers';
import { generateReportPdf, savePdfToStorage } from '@/lib/pdf-report';
import { trackEvent } from '@/lib/track-server';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';
import {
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

// 与 docx 路由共享同一份数据组装
async function loadReportData(reportId: string, userId: string) {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    include: {
      run: { include: { answers: { include: { item: true } } } },
      module: true,
      user: true,
    },
  });
  if (!report || report.userId !== userId) return null;
  return report;
}

function safeArr(s: string | null): string[] {
  if (!s) return [];
  try {
    return JSON.parse(s) as string[];
  } catch {
    return [];
  }
}

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(_req, 'report', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  const report = await loadReportData(id, user.id);
  if (!report) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  // ⚠ 2026-11-19 安全整改(中风险 #4): 导出的 pdf 里也不能出现无权限用户的量化金额
  const quantified = await hasMethodologyAccess(user.id);

  // ⚠ 2026-11-21: 明细缺失检测(与报告页、docx 导出同一份口径)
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

  // 整理数据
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
  //   用工总人数取审核记录, 人均月工资取行业假设 —— 与报告页/docx 导出同一份口径。
  const storedAssumption = await prisma.industryAssumption.findFirst({
    where: { userId: user.id },
  });
  const quantAssumption = {
    headcount: report.run.headcount ?? 0,
    avgSalaryCents: storedAssumption?.avgSalaryCents ?? 0,
  };
  const docRows: DocItem[] = [];
  for (const ans of report.run.answers) {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(ans.answerJson);
    } catch {
      parsed = {};
    }
    // ⚠ 2026-11-21: 这里**不用 ✅/❌ emoji** ——
    //   PDF 嵌入的是中文字体(SimHei/思源黑体一类), 里面**没有 emoji 字形**,
    //   写进 PDF 会变成豆腐块(实测)。Word 导出的 docx 不受影响(Word 会自己回退到 emoji 字体)。
    const answerText =
      parsed.compliant === true
        ? '合规'
        : parsed.compliant === false
          ? `不合规: ${String(parsed.note ?? '未说明')}`
          : String(parsed.note ?? '未填写');
    docRows.push({
      chapter: ans.item.chapter,
      chapterTitle: ans.item.chapterTitle,
      orderIndex: ans.item.orderIndex,
      industryScope: ans.item.industryScope ?? '',
      title: ans.item.title,
      riskLevel: ans.item.riskLevel,
      keyPoints: ans.item.keyPoints,
      legalBasis: safeArr(ans.item.legalBasis).join('; '),
      answer: answerText,
      impactCents: quantified ? (ans.impactCents ?? undefined) : undefined,
      impactNarrative: quantified ? (ans.impactNarrative ?? undefined) : undefined,
      // ⚠ 2026-12-03(第二十四版): 每一项的具体量化公式。
      //   无量化权限时只剩公式结构(不含代入值) —— 代入值里就是金额。
      quantBasis: resolveItemQuantBasis({
        module: report.module.slug,
        chapter: ans.item.chapter,
        orderIndex: ans.item.orderIndex,
        impactKey: ans.item.impactKey,
        answer: parsed,
        assumption: quantAssumption,
        quantified,
        // ⚠ 存量报告: 审核发生在量化公式上线前, 这笔敞口没进过总额 —— 导出里要讲清楚。
        recordedCents: ans.impactCents,
        // ⚠ 存量旧口径(修复前第9章一律按 2N 算): 认出它就在这一项后面挂说明。
        recordedNarrative: ans.impactNarrative,
      }).basisText,    });
  }
  // ⚠ 2026-11-27 行业风险类型化: 导出也按「行业专属 / 通用」分区,
  //   行业专属排在前面。分组规则与审核页、报告页共用同一套纯函数
  //   (src/lib/industry-scope.ts), 免得三处各写一遍漂移。
  const industryLabel = getIndustryLabel(report.run.industryCode);
  const sections = buildReportSections(docRows, industryLabel).map((g) => ({
    chapterTitle: g.chapterTitle,
    blockTitle: g.blockTitle,
    items: g.rows,
  }));

  // ⚠ 2026-11-29: 存量旧口径金额的口径说明(与报告页、docx 导出同一份口径)。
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

  // ⚠ 摘要要点里也要标出旧口径那部分(与 docx 导出同一份口径)。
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

  const buffer = await generateReportPdf({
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
        if (s?.aiAdviceQuantified === true && !quantified) return undefined;
        return s?.aiAdvice;
      } catch {
        return undefined;
      }
    })(),
  });

  const filename = `${report.module.slug}_summary_${report.id.slice(-8)}_${Date.now()}.pdf`;
  // ⚠ 2026-11-19: 改存 storage/(public/ 之外), 下载走鉴权接口
  const storageKey = await savePdfToStorage(buffer, user.id, filename);
  const doc = await prisma.document.create({
    data: {
      userId: user.id,
      reportId: report.id,
      docType: 'SUMMARY',
      format: 'PDF',
      storageKey,
      sizeBytes: buffer.length,
    },
  });
  // 转化漏斗: 导出了 PDF 报告
  await trackEvent({
    event: 'export_clicked',
    userId: user.id,
    slug: report.moduleId,
    props: { format: 'pdf' },
  });

  return NextResponse.json({
    ok: true,
    documentId: doc.id,
    url: `/api/documents/${doc.id}/download`,
    sizeBytes: buffer.length,
  });
}
