import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Fragment } from 'react';
import { Sparkles, Lock } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireUser, hasMethodologyAccess } from '@/lib/auth-helpers';
import { formatCents, pct } from '@/lib/utils';
import { DownloadButton } from '@/components/modules/DownloadButton';
import { AiReportAdvice } from '@/components/modules/AiReportAdvice';
import { AskAiAboutReport } from '@/components/modules/AskAiAboutReport';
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

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const hasMethodology = await hasMethodologyAccess(user.id);
  const report = await prisma.report.findUnique({
    where: { id },
    include: {
      run: { include: { answers: { include: { item: true } } } },
      module: true,
      user: true,
    },
  });
  if (!report || report.userId !== user.id) notFound();

  // ⚠ 2026-11-27 行业风险类型化: 报告明细按「行业专属 / 通用」分区。
  //   分组规则与审核页、PDF 导出、DOCX 导出共用同一套纯函数
  //   (src/lib/industry-scope.ts) —— 四处口径必须一致, 否则
  //   「页面上分了区、导出的 PDF 没分」这种对不上会再来一次。
  const industryLabel = getIndustryLabel(report.run.industryCode);
  const reportGroups = buildReportSections(
    report.run.answers.map((a) => ({
      chapter: a.item.chapter,
      chapterTitle: a.item.chapterTitle,
      orderIndex: a.item.orderIndex,
      industryScope: a.item.industryScope ?? '',
      answer: a,
    })),
    industryLabel,
  );
  const industryRowCount = reportGroups
    .filter((g) => g.section === 'industry')
    .reduce((n, g) => n + g.rows.length, 0);
  const generalRowCount = reportGroups
    .filter((g) => g.section === 'general')
    .reduce((n, g) => n + g.rows.length, 0);

  const topImpacts = [...report.run.answers]
    .filter((a) => (a.impactCents ?? 0) > 0)
    .sort((a, b) => (b.impactCents ?? 0) - (a.impactCents ?? 0))
    .slice(0, 5);

  // ⚠ 2026-12-03(第二十四版) 逐项「计算依据」。
  //   报告里每一项都要有一条**具体**的量化公式 ——
  //   定性项取自登记表(src/lib/data/quant-basis-*.ts),
  //   定量项取自 ImpactRule.formula。
  //   公式里要代入基数(人数/工资/金额/时长), 基数来自审核时填的数字与行业假设。
  //   ⚠ 付费墙: 无量化权限的人只拿到**公式结构**, 不含任何数值 ——
  //     代入值里就是金额, 泄了等于把付费产出送出去。
  const storedAssumption = await prisma.industryAssumption.findFirst({
    where: { userId: user.id },
  });
  const quantAssumption = {
    headcount: report.run.headcount ?? 0,
    avgSalaryCents: storedAssumption?.avgSalaryCents ?? 0,
  };
  const quantBasisByAnswerId = new Map<string, string>();
  for (const a of report.run.answers) {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(a.answerJson) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    const resolved = resolveItemQuantBasis({
      module: report.module.slug,
      chapter: a.item.chapter,
      orderIndex: a.item.orderIndex,
      impactKey: a.item.impactKey,
      answer: parsed,
      assumption: quantAssumption,
      quantified: hasMethodology,
      // ⚠ 存量报告: 审核发生在量化公式上线前, 这笔敞口没进过总额 —— 页面要讲清楚。
      recordedCents: a.impactCents,
      // ⚠ 存量旧口径(修复前第9章一律按 2N 算): 认出它就在这一项后面挂说明。
      recordedNarrative: a.impactNarrative,
    });
    quantBasisByAnswerId.set(a.id, resolved.basisText);
  }

  // ⚠ 2026-11-21: 明细缺失检测。
  //   历史上有 2 份报告的逐项作答被 seed 的级联删删光(schema 里
  //   AuditAnswer.itemId → ChecklistItem 是 onDelete: Cascade),
  //   但报告的汇总快照还活着 —— 于是页面显示「RED / 65 万」,
  //   「详细审核」表却只剩表头, 用户拿到的是一份看起来完整、其实缺了
  //   最关键内容的报告, 而且没有任何提示。
  //   这里统一判定 + 出文案(导出 PDF/DOCX 用的是同一份口径),
  //   并在服务端留一条告警日志, 免得再出现"用户看到了才发现"的情况。
  const detailStatus = detectReportDetailStatus({
    answerCount: report.run.answers.length,
    summaryJson: report.summaryJson,
    highRiskCount: report.highRiskCount,
    midRiskCount: report.midRiskCount,
    lowRiskCount: report.lowRiskCount,
    generatedAt: report.generatedAt,
  });
  const detailNotice = buildDetailNotice(detailStatus, 'page');
  // ⚠ 2026-11-21: 已经生成过的 AI 建议要留着(它是在明细还在的时候算出来的, 有依据),
  //   但**明细没了就不许再生成新的** —— 没有依据的 AI 建议只会编。
  const cachedAiAdvice = (() => {
    try {
      const s = report.summaryJson ? JSON.parse(report.summaryJson) : null;
      // ⚠ 2026-11-19 安全整改(中风险 #4): 带金额的 AI 建议
      //   (aiAdviceQuantified=true) 只对有量化权限的人展示。
      //   账号降档后不会继续展示旧的那份带金额的建议。
      if (!hasMethodology && s?.aiAdviceQuantified === true) return null;
      return s?.aiAdvice ?? null;
    } catch {
      return null;
    }
  })();
  const detailMissing = detailStatus.missing;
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

  // ⚠ 2026-11-29: 存量旧口径金额的口径说明。
  //   兜底公式(净利 × 风险等级系数)凭空造钱的问题已修, 但**存量审核记录不改写** ——
  //   那是用户的历史数据。于是这里把「这笔钱是怎么来的」讲清楚:
  //   报告金额里有多少是修复前「按风险等级粗估」的粗略值, 现在用什么口径, 重新审核会怎样。
  //   页面与 PDF/DOCX 导出共用同一份口径(src/lib/report-estimate-basis.ts)。
  const estimateStatus = detectLegacyEstimate({
    answers: report.run.answers,
    summaryJson: report.summaryJson,
    totalImpactCents: report.totalImpactCents,
    generatedAt: report.generatedAt,
  });
  const estimateBasisNotice = buildEstimateBasisNotice(estimateStatus, 'page', hasMethodology);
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

  return (
    <div className="p-6 md:p-8 space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <Link
            href={`/dashboard/modules/${report.module.slug}`}
            className="text-sm text-slate-500 hover:text-slate-700"
          >
            ← 返回模块
          </Link>
          <h1 className="mt-2 text-2xl font-semibold">
            {report.module.name} · 高管摘要
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            报告日期: {report.generatedAt.toISOString().slice(0, 10)} · 委托方:{' '}
            {report.user.companyName ?? report.user.name}
          </p>
        </div>
        <div className="flex flex-col gap-2 items-end">
          {/* ⚠ 2026-11-21: 明细没了就别再让 AI 谈这份报告了 ——
              它手里只有几个数字, 说出来的一定是编的。 */}
          {!detailMissing && (
            <AskAiAboutReport
              reportSummary={{
                moduleName: report.module.name,
                // ⚠ 2026-11-19 安全整改(中风险 #4): 量化数字只对有权限的人下发。
                //   以前这里无条件把 totalImpactCents / 占比塞进客户端组件 props,
                //   页面源码里就能看到 —— 付费墙在展示层, 但数字已经发到浏览器了。
                totalImpactCents: hasMethodology ? report.totalImpactCents : undefined,
                highRiskCount: report.highRiskCount,
                midRiskCount: report.midRiskCount,
                lowRiskCount: report.lowRiskCount,
                rating: report.rating,
                revenueImpactPct: hasMethodology ? (report.revenueImpactPct ?? 0) : undefined,
                profitImpactPct: hasMethodology ? (report.profitImpactPct ?? 0) : undefined,
                quantified: hasMethodology,
              }}
              topItems={topImpacts.map((a) => ({
                title: a.item.title,
                riskLevel: a.item.riskLevel,
                impactCents: hasMethodology ? (a.impactCents ?? 0) : undefined,
              }))}
            />
          )}
          <DownloadButton reportId={report.id} />
        </div>
      </div>

      {/* 总体评级 */}
      <div className="card p-6 text-center">
        <div
          className={
            report.rating === 'RED'
              ? 'inline-flex items-center gap-2 rounded-full bg-red-50 px-4 py-2 text-red-700'
              : report.rating === 'YELLOW'
                ? 'inline-flex items-center gap-2 rounded-full bg-amber-50 px-4 py-2 text-amber-700'
                : 'inline-flex items-center gap-2 rounded-full bg-emerald-50 px-4 py-2 text-emerald-700'
          }
        >
          <span className="text-2xl">
            {report.rating === 'RED' ? '🔴' : report.rating === 'YELLOW' ? '🟡' : '🟢'}
          </span>
          <span className="text-lg font-semibold">
            {report.rating === 'RED'
              ? '高风险 · 建议立即整改'
              : report.rating === 'YELLOW'
                ? '中风险 · 修改后通过'
                : '低风险 · 可通过'}
          </span>
        </div>
      </div>

      {/* ⚠ 2026-11-21: 明细缺失提示(页面与导出同一个口径, 见 lib/report-detail-status.ts) */}
      {detailNotice && (
        <div
          className={
            detailNotice.kind === 'missing'
              ? 'card p-5 border border-red-200 bg-red-50'
              : 'card p-5 border border-slate-200 bg-slate-50'
          }
        >
          <div className="flex items-start gap-3">
            <div className="flex-1">
              <div
                className={
                  detailNotice.kind === 'missing'
                    ? 'font-semibold text-risk-high'
                    : 'font-semibold text-slate-700'
                }
              >
                {detailNotice.title}
              </div>
              <p className="mt-1 text-sm text-slate-700">{detailNotice.body}</p>
              {detailStatus.summaryDate && (
                <p className="mt-1 text-xs text-slate-500">
                  汇总数字生成时间: {detailStatus.summaryDate}
                </p>
              )}
              {detailNotice.kind === 'missing' && (
                <Link
                  href={`/dashboard/modules/${report.module.slug}`}
                  className="btn-secondary mt-3 inline-block text-sm"
                >
                  重新发起一次审核
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 量化结论 (仅专业年包 ANNUAL_5000 可见 — 行业方法论量化服务) */}
      {hasMethodology ? (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Metric label="年化现金流损失" value={formatCents(report.totalImpactCents)} tone="high" />
            <Metric label="占营收比" value={pct(report.revenueImpactPct ?? 0)} />
            <Metric label="占净利比" value={pct(report.profitImpactPct ?? 0)} tone="high" />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Metric label="高风险项" value={String(report.highRiskCount)} tone="high" />
            <Metric label="中风险项" value={String(report.midRiskCount)} tone="mid" />
            <Metric label="低风险项" value={String(report.lowRiskCount)} tone="low" />
          </div>

          {/* ⚠ 2026-11-29: 量化金额口径说明(存量旧估算)。
              紧跟在金额卡片后面 —— 它解释的就是上面那几个数字的来历。 */}
          {estimateBasisNotice && (
            <div className="card p-5 border border-amber-200 bg-amber-50">
              <div className="flex items-start gap-3">
                <div className="flex-1">
                  <div className="font-semibold text-amber-900">{estimateBasisNotice.title}</div>
                  <p className="mt-1 text-sm text-slate-700">{estimateBasisNotice.body}</p>
                  <Link
                    href={`/dashboard/modules/${report.module.slug}`}
                    className="btn-secondary mt-3 inline-block text-sm"
                  >
                    重新发起一次审核
                  </Link>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        /* 无量化权限: 只给风险项数量, 折叠金额与占比 */
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Metric label="高风险项" value={String(report.highRiskCount)} tone="high" />
            <Metric label="中风险项" value={String(report.midRiskCount)} tone="mid" />
            <Metric label="低风险项" value={String(report.lowRiskCount)} tone="low" />
          </div>
          <div className="card p-6 border-dashed bg-slate-50">
            <div className="flex items-start gap-3">
              <Lock className="h-5 w-5 flex-shrink-0 text-slate-400" />
              <div className="flex-1">
                <div className="font-medium text-slate-700">
                  行业方法论量化服务 · 专业年包专属
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  升级专业年包后可查看: 年化现金流损失金额、风险占营收比、占净利比, 以及 Top 风险项的量化排序。
                </p>
                <Link
                  href="/dashboard/billing"
                  className="btn-primary mt-3 inline-block text-sm"
                >
                  升级专业年包
                </Link>
              </div>
            </div>
          </div>
        </>
      )}

      {hasMethodology && topImpacts.length > 0 && (
        <div className="card p-6">
          <h2 className="text-lg font-semibold">Top 5 量化影响</h2>
          <div className="mt-3 space-y-3">
            {topImpacts.map((a) => (
              <div
                key={a.id}
                className="flex items-start justify-between border-b border-slate-100 pb-2 last:border-0"
              >
                <div className="flex-1">
                  <div className="text-sm font-medium">{a.item.title}</div>
                  <div className="text-xs text-slate-500">{a.impactNarrative}</div>
                </div>
                <div className="ml-4 text-right">
                  <div className="font-semibold text-risk-high">
                    {formatCents(a.impactCents ?? 0)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AI 战略建议 —— 明细缺失时, 只有"当初就生成好的"那一份才留(它有依据);
          没有依据就不生成, 更不展示一个空卡片让用户以为点一下就能用。 */}
      {(!detailMissing || cachedAiAdvice) && (
        <AiReportAdvice reportId={report.id} initialAdvice={cachedAiAdvice} />
      )}

      {/* 详细审核 */}
      <div className="card p-6">
        <h2 className="text-lg font-semibold">详细审核</h2>
        {detailNotice ? (
          /* ⚠ 2026-11-21: 明细不可用时**不渲染空表**。
             只剩一张表头的表格比没有表格更糟 —— 用户会以为是自己没翻到内容。 */
          <p className="mt-3 text-sm text-slate-500">{detailNotice.body}</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-2 pr-3">章节</th>
                  <th className="py-2 pr-3">风险</th>
                  <th className="py-2 pr-3">事项</th>
                  <th className="py-2 pr-3">现场</th>
                  <th className="py-2 pr-3">计算依据</th>
                  <th className="py-2 pr-3 text-right">量化</th>
                </tr>
              </thead>
              <tbody>
                {/* ⚠ 2026-11-27: 两块之间用整行分隔线切开 ——
                    「本行业专属风险」在前,「通用合规清单」在后。 */}
                {reportGroups.map((g) => (
                  <Fragment key={`${g.section}::${g.chapter}`}>
                    {g.blockTitle ? (
                      <tr className="bg-brand-50">
                        <td colSpan={6} className="py-2 pl-1 text-xs font-semibold text-brand-800">
                          {g.blockTitle}
                          <span className="ml-2 font-normal text-slate-500">
                            {g.section === 'industry'
                              ? `${industryRowCount} 项, 已逐项配置计算依据(见「计算依据」栏)`
                              : `${generalRowCount} 项, 所有企业通用`}
                          </span>
                        </td>
                      </tr>
                    ) : null}
                    <tr className="bg-slate-50">
                      <td colSpan={6} className="py-1.5 pl-1 text-xs font-medium text-slate-600">
                        {g.chapterTitle}
                      </td>
                    </tr>
                    {g.rows.map((r) => {
                      const a = r.answer;
                      return (
                        <tr key={a.id} className="border-b border-slate-100">
                          <td className="py-2 pr-3 text-xs text-slate-500">第 {a.item.chapter} 章</td>
                          <td className="py-2 pr-3">
                            <span
                              className={
                                a.item.riskLevel === 'HIGH'
                                  ? 'badge-high'
                                  : a.item.riskLevel === 'MID'
                                    ? 'badge-mid'
                                    : 'badge-low'
                              }
                            >
                              {a.item.riskLevel === 'HIGH'
                                ? '高'
                                : a.item.riskLevel === 'MID'
                                  ? '中'
                                  : '低'}
                            </span>
                          </td>
                          <td className="py-2 pr-3">{a.item.title}</td>
                          <td className="py-2 pr-3 text-xs text-slate-600 max-w-xs truncate">
                            {(() => {
                              try {
                                const v = JSON.parse(a.answerJson) as Record<string, unknown>;
                                if (v.compliant === true) return '✅ 合规';
                                if (v.compliant === false) return `❌ ${v.note ?? '不合规'}`;
                                return '—';
                              } catch {
                                return '—';
                              }
                            })()}
                          </td>
                          {/* ⚠ 2026-12-03(第二十四版) 「计算依据」栏 ——
                              每一项都要有一条**具体**的量化公式, 不再出现
                              「未配置量化公式」这种看起来像漏配的措辞。
                              无量化权限时只给公式结构(不含代入值), 代入值里就是金额。 */}
                          <td className="py-2 pr-3 text-xs text-slate-600 max-w-[16rem] align-top">
                            <span title={quantBasisByAnswerId.get(a.id)}>
                              {quantBasisByAnswerId.get(a.id) ?? '—'}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-right font-medium">
                            {/* ⚠ 2026-11-19 安全整改(中风险 #4): 逐项金额同属量化产出,
                              无量化权限时同样不能显示 */}
                            {hasMethodology && a.impactCents ? (
                              <span className="text-risk-high">{formatCents(a.impactCents)}</span>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-slate-400 text-center">
        本摘要由 众泉咨询法商宝典 平台基于《行业分析方法论》自动生成 · 详细审核记录见《合规审核底稿》
      </p>
    </div>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'high' | 'mid' | 'low';
}) {
  const toneClass =
    tone === 'high' ? 'text-risk-high' : tone === 'mid' ? 'text-amber-600' : tone === 'low' ? 'text-emerald-600' : '';
  return (
    <div className="card p-5">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${toneClass}`}>{value}</div>
    </div>
  );
}
