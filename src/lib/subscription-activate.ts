// =====================================================
// 订阅激活 (支付成功 / 零元全额抵扣)
// =====================================================
import { prisma } from './prisma';
import { getPlan } from './plans';

const DAY_MS = 24 * 3600 * 1000;

interface ActivateOptions {
  subId: string;
  transactionId?: string | null;
  /** 实际支付金额(分); 零元抵扣传 0 */
  paidCents?: number;
  /** 付款时刻; 默认取当前时间 */
  paidAt?: Date;
}

/**
 * 激活一张订阅。
 *
 * 服务期从付款时刻起算, 时长取自套餐配置 durationDays。
 * (2026-10-15 修复: 此前这里写死 `setFullYear(+1)`,
 *  导致 30 天体验包支付后被激活成 365 天, 每卖一份体验包等于白送一年)
 */
export async function activateSubscriptionRecord(opts: ActivateOptions) {
  const { subId, transactionId, paidAt = new Date() } = opts;
  const sub = await prisma.subscription.findUnique({ where: { id: subId } });
  if (!sub) return null;
  // 幂等: 微信支付回调可能重复投递
  if (sub.status === 'ACTIVE') return sub;

  const plan = getPlan(sub.planCode);
  const expiresAt = new Date(paidAt.getTime() + plan.durationDays * DAY_MS);

  // 升级场景: 抵扣来源的体验包立即作废, 避免两档同时生效
  if (sub.fromSubId) {
    await prisma.subscription.updateMany({
      where: { id: sub.fromSubId, status: 'ACTIVE' },
      data: { status: 'EXPIRED' },
    });
  }

  return prisma.subscription.update({
    where: { id: sub.id },
    data: {
      status: 'ACTIVE',
      startedAt: paidAt,
      expiresAt,
      paidAt,
      ...(transactionId ? { wechatTransactionId: transactionId } : {}),
      ...(opts.paidCents != null ? { paidAmountCents: opts.paidCents } : {}),
    },
  });
}
