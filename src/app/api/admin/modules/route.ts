import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth-helpers';
import { guardWrite } from '@/lib/api-guard';

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const modules = await prisma.module.findMany({
    orderBy: { orderIndex: 'asc' },
    include: { _count: { select: { items: true, auditRuns: true, reports: true } } },
  });
  return NextResponse.json({ modules });
}

export async function PUT(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'admin', null);
  if (limited) return limited;
  const body = (await req.json()) as { id: string; enabled?: boolean; description?: string };
  const updated = await prisma.module.update({
    where: { id: body.id },
    data: {
      enabled: body.enabled,
      description: body.description,
    },
  });
  return NextResponse.json({ module: updated });
}
