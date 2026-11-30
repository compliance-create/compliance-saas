// GET /api/ai/chat/list - 列历史对话
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 安全整改(中风险 #9): 数据库异常里带连接串/表名, 详情只进服务端日志
  try {
    const convs = await prisma.aiConversation.findMany({
      where: { userId: user.id },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: {
        id: true,
        title: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { messages: true } },
      },
    });
    return NextResponse.json({ conversations: convs });
  } catch (e) {
    console.error('ai chat list failed', e);
    return NextResponse.json({ error: '加载对话列表失败, 请稍后重试' }, { status: 500 });
  }
}
