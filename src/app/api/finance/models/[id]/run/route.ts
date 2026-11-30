// =====================================================
// POST /api/finance/models/[id]/run   跑一次计算并留痕
// =====================================================
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { checkPaidAccess, requireUser } from '@/lib/auth-helpers';
import { compute, getOwnedModel, sanitizeAssumptions, summarize } from '@/lib/finance/store';
import { trackEvent } from '@/lib/track-server';
import { guardWrite } from '@/lib/api-guard';

type Ctx = { params: { id: string } };

export async function POST(req: Request, { params }: Ctx) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'finance', user.id);
  if (limited) return limited;
  const denied = await checkPaidAccess(user.id, 'finance');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  const model = await getOwnedModel(user.id, params.id);
  if (!model) {
    return NextResponse.json({ error: 'not_found', message: '模型不存在' }, { status: 404 });
  }

  // 允许这次请求覆盖假设(不保存, 只用于这次计算)
  // 覆盖值也要走清洗: 否则可以往引擎里塞任意键, 也可能塞进 NaN
  let overrideAssumptions: Record<string, unknown> = {};
  try {
    const ct = req.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) {
      const b = await req.json();
      if (b && typeof b === 'object' && b.assumptions && typeof b.assumptions === 'object') {
        overrideAssumptions = b.assumptions as Record<string, unknown>;
      }
    }
  } catch {
    // 没有 body 也无所谓
  }

  const cleanOverride = sanitizeAssumptions(overrideAssumptions);
  const assumptions = { ...model.assumptions, ...cleanOverride };

  const result = compute(model.values, assumptions);
  const summary = summarize(result);

  const run = await prisma.financeModelRun.create({
    data: {
      modelId: model.id,
      userId: user.id,
      mode: result.mode,
      summaryJson: JSON.stringify(summary),
      resultJson: JSON.stringify(result),
      diagnosticsJson: JSON.stringify(result.diagnostics),
      balanceOk: summary.balanceOk,
    },
  });

  // 转化漏斗: 跑了引擎(财务模型的"用起来"信号)
  await trackEvent({
    event: 'finance_run',
    userId: user.id,
    slug: 'finance',
    props: { mode: result.mode },
  });

  return NextResponse.json({
    runId: run.id,
    mode: result.mode,
    summary,
    result,
    diagnostics: result.diagnostics,
    balanceOk: summary.balanceOk,
    createdAt: run.createdAt.toISOString(),
  });
}
