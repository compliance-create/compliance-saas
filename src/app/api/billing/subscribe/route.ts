import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { createWechatOrder, assertPaymentReady } from '@/lib/wechat-pay';
import { ALL_PLAN_CODES, calcExpiresAt, getPlan } from '@/lib/plans';
import { quoteUpgradeCredit } from '@/lib/credit';
import { activateSubscriptionRecord } from '@/lib/subscription-activate';
import { trackEvent } from '@/lib/track-server';
import { guardWrite } from '@/lib/api-guard';
import { paymentNotReadyNotice } from '@/lib/payment-notice';

const bodySchema = z.object({
  planCode: z.enum(ALL_PLAN_CODES as [string, ...string[]]).default('ANNUAL_3000'),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'billing', user.id);
  if (limited) return limited;
  // 1. 解析 planCode
  let planCode = 'ANNUAL_3000';
  try {
    const body = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(body);
    if (parsed.success && parsed.data.planCode) {
      planCode = parsed.data.planCode;
    }
  } catch {
    /* 空 body 默认 ANNUAL_3000 */
  }

  // 2. 查 plan 配置
  const plan = getPlan(planCode as never);
  if (!plan.enabled) {
    return NextResponse.json({ error: '该套餐暂未上线' }, { status: 400 });
  }

  // 抵扣: 体验包升级年包, 按剩余天数比例折算, 上限目标套餐价的 50%
  const credit = await quoteUpgradeCredit(user.id, plan.amountCents);
  const amount = Math.max(0, plan.amountCents - credit.creditCents);
  const fullAmount = plan.amountCents;

  const orderNo = `${planCode}_${user.id.slice(-6)}_${Date.now()}_${crypto
    .randomBytes(3)
    .toString('hex')}`;

  // 3. 计算到期时间 (激活时以付款时刻为准重新计算, 这里只是占位)
  const expiresAt = calcExpiresAt(planCode as never);

  // ⚠ 2026-12-12 第四十五版: 支付通道未就绪 → **先挡住, 再建行**。
  //   以前这里是「先建 PENDING 行 → 再 assertPaymentReady → 失败就把刚建的行删掉」:
  //     · 通道没开通时每次点击都白写一次库再删一次(纯浪费, 还可能删失败留脏行);
  //     · 更要命的是 trackEvent('checkout_started') 打在 assert **之前** ——
  //       通道没开通时每次点击都记一条「发起支付」, 转化漏斗虚高,
  //       看起来像「很多人在下单但都没付成」, 实际一条真订单都没有。
  //   现在: 通道没通就直接 503, **一行不建、一条不记**。
  //   ⚠ 只在 amount > 0 时检查: 免费/全额抵扣路径不依赖支付通道,
  //     不能因为通道没开通就把「免费激活」也一起挡住。
  if (amount > 0) {
    try {
      assertPaymentReady();
    } catch {
      return NextResponse.json(
        {
          error: 'payment_not_configured',
          // ⚠ 2026-12-12 第四十五版: 对外文案改走 payment-notice.ts(单一事实源),
          //   与定价页/账单页同一句。2026-12-08 第三十七版时联系方式已改走 site-config,
          //   这里保留同一原则(不再写死字面量)。
          message: paymentNotReadyNotice(),
        },
        { status: 503 },
      );
    }
  }

  // 4. 创建 PENDING 订阅
  const sub = await prisma.subscription.create({
    data: {
      userId: user.id,
      planCode,
      status: 'PENDING',
      startedAt: new Date(),
      expiresAt,
      wechatOrderNo: orderNo,
      paidAmountCents: amount,
      creditCents: credit.creditCents,
      fromSubId: credit.fromSubId,
      includedModulesJson: JSON.stringify(plan.access),
    },
  });

  // 5. 应付为 0 (免费套餐 / 全额抵扣) → 微信支付不接受 0 元订单, 直接激活
  // ⚠ 这一条路径**不记** checkout_started —— 用户没发起任何支付,
  //   记进去就是把「免费激活」算成「发起支付」, 漏斗口径会失真。
  if (amount === 0) {
    await activateSubscriptionRecord({ subId: sub.id, paidCents: 0 });
    return NextResponse.json({
      ok: true,
      orderNo,
      subId: sub.id,
      planCode,
      free: true,
      amountCents: 0,
      creditCents: credit.creditCents,
      durationDays: plan.durationDays,
      message:
        credit.creditCents > 0
          ? `已抵扣 ¥${(credit.creditCents / 100).toLocaleString()}, ${plan.name}已激活`
          : '免费套餐已激活',
    });
  }

  // 6. 转化漏斗: 发起支付(最靠近成交的那个事件)
  // ⚠ 2026-12-12 第四十五版: 移到 assertPaymentReady **之后**、createWechatOrder **之前**。
  //   位置含义: 「确认通道可用、且真的要向微信下单了」这一刻才算发起支付。
  await trackEvent({
    event: 'checkout_started',
    userId: user.id,
    props: { plan: planCode, amountCents: amount },
  });

  const order = await createWechatOrder({
    orderNo,
    description: plan.description,
    amountCents: amount,
    attach: `${user.id}:${sub.id}`,
  });

  return NextResponse.json({
    orderNo,
    subId: sub.id,
    planCode,
    amountCents: amount,
    fullAmountCents: fullAmount,
    creditCents: credit.creditCents,
    creditRemainDays: credit.remainDays,
    durationDays: plan.durationDays,
    prepayId: order.prepayId,
    qrCode: order.qrCode,
    payParams: order.payParams,
  });
}