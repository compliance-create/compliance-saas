// =====================================================
// GET    /api/finance/models/[id]   取单个模型(含最近一次计算结果)
// PATCH  /api/finance/models/[id]   保存
// DELETE /api/finance/models/[id]   删除
// =====================================================
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { checkPaidAccess, requireUser } from '@/lib/auth-helpers';
import { guardWrite } from '@/lib/api-guard';
import {
  getOwnedModel,
  sanitizeAssumptions,
  sanitizeValues,
  sanitizeYears,
  toRecord,
} from '@/lib/finance/store';

type Ctx = { params: { id: string } };

export async function GET(_req: Request, { params }: Ctx) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const model = await getOwnedModel(user.id, params.id);
  if (!model) {
    return NextResponse.json({ error: 'not_found', message: '模型不存在' }, { status: 404 });
  }

  const lastRun = await prisma.financeModelRun.findFirst({
    where: { modelId: model.id },
    orderBy: { createdAt: 'desc' },
  });

  return NextResponse.json({
    model,
    lastRun: lastRun
      ? {
          id: lastRun.id,
          mode: lastRun.mode,
          summary: JSON.parse(lastRun.summaryJson || '{}'),
          result: JSON.parse(lastRun.resultJson),
          diagnostics: JSON.parse(lastRun.diagnosticsJson || '[]'),
          balanceOk: lastRun.balanceOk,
          createdAt: lastRun.createdAt.toISOString(),
        }
      : null,
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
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

  const existing = await getOwnedModel(user.id, params.id);
  if (!existing) {
    return NextResponse.json({ error: 'not_found', message: '模型不存在' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json', message: '请求格式错误' }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (body.name !== undefined) {
    data.name = String(body.name).trim().slice(0, 60) || existing.name;
  }
  if (body.unit !== undefined) {
    const u = String(body.unit);
    data.unit = ['元', '万元', '亿元'].includes(u) ? u : existing.unit;
  }
  if (body.values !== undefined) {
    data.valuesJson = JSON.stringify(sanitizeValues(body.values));
  }
  if (body.years !== undefined) {
    data.yearsJson = JSON.stringify(sanitizeYears(body.years));
  }
  if (body.assumptions !== undefined) {
    data.assumptionsJson = JSON.stringify(sanitizeAssumptions(body.assumptions));
  }

  // ⚠ 2026-11-19 低风险 #17 (TOCTOU):
  //   原来这里是 `prisma.financeModel.update({ where: { id } })` ——
  //   归属判断在**上一步**的 getOwnedModel 里, 真正的写入语句里只有 id。
  //   「检查归属」和「使用」分成了两条语句, 中间存在窗口:
  //   模型若在两步之间被删除或改主, 写入就不再受归属约束(纵深防御不足)。
  //
  //   现在改成 updateMany + where:{ id, userId }:
  //   归属条件与写入在**同一条 SQL** 里, 不存在检查与使用分离的窗口。
  //   为什么用 updateMany 而不是 update + 复合 where:
  //   Prisma 的复合唯一 where 依赖 userId 上有唯一索引, 改 schema 就得走 db push,
  //   部署流程要多一道风险; updateMany 不需要任何索引, 语义完全等价。
  //   count === 0 表示「不存在或不属于你」→ 一律 404, 不泄露存在性。
  const res = await prisma.financeModel.updateMany({
    where: { id: params.id, userId: user.id },
    data,
  });
  if (res.count === 0) {
    return NextResponse.json({ error: 'not_found', message: '模型不存在' }, { status: 404 });
  }

  const row = await prisma.financeModel.findUnique({ where: { id: params.id } });
  if (!row) {
    return NextResponse.json({ error: 'not_found', message: '模型不存在' }, { status: 404 });
  }

  return NextResponse.json({ model: toRecord(row) });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(_req, 'finance', user.id);
  if (limited) return limited;
  const denied = await checkPaidAccess(user.id, 'finance');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // ⚠ 2026-11-19 低风险 #17 (TOCTOU): 同 PATCH ——
  //   归属条件与删除在同一条语句里, 不做「先查后删」。
  const res = await prisma.financeModel.deleteMany({
    where: { id: params.id, userId: user.id },
  });
  if (res.count === 0) {
    return NextResponse.json({ error: 'not_found', message: '模型不存在' }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
