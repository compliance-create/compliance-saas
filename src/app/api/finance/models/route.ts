// =====================================================
// GET  /api/finance/models     列出我的财务模型
// POST /api/finance/models     新建
// =====================================================
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { checkPaidAccess, requireUser } from '@/lib/auth-helpers';
import { guardWrite } from '@/lib/api-guard';
import {
  sanitizeAssumptions,
  sanitizeValues,
  sanitizeYears,
  toRecord,
} from '@/lib/finance/store';

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const rows = await prisma.financeModel.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: 'desc' },
    take: 100,
  });

  return NextResponse.json({
    models: rows.map((r) => {
      const rec = toRecord(r);
      return {
        id: rec.id,
        name: rec.name,
        unit: rec.unit,
        years: rec.years,
        updatedAt: rec.updatedAt,
        createdAt: rec.createdAt,
      };
    }),
  });
}

export async function POST(req: Request) {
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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json', message: '请求格式错误' }, { status: 400 });
  }

  const name = String(body.name ?? '').trim().slice(0, 60) || '我的财务模型';
  const unit = ['元', '万元', '亿元'].includes(String(body.unit)) ? String(body.unit) : '元';
  const values = sanitizeValues(body.values);
  const years = sanitizeYears(body.years);
  const assumptions = sanitizeAssumptions(body.assumptions);

  // 允许建空模型: 用户可能先建好壳子再慢慢录, 或者先导入再录。
  // 空模型跑引擎会得到「还没有录入任何数据」的诊断, 比直接拒绝更友好。
  // (不强制要求有数据, 也就不需要前端塞「营业收入=0」这种占位值 —— 那会变成脏数据)

  const row = await prisma.financeModel.create({
    data: {
      userId: user.id,
      name,
      unit,
      yearsJson: JSON.stringify(years),
      valuesJson: JSON.stringify(values),
      assumptionsJson: JSON.stringify(assumptions),
    },
  });

  return NextResponse.json({ model: toRecord(row) }, { status: 201 });
}
