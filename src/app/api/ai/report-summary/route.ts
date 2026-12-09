// POST /api/ai/report-summary
// 报告增强: 给一份已完成报告生成 AI 战略建议
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { chat, LLMUnavailableError } from '@/lib/llm';
import { reportEnhancePrompt } from '@/lib/prompts';
import { requireUser, checkPaidAccess, hasMethodologyAccess } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { consumeAiQuota } from '@/lib/ai-quota';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

const schema = z.object({
  reportId: z.string(),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'ai', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  // 权限门 (2026-11-08): 本接口会消耗 LLM 额度, 必须有有效订阅。
  // 缺这道校验时, 任何注册过的账号(含订阅早已过期的)都能无限白烧额度。
  const denied = await checkPaidAccess(user.id);
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // AI 日配额 (2026-11-08, 问题 #5): 有效订阅账号被脚本化调用同样会烧穿额度,
  // 所以除「有没有订阅」外, 还要按天限制调用次数。
  const quota = await consumeAiQuota(user.id, 1);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'quota_exceeded', message: quota.message, limit: quota.limit },
      { status: 429 },
    );
  }
  const body = await req.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid' }, { status: 400 });
  }

  const report = await prisma.report.findUnique({
    where: { id: parsed.data.reportId },
    include: {
      run: {
        include: {
          answers: {
            where: { impactCents: { gt: 0 } },
            include: { item: true },
            orderBy: { impactCents: 'desc' },
            take: 5,
          },
        },
      },
      module: true,
    },
  });
  if (!report || report.userId !== user.id) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  // ⚠ 2026-11-21: 明细缺失的报告**不许生成** AI 建议。
  //   AI 建议是拿「Top 风险项」喂出来的; 明细没了, 它手里只剩几个数字,
  //   让模型照着写 —— 写出来的一定是**编的**(虚构具体违规项、虚构金额出处)。
  //   与其给一段看着专业的假话, 不如明说「明细没了, 生成不了」。
  if (report.run.answers.length === 0) {
    return NextResponse.json(
      {
        error: '该报告的逐项审核明细已缺失, 无法据此生成 AI 建议。请重新发起一次审核。',
        code: 'detail_missing',
      },
      { status: 409 },
    );
  }

  // ⚠ 2026-11-19 安全整改(中风险 #4): 量化权限闸门下沉到接口层
  const quantified = await hasMethodologyAccess(user.id);

  const prompt = reportEnhancePrompt({
    moduleName: report.module.name,
    high: report.highRiskCount,
    mid: report.midRiskCount,
    low: report.lowRiskCount,
    totalImpactCents: report.totalImpactCents,
    revenueImpactPct: report.revenueImpactPct ?? 0,
    profitImpactPct: report.profitImpactPct ?? 0,
    topItems: report.run.answers
      .filter((a) => (a.impactCents ?? 0) > 0)
      .map((a) => ({
        title: a.item.title,
        impactCents: a.impactCents ?? 0,
        riskLevel: a.item.riskLevel,
      })),
    // ⚠ 2026-11-19 安全整改(中风险 #4): 量化是专业年包专属。
    //   没有量化权限时, 提示词里不带任何金额 —— 否则 AI 建议正文里会出现
    //   「年化现金流损失 ¥XXXXX」, 付费墙又从 AI 这条路漏一次。
    quantified,
  });

  try {
    const text = await chat(
      [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      { temperature: 0.6, maxTokens: 800, channel: 'ai-report-summary' },
    );
    // 缓存到 report.summaryJson 的 aiAdvice 字段
    let summary: Record<string, unknown> = {};
    try {
      summary = report.summaryJson ? JSON.parse(report.summaryJson) : {};
    } catch {
      // ignore
    }
    summary.aiAdvice = text;
    summary.aiAdviceAt = new Date().toISOString();
    // 标记这份建议里**含不含金额** —— 之后账号降档时据此决定能不能展示
    summary.aiAdviceQuantified = quantified;
    await prisma.report.update({
      where: { id: report.id },
      data: { summaryJson: JSON.stringify(summary) },
    });
    return NextResponse.json({ ok: true, text, cached: true });
  } catch (e) {
    if (e instanceof LLMUnavailableError) {
      return NextResponse.json({ error: e.message, code: 'llm_unavailable' }, { status: 503 });
    }
    // ⚠ 2026-11-19 安全整改(中风险 #9): 内部异常信息不外泄, 详情只进服务端日志
    console.error('ai report-summary error', e);
    return NextResponse.json(
      { error: 'AI 调用失败, 请稍后重试' },
      { status: 500 },
    );
  }
}
