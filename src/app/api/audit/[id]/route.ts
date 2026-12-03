import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { trackEvent } from '@/lib/track-server';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';
import {
  computeImpact,
  deriveAssumptions,
  getExposureGroup,
  reconcileExposureGroups,
  summarizeRun,
} from '@/lib/impact-engine';
import { resolveItemQuantBasis } from '@/lib/quant-basis-report';

const answerSchema = z.object({
  answers: z.array(
    z.object({
      itemId: z.string(),
      answer: z.record(z.string(), z.unknown()),
    }),
  ),
  complete: z.boolean().default(false),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'audit', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  const body = await req.json();
  const parsed = answerSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

  const run = await prisma.auditRun.findUnique({ where: { id } });
  if (!run || run.userId !== user.id)
    return NextResponse.json({ error: 'not_found' }, { status: 404 });

  // 1. 存每条回答 + 即时计算 impact
  const items = await prisma.checklistItem.findMany({
    where: { moduleId: run.moduleId },
  });
  const itemMap = new Map(items.map((i) => [i.id, i]));

  const assumption = deriveAssumptions({
    revenueCents: run.revenueCents ?? 0,
    grossMargin: run.grossMargin ?? 0.4,
    headcount: run.headcount ?? 0,
    avgSalaryCents: 0, // 后面从 assumption 表取
    industryCode: run.industryCode ?? 'general',
  });
  // 拿真实平均工资
  const stored = await prisma.industryAssumption.findFirst({ where: { userId: user.id } });
  if (stored) assumption.avgSalaryCents = stored.avgSalaryCents;

  // ⚠ 2026-12-03(第二十四版) 逐项「计算依据」的基数:
  //   用工总人数 + 人均月工资 —— 与报告页/导出同一份口径。
  const quantAssumption = {
    headcount: assumption.headcount,
    avgSalaryCents: assumption.avgSalaryCents,
  };

  for (const a of parsed.data.answers) {
    const item = itemMap.get(a.itemId);
    if (!item) continue;
    const result = computeImpact(
      item.impactKey,
      item.riskLevel as 'HIGH' | 'MID' | 'LOW',
      assumption,
      a.answer as Record<string, unknown>,
    );
    // ⚠ 2026-12-03(第二十四版): 登记项(定性项)按各自的具体公式算敞口。
    //   登记项挂的是定性规则(金额恒 0), 所以这里是**加上**。
    //   ⚠ 金额只在审核判定为「不合规」时产生(见 resolveItemQuantBasis)。
    const quant = resolveItemQuantBasis({
      module: run.moduleId,
      chapter: item.chapter,
      orderIndex: item.orderIndex,
      impactKey: item.impactKey,
      answer: a.answer as Record<string, unknown>,
      assumption: quantAssumption,
      quantified: true,
    });
    const impactCents = result.impactCents + quant.amountCents;
    // ⚠ narrative 只写**口径**, 不写公式全文 ——
    //   公式全文在报告的「计算依据」栏(docx/pdf 同源), 重复印两遍很难看。
    const impactNarrative =
      quant.amountCents > 0
        ? `本项敞口按「计算依据」栏登记的量化公式计算（${
            quant.kind === 'self-reported' ? '基数由企业填写' : '法定系数取自「法律依据」栏'
          }）`
        : result.narrative;
    await prisma.auditAnswer.upsert({
      where: { runId_itemId: { runId: run.id, itemId: item.id } },
      update: {
        answerJson: JSON.stringify(a.answer),
        impactCents,
        impactNarrative,
        computedAt: new Date(),
      },
      create: {
        runId: run.id,
        itemId: item.id,
        answerJson: JSON.stringify(a.answer),
        impactCents,
        impactNarrative,
        computedAt: new Date(),
      },
    });
  }

  // 2. 如果 complete=true, 汇总 + 生成 Report
  if (parsed.data.complete) {
    const allAnswers = await prisma.auditAnswer.findMany({ where: { runId: run.id } });
    // ⚠ 逐项作答按审核点顺序(chapter/orderIndex)排 —— 结算与写入必须看到**同一个顺序**:
    //   同额的两项(平局)如果两条路径看到的顺序不同, 就会被零掉不同的那一项,
    //   报告里就会出现「这一项 ¥0、那一项 ¥N」但两处口径不一致。
    allAnswers.sort((a, b) => {
      const ia = itemMap.get(a.itemId);
      const ib = itemMap.get(b.itemId);
      const ka = ia ? `${ia.chapter}::${String(ia.orderIndex).padStart(4, '0')}` : '';
      const kb = ib ? `${ib.chapter}::${String(ib.orderIndex).padStart(4, '0')}` : '';
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });

    // ⚠⚠ 2026-12-04(第二十五版) 敞口分组**同组取最高档**, 不累加。
    //   劳动第9章的「经济补偿 N」(9/2、9/4、9/5、9/8)与「违法解除赔偿 2N」(9/9)
    //   指向**同一笔**解除/终止补偿敞口: 依《劳动合同法》第87条, 违法解除的赔偿金
    //   是经济补偿标准的二倍, **取代** N —— 不是 N + 2N。
    //   客户按审核点逐项作答, 同一批人在两项里都填人数是很正常的事;
    //   直接相加等于把同一批人算成 3N, 敞口虚高 50%。
    //   → 这里把被同组更高一笔取代的那几项金额归零并注明,
    //     否则报告里「这一项 ¥X」与「合计 ¥Y」对不上(逐项之和比合计多一笔)。
    {
      const groupRows = allAnswers
        .map((a) => {
          const item = itemMap.get(a.itemId);
          if (!item) return null;
          const group = getExposureGroup(item.impactKey);
          if (!group) return null;
          const answer = safeJson<Record<string, unknown>>(a.answerJson, {});
          const result = computeImpact(
            item.impactKey,
            item.riskLevel as 'HIGH' | 'MID' | 'LOW',
            assumption,
            answer,
          );
          const quant = resolveItemQuantBasis({
            module: run.moduleId,
            chapter: item.chapter,
            orderIndex: item.orderIndex,
            impactKey: item.impactKey,
            answer,
            assumption: quantAssumption,
            quantified: true,
          });
          return {
            id: a.id,
            impactCents: result.impactCents + quant.amountCents,
            exposureGroup: group,
            narrative: a.impactNarrative ?? '',
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      const resolved = reconcileExposureGroups(groupRows);
      for (const r of resolved) {
        if (!r.superseded || !r.note) continue;
        // ⚠ 幂等: 说明只追加一次 —— 同一份审核反复提交时不能把同一句话叠两遍。
        const prev = r.row.narrative;
        const next = prev.includes(r.note) ? prev : `${prev}${r.note}`;
        await prisma.auditAnswer.update({
          where: { id: r.row.id },
          data: {
            impactCents: 0,
            impactNarrative: next,
          },
        });
      }
    }

    const summary = summarizeRun({
      assumption,
      items: allAnswers
        .map((a) => {
          const item = itemMap.get(a.itemId);
          if (!item) return null;
          const answer = safeJson(a.answerJson, {});
          // ⚠ 2026-12-03(第二十四版): 登记项算出的敞口并进总额 ——
          //   否则报告里「这一项 ¥X」和「合计 ¥Y」对不上。
          const quant = resolveItemQuantBasis({
            module: run.moduleId,
            chapter: item.chapter,
            orderIndex: item.orderIndex,
            impactKey: item.impactKey,
            answer,
            assumption: quantAssumption,
            quantified: true,
          });
          return {
            impactKey: item.impactKey,
            riskLevel: item.riskLevel as 'HIGH' | 'MID' | 'LOW',
            answer,
            quantAmountCents: quant.amountCents,
            quantNarrative:
              quant.amountCents > 0
                ? `本项敞口按「计算依据」栏登记的量化公式计算（${
                    quant.kind === 'self-reported' ? '基数由企业填写' : '法定系数取自「法律依据」栏'
                  }）`
                : undefined,
          };
        })
        .filter(Boolean) as never,
    });
    const rating: 'RED' | 'YELLOW' | 'GREEN' =
      summary.totalImpactCents > assumption.estimatedNetProfitCents * 0.05
        ? 'RED'
        : summary.totalImpactCents > assumption.estimatedNetProfitCents * 0.01
          ? 'YELLOW'
          : 'GREEN';
    const report = await prisma.report.upsert({
      where: { runId: run.id },
      update: {
        summaryJson: JSON.stringify({ summary }),
        totalImpactCents: summary.totalImpactCents,
        highRiskCount: summary.highRiskCount,
        midRiskCount: summary.midRiskCount,
        lowRiskCount: summary.lowRiskCount,
        revenueImpactPct: summary.revenueImpactPct,
        profitImpactPct: summary.profitImpactPct,
        rating,
        generatedAt: new Date(),
      },
      create: {
        userId: user.id,
        runId: run.id,
        moduleId: run.moduleId,
        summaryJson: JSON.stringify({ summary }),
        totalImpactCents: summary.totalImpactCents,
        highRiskCount: summary.highRiskCount,
        midRiskCount: summary.midRiskCount,
        lowRiskCount: summary.lowRiskCount,
        revenueImpactPct: summary.revenueImpactPct,
        profitImpactPct: summary.profitImpactPct,
        rating,
      },
    });
    await prisma.auditRun.update({
      where: { id: run.id },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    // 转化漏斗: 完成一次审核(最硬的"用起来"信号)
    await trackEvent({
      event: 'audit_completed',
      userId: user.id,
      slug: run.moduleId,
      props: { rating },
    });
    return NextResponse.json({ ok: true, reportId: report.id, rating, summary });
  }

  return NextResponse.json({ ok: true, savedCount: parsed.data.answers.length });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const run = await prisma.auditRun.findUnique({
    where: { id },
    include: { answers: true, report: true, module: true },
  });
  if (!run || run.userId !== user.id)
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json({ run });
}

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
