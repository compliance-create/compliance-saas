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
import { getContactText } from '@/lib/site-config';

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

  // 转化漏斗: 发起支付(最靠近成交的那个事件)
  await trackEvent({
    event: 'checkout_started',
    userId: user.id,
    props: { plan: planCode, amountCents: amount },
  });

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
      includedModulesJson: JSON.stringify(plan.modules),
    },
  });

  // 5. 应付为 0 (免费套餐 / 全额抵扣) → 微信支付不接受 0 元订单, 直接激活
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

  // 6. 支付通道未开通时明确报错
  // (2026-10-25: 此前这里会返回假 prepay_id + 假二维码, 用户扫码永远付不了款,
  //  还以为是自己操作问题。现在直接告诉用户通道没开通。)
  try {
    assertPaymentReady();
  } catch (e) {
    await prisma.subscription.delete({ where: { id: sub.id } }).catch(() => undefined);
    return NextResponse.json(
      {
        error: 'payment_not_configured',
        // ⚠ 2026-12-08 第三十七版: 联系方式不再写死, 统一走 site-config
        //   (原来这里是硬编码字面量, 改客服号要改多个文件, 漏一处就对外留旧号)
        message: `微信支付通道尚未开通, 暂时无法在线付款。请${getContactText().bothLabel}了解开通进展。`,
      },
      { status: 503 },
    );
  }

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