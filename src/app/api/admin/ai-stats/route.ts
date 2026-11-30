// GET /api/admin/ai-stats
// AI 用量统计: 聊天次数 / 合同审阅次数 / 报告增强次数 / 法条 RAG 触发次数
//
// 数据安全(#11): 管理员后台只看「量」, 不看「内容」。
//   原来这里会 groupBy(content) 把用户提问原文截前 50 字返回给管理员 ——
//   提问里经常含商业秘密 / 个人信息, 管理员账号一失守就等于直接外泄。
//   现在只返回**聚合统计特征**(条数 / 去重数 / 长度分桶 / 含数字占比), 不含任何原文。
//   口径见 @/app/(admin)/admin/ai-stats/question-features.ts。
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { summarizeQuestionFeatures } from '@/app/(admin)/admin/ai-stats/question-features';

export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const url = new URL(req.url);
  const days = Number(url.searchParams.get('days') ?? 30);
  const since = new Date(Date.now() - days * 86400 * 1000);

  const [chatMessages, contractReviews, reports, users, activeUsers] = await Promise.all([
    prisma.aiChatMessage.count({ where: { role: 'user', createdAt: { gte: since } } }),
    prisma.contractReview.count({ where: { createdAt: { gte: since } } }),
    prisma.report.count({ where: { generatedAt: { gte: since } } }),
    prisma.user.count(),
    prisma.user.count({
      where: { aiConversations: { some: { updatedAt: { gte: since } } } },
    }),
  ]);

  // 用户提问: 原文只在内存里参与统计计算, **不会**进入返回值
  // (顺带把 createdAt 一起取出来, 下面的每日用量不再需要单独查一次)
  const userMessages = await prisma.aiChatMessage.findMany({
    where: { role: 'user', createdAt: { gte: since } },
    select: { content: true, createdAt: true },
  });

  // 每日用量
  const dailyMap = new Map<string, { chats: number; reviews: number }>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400 * 1000);
    dailyMap.set(d.toISOString().slice(0, 10), { chats: 0, reviews: 0 });
  }
  // chats
  for (const c of userMessages) {
    const k = c.createdAt.toISOString().slice(0, 10);
    const e = dailyMap.get(k);
    if (e) e.chats++;
  }
  // reviews
  const recentReviews = await prisma.contractReview.findMany({
    where: { createdAt: { gte: since } },
    select: { createdAt: true },
  });
  for (const r of recentReviews) {
    const k = r.createdAt.toISOString().slice(0, 10);
    const e = dailyMap.get(k);
    if (e) e.reviews++;
  }
  const daily = Array.from(dailyMap.entries()).map(([date, v]) => ({ date, ...v }));

  return NextResponse.json({
    period: { days, since: since.toISOString() },
    totals: {
      chatMessages,
      contractReviews,
      reports,
      totalUsers: users,
      activeUsers,
    },
    // 提问特征(聚合统计, 无原文)
    questionFeatures: summarizeQuestionFeatures(userMessages.map((m) => m.content)),
    daily,
  });
}
