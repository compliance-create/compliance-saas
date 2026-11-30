// JSAPI 下单(用于公众号 / 小程序内支付)
// 客户端调 wx.chooseWXPay({...payParams}) 直接唤起微信
import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { createJsapiOrder, assertPaymentReady } from '@/lib/wechat-pay';
import { ALL_PLAN_CODES, calcExpiresAt, getPlan } from '@/lib/plans';
import { quoteUpgradeCredit } from '@/lib/credit';
import { activateSubscriptionRecord } from '@/lib/subscription-activate';
import { guardWrite } from '@/lib/api-guard';

const bodySchema = z.object({
  openid: z.string().min(1, 'openid_required'),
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
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { openid, planCode } = parsed.data;

  const plan = getPlan(planCode as never);
  if (!plan.enabled) {
    return NextResponse.json({ error: '该套餐暂未上线' }, { status: 400 });
  }

  const credit = await quoteUpgradeCredit(user.id, plan.amountCents);
  const amount = Math.max(0, plan.amountCents - credit.creditCents);

  const orderNo = `JSAPI_${planCode}_${user.id.slice(-6)}_${Date.now()}_${crypto
    .randomBytes(3)
    .toString('hex')}`;

  const expiresAt = calcExpiresAt(planCode as never);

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

  // 全额抵扣 / 免费套餐: 微信支付不接受 0 元订单, 直接激活
  if (amount === 0) {
    await activateSubscriptionRecord({ subId: sub.id, paidCents: 0 });
    return NextResponse.json({
      ok: true,
      free: true,
      orderNo,
      subId: sub.id,
      planCode,
      amountCents: 0,
      creditCents: credit.creditCents,
      durationDays: plan.durationDays,
    });
  }

  // 支付通道未开通时明确报错(2026-10-25), 别把栈trace 甩给前端
  try {
    assertPaymentReady();
  } catch {
    await prisma.subscription.delete({ where: { id: sub.id } }).catch(() => undefined);
    return NextResponse.json(
      {
        error: 'payment_not_configured',
        message: '微信支付通道尚未开通, 暂时无法在线付款。请联系客服微信 zqzxfsbd 开通后购买。',
      },
      { status: 503 },
    );
  }

  const order = await createJsapiOrder({
    orderNo,
    description: plan.description,
    amountCents: amount,
    openid,
    attach: user.id,
  });

  return NextResponse.json({
    orderNo,
    subId: sub.id,
    planCode,
    amountCents: amount,
    fullAmountCents: plan.amountCents,
    creditCents: credit.creditCents,
    durationDays: plan.durationDays,
    ...order,
  });
}