import { prisma } from '@/lib/prisma';
import { TrendingUp, MessageSquare, FileText, Users, Activity } from 'lucide-react';
import { summarizeQuestionFeatures } from './question-features';

export const dynamic = 'force-dynamic';

export default async function AiStatsPage() {
  const days = 30;
  const since = new Date(Date.now() - days * 86400 * 1000);

  const [chatMessages, contractReviews, reports, users, activeUsers, userMessages, recentReviews] =
    await Promise.all([
      prisma.aiChatMessage.count({ where: { role: 'user', createdAt: { gte: since } } }),
      prisma.contractReview.count({ where: { createdAt: { gte: since } } }),
      prisma.report.count({ where: { generatedAt: { gte: since } } }),
      prisma.user.count(),
      prisma.user.count({
        where: { aiConversations: { some: { updatedAt: { gte: since } } } },
      }),
      // 提问原文只在内存里参与统计, 不会渲染到页面上
      prisma.aiChatMessage.findMany({
        where: { role: 'user', createdAt: { gte: since } },
        select: { content: true, createdAt: true },
      }),
      prisma.contractReview.findMany({
        where: { createdAt: { gte: since } },
        select: { createdAt: true },
      }),
    ]);

  // 每日统计
  const dailyMap = new Map<string, { chats: number; reviews: number }>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400 * 1000);
    dailyMap.set(d.toISOString().slice(0, 10), { chats: 0, reviews: 0 });
  }
  for (const c of userMessages) {
    const k = c.createdAt.toISOString().slice(0, 10);
    const e = dailyMap.get(k);
    if (e) e.chats++;
  }
  for (const r of recentReviews) {
    const k = r.createdAt.toISOString().slice(0, 10);
    const e = dailyMap.get(k);
    if (e) e.reviews++;
  }
  const daily = Array.from(dailyMap.entries()).map(([date, v]) => ({ date, ...v }));
  const maxDaily = Math.max(1, ...daily.map((d) => d.chats + d.reviews));

  // 提问特征(只含聚合统计, 不含原文)
  const features = summarizeQuestionFeatures(userMessages.map((m) => m.content));
  const maxBucket = Math.max(1, ...features.lengthBuckets.map((b) => b.count));

  return (
    <div className="p-6 md:p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">AI 用量统计</h1>
        <p className="mt-1 text-sm text-slate-500">最近 {days} 天的 AI 能力使用情况</p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
        <Stat icon={<MessageSquare className="h-5 w-5 text-violet-500" />} label="AI 问答次数" value={chatMessages} />
        <Stat icon={<FileText className="h-5 w-5 text-emerald-500" />} label="合同审阅次数" value={contractReviews} />
        <Stat icon={<TrendingUp className="h-5 w-5 text-brand-500" />} label="报告生成" value={reports} />
        <Stat icon={<Users className="h-5 w-5 text-amber-500" />} label="活跃用户" value={activeUsers} />
        <Stat icon={<Activity className="h-5 w-5 text-slate-500" />} label="总用户" value={users} />
      </div>

      <div className="card p-6">
        <h2 className="text-lg font-semibold">每日用量趋势</h2>
        <div className="mt-4">
          <div className="flex items-end gap-1 h-32">
            {daily.map((d) => {
              const total = d.chats + d.reviews;
              const heightPct = (total / maxDaily) * 100;
              return (
                <div
                  key={d.date}
                  className="flex-1 group relative"
                  title={`${d.date}: ${d.chats} 问答 / ${d.reviews} 审阅`}
                >
                  <div
                    className="bg-brand-400 rounded-t transition-all hover:bg-brand-500"
                    style={{ height: `${Math.max(2, heightPct)}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex justify-between text-xs text-slate-400">
            <span>{daily[0]?.date}</span>
            <span>{daily[daily.length - 1]?.date}</span>
          </div>
          <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-brand-400" />
              AI 调用总量(问答 + 审阅)
            </span>
          </div>
        </div>
      </div>

      <div className="card p-6">
        <h2 className="text-lg font-semibold">提问特征分布</h2>
        {/* 如实说明: 这里原来展示的是用户提问原文(截前 50 字), 现已不再展示 */}
        <p className="mt-1 text-xs text-slate-500">
          按数据安全要求, 本页不再展示任何用户提问原文, 只展示聚合统计特征(条数 / 长度分布 / 含数字占比)。
        </p>

        {features.sampleSize === 0 ? (
          <p className="mt-3 text-sm text-slate-500">暂无数据</p>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">
              <MiniStat label="提问条数" value={features.sampleSize} />
              <MiniStat label="去重条数" value={features.distinctCount} />
              <MiniStat label="平均字数" value={features.avgLength} />
              <MiniStat label="中位字数" value={features.medianLength} />
              <MiniStat label="最长字数" value={features.maxLength} />
            </div>

            <div className="mt-5">
              <h3 className="text-sm font-medium text-slate-700">提问长度分布</h3>
              <div className="mt-2 space-y-2">
                {features.lengthBuckets.map((b) => (
                  <div key={b.label} className="flex items-center gap-3">
                    <span className="w-24 shrink-0 text-xs text-slate-500">{b.label}</span>
                    <div className="h-3 flex-1 rounded-sm bg-slate-100">
                      <div
                        className="h-3 rounded-sm bg-brand-400"
                        style={{ width: `${Math.round((b.count / maxBucket) * 100)}%` }}
                      />
                    </div>
                    <span className="w-16 shrink-0 text-right text-xs text-slate-500">{b.count} 条</span>
                  </div>
                ))}
              </div>
            </div>

            <p className="mt-4 text-xs text-slate-500">
              含阿拉伯数字的提问 {features.withNumberCount} 条(占{' '}
              {Math.round(features.withNumberRatio * 100)}%)—— 这类提问通常在问金额 / 年限 / 日期。
            </p>
          </>
        )}
      </div>

      <p className="text-xs text-slate-400 text-center">
        数据每 60 秒刷新 · 基于 PostgreSQL/SQLite 真实数据
      </p>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="card p-5">
      <div className="flex items-center gap-2 text-slate-500 text-sm">
        {icon}
        {label}
      </div>
      <div className="mt-2 text-2xl font-bold">{value.toLocaleString()}</div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md bg-slate-50 px-3 py-2">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value.toLocaleString()}</div>
    </div>
  );
}
