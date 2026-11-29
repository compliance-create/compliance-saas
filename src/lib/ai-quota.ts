// =====================================================
// AI 日配额 (2026-11-08, 问题 #5)
// =====================================================
// 目的: 给「会烧 LLM 额度」的接口加一道账号级的每日次数上限。
//
// 为什么必须要有:
//   订阅门禁 (#1) 只解决「过期账号能不能用」, 解决不了「有效账号能不能无限刷」。
//   一个付费账号被脚本化调用, 一样能把 LLM 额度烧穿 —— 这就是烧钱的出口。
//
// 为什么写数据库而不是内存:
//   生产是 PM2 cluster (instances: 'max'), 每个 worker 各有一份内存。
//   内存计数会被放大 N 倍, 限流形同虚设。数据库才是跨进程一致的。
//
// 额度分档 (按套餐):
//   免费试用 TRIAL      → 20 次/天
//   体验包 TRIAL_99     → 60 次/天
//   标准年包 ANNUAL_3000 → 200 次/天
//   专业年包 ANNUAL_5000 → 500 次/天
//   管理员 / 超管        → 不限
//
// 权重: 合同审阅 / 案件分析这类长文分析比单次问答贵得多, 按权重扣减
//       (chat=1, contract-review=3, case-analysis=3)。
// =====================================================
import { prisma } from './prisma';
import { getPlan, type PlanCode } from './plans';

/** 各套餐的每日 LLM 调用配额 (权重单位) */
const QUOTA_BY_PLAN: Record<PlanCode, number> = {
  TRIAL: 20,
  TRIAL_99: 60,
  ANNUAL_3000: 200,
  ANNUAL_5000: 500,
};

/** 管理员不限量 */
const ADMIN_QUOTA = Number.POSITIVE_INFINITY;

export type QuotaResult =
  | { allowed: true; remaining: number; limit: number }
  | { allowed: false; remaining: 0; limit: number; message: string };

/** 本地日期 YYYY-MM-DD */
function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 消耗一次 LLM 配额
 * @param userId 用户 ID
 * @param weight 消耗权重 (默认 1)
 * @returns allowed=false 表示已超配额, 调用方应直接返回 429 且**不要**调 LLM
 */
export async function consumeAiQuota(
  userId: string,
  weight = 1,
): Promise<QuotaResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (!user) {
    return { allowed: false, remaining: 0, limit: 0, message: '用户不存在' };
  }

  // 管理员不限量, 也不落库
  if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') {
    return { allowed: true, remaining: ADMIN_QUOTA, limit: ADMIN_QUOTA };
  }

  const sub = await prisma.subscription.findFirst({
    where: { userId, status: 'ACTIVE', expiresAt: { gt: new Date() } },
    orderBy: { expiresAt: 'desc' },
    select: { planCode: true },
  });
  if (!sub) {
    return {
      allowed: false,
      remaining: 0,
      limit: 0,
      message: '没有有效订阅, 请先开通套餐后再使用 AI 功能。',
    };
  }

  const plan = getPlan(sub.planCode);
  const limit = QUOTA_BY_PLAN[plan.code] ?? QUOTA_BY_PLAN.TRIAL;

  const day = today();

  // 原子累加: 靠 @@unique([userId, day]) + upsert, 靠数据库保证并发安全
  const row = await prisma.aiUsageDaily.upsert({
    where: { userId_day: { userId, day } },
    create: { userId, day, calls: weight },
    update: { calls: { increment: weight } },
    select: { calls: true },
  });

  if (row.calls > limit) {
    // 超了就把本次扣掉的还回去, 避免一次超量把额度直接打穿
    await prisma.aiUsageDaily.update({
      where: { userId_day: { userId, day } },
      data: { calls: { decrement: weight } },
    });
    return {
      allowed: false,
      remaining: 0,
      limit,
      message: `今日 AI 调用次数已达上限 (${limit} 次/天)。明日 0 点自动重置, 或升级套餐提升额度。`,
    };
  }

  return { allowed: true, remaining: Math.max(0, limit - row.calls), limit };
}

/**
 * 查询当前配额使用情况 (不消耗)
 */
export async function getAiQuotaUsage(userId: string): Promise<{
  used: number;
  limit: number;
  remaining: number;
}> {
  const day = today();
  const row = await prisma.aiUsageDaily.findUnique({
    where: { userId_day: { userId, day } },
    select: { calls: true },
  });
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN') {
    return { used: 0, limit: ADMIN_QUOTA, remaining: ADMIN_QUOTA };
  }
  const sub = await prisma.subscription.findFirst({
    where: { userId, status: 'ACTIVE', expiresAt: { gt: new Date() } },
    orderBy: { expiresAt: 'desc' },
    select: { planCode: true },
  });
  const limit = sub ? (QUOTA_BY_PLAN[getPlan(sub.planCode).code] ?? QUOTA_BY_PLAN.TRIAL) : 0;
  const used = row?.calls ?? 0;
  return { used, limit, remaining: Math.max(0, limit - used) };
}

/**
 * 清理 7 天前的日配额记录 (避免表无限膨胀)
 * 由 instrumentation 的定时任务调用
 */
export async function pruneAiUsageDaily(): Promise<number> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 7);
  const cutoffDay = cutoff.toISOString().slice(0, 10);
  const res = await prisma.aiUsageDaily.deleteMany({ where: { day: { lt: cutoffDay } } });
  return res.count;
}
