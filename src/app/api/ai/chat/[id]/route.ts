// GET /api/ai/chat/[id] - 拿某个对话的全部消息
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 安全整改(中风险 #9): 数据库异常里带连接串/表名/字段名,
  //   详情只进服务端日志, 对外只给固定文案。
  try {
    const conv = await prisma.aiConversation.findUnique({
      where: { id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, role: true, content: true, createdAt: true },
        },
      },
    });
    if (!conv || conv.userId !== user.id) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    return NextResponse.json({ conversation: conv });
  } catch (e) {
    console.error('ai chat get conversation failed', e);
    return NextResponse.json({ error: '加载对话失败, 请稍后重试' }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(_req, 'ai', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  try {
    const conv = await prisma.aiConversation.findUnique({ where: { id } });
    if (!conv || conv.userId !== user.id) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    await prisma.aiConversation.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('ai chat delete conversation failed', e);
    return NextResponse.json({ error: '删除对话失败, 请稍后重试' }, { status: 500 });
  }
}
