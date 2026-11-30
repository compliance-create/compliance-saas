// =====================================================
// 体验包 → 年包 抵扣计算
// =====================================================
// 规则 (2026-10-15 定稿):
//   抵扣额 = 体验包实付 × (剩余天数 ÷ 总天数), 取整到分
//   上限   = 目标套餐金额 × 50%, 防止抵扣超过半价
//   生效   = 服务期从付款日起算完整 365 天 (抵扣已抵消天数, 不再叠加)
//   仅限   = status=ACTIVE 且未过期的付费体验包
//           免费 3 天试用不产生抵扣
// =====================================================
import { prisma } from './prisma';

/** 可抵扣的套餐: 仅付费体验包 */
const CREDITABLE_PLAN_CODES = ['TRIAL_99'];

/** 抵扣上限比例: 目标套餐价的 50% */
export const CREDIT_CAP_RATE = 0.5;

const DAY_MS = 24 * 3600 * 1000;

export interface CreditQuote {
  /** 抵扣金额(分) */
  creditCents: number;
  /** 抵扣来源订阅 ID */
  fromSubId: string | null;
  /** 来源套餐 code */
  fromPlanCode: string | null;
  /** 来源套餐剩余天数 */
  remainDays: number;
}

const EMPTY: CreditQuote = {
  creditCents: 0,
  fromSubId: null,
  fromPlanCode: null,
  remainDays: 0,
};

export interface CreditInput {
  /** 体验包实付金额(分); 未付或为 0 则不产生抵扣 */
  paidAmountCents: number;
  /** 体验包服务期起止 */
  startedAt: Date;
  expiresAt: Date;
  /** 目标套餐金额(分) */
  targetAmountCents: number;
  /** 计算基准时刻 */
  now: Date;
}

/**
 * 纯计算: 由体验包参数算出可抵扣金额(分)
 * 与数据库解耦, 便于单测与复用
 */
export function computeCreditCents(input: CreditInput): number {
  const { paidAmountCents: paid, targetAmountCents: target, now } = input;
  if (paid <= 0 || target <= 0) return 0;

  const totalMs = input.expiresAt.getTime() - input.startedAt.getTime();
  const remainMs = input.expiresAt.getTime() - now.getTime();
  // 已过期 / 时长非法 → 无抵扣
  if (totalMs <= 0 || remainMs <= 0) return 0;

  const byRatio = Math.round((paid * remainMs) / totalMs);
  const cap = Math.floor(target * CREDIT_CAP_RATE);
  return Math.max(0, Math.min(byRatio, cap));
}

/**
 * 查询用户当前可用的体验包抵扣额度
 * @param targetAmountCents 目标套餐金额(分), 用于算上限
 */
export async function quoteUpgradeCredit(
  userId: string,
  targetAmountCents: number,
  now: Date = new Date(),
): Promise<CreditQuote> {
  if (targetAmountCents <= 0) return EMPTY;

  const sub = await prisma.subscription.findFirst({
    where: {
      userId,
      status: 'ACTIVE',
      planCode: { in: CREDITABLE_PLAN_CODES },
      expiresAt: { gt: now },
    },
    orderBy: { expiresAt: 'desc' },
  });
  if (!sub) return EMPTY;

  const creditCents = computeCreditCents({
    paidAmountCents: sub.paidAmountCents ?? 0,
    startedAt: sub.startedAt,
    expiresAt: sub.expiresAt,
    targetAmountCents,
    now,
  });
  if (creditCents <= 0) return EMPTY;

  const remainMs = sub.expiresAt.getTime() - now.getTime();
  return {
    creditCents,
    fromSubId: sub.id,
    fromPlanCode: sub.planCode,
    remainDays: Math.max(0, Math.ceil(remainMs / DAY_MS)),
  };
}
