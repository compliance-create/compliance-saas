import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser, getActiveSubscription } from '@/lib/auth-helpers';

export async function GET() {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const list = await prisma.module.findMany({
    where: {
      enabled: true,
      // 财务模型是独立工具(工作台形态), 不是审核清单形态的合规模块 —— 不进这个列表。
      // 它有自己的 /api/finance/* 一套接口。
      slug: { notIn: ['finance'] },
    },
    orderBy: { orderIndex: 'asc' },
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      category: true,
      iconName: true,
      orderIndex: true,
    },
  });
  return NextResponse.json({ modules: list });
}
