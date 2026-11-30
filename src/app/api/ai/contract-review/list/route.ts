// GET /api/ai/contract-review/list
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const url = new URL(req.url);
  const batchId = url.searchParams.get('batchId');
  // ⚠ 2026-11-19 安全整改(中风险 #9): 数据库异常里带连接串/表名, 详情只进服务端日志
  try {
    const reviews = await prisma.contractReview.findMany({
      where: { userId: user.id, ...(batchId ? { batchId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return NextResponse.json({ reviews });
  } catch (e) {
    console.error('ai contract-review list failed', e);
    return NextResponse.json({ error: '加载审阅记录失败, 请稍后重试' }, { status: 500 });
  }
}
