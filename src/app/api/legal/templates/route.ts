import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';

// GET /api/legal/templates?category=civil
export async function GET(req: Request) {
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const category = url.searchParams.get('category') || undefined;

  // ⚠ 2026-11-19 安全整改(中风险 #9): 数据库异常里带连接串/表名, 详情只进服务端日志
  try {
    const templates = await prisma.legalTemplate.findMany({
      where: { enabled: true, ...(category ? { category } : {}) },
      orderBy: [{ category: 'asc' }, { orderIndex: 'asc' }],
      select: {
        id: true,
        category: true,
        subCategory: true,
        name: true,
        slug: true,
        description: true,
        iconName: true,
        orderIndex: true,
      },
    });
    return NextResponse.json({ templates });
  } catch (e) {
    console.error('legal templates list failed', e);
    return NextResponse.json({ error: '加载模板失败, 请稍后重试' }, { status: 500 });
  }
}
