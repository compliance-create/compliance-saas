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
import { paymentNotReadyNotice } from '@/lib/payment-notice';

const bodySchema = z.object({
  // ⚠ 2026-12-08 第三十七版: 只写 .min(1, …) 不够 ——
  //   字段**缺失**(undefined)时 zod 报的是 required_error, 用的是默认英文
  //   "Required"(2026-12-08 线上实测: {"fieldErrors":{"openid":["Required"]}})。
  //   中文站点出现英文报错, 必须把 required/invalid_type 也覆盖掉。
  //   (第三十六版注册接口已经踩过同一个坑, 这里补齐)
  openid: z
    .string({ required_error: '缺少 openid', invalid_type_error: 'openid 格式不正确' })
    .min(1, '缺少 openid'),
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
      includedModulesJson: JSON.stringify(plan.access),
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
  // ⚠ 2026-12-12 第四十五版: 文案改走 payment-notice.ts(单一事实源) ——
  //   与定价页/账单页/订阅接口同一句, 不再各写各的。
  try {
    assertPaymentReady();
  } catch {
    await prisma.subscription.delete({ where: { id: sub.id } }).catch(() => undefined);
    return NextResponse.json(
      {
        error: 'payment_not_configured',
        message: paymentNotReadyNotice(),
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