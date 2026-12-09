// =====================================================
// 管理员退款 (2026-12-08 第三十七版)
// =====================================================
// 为什么以前没有这个接口:
//   src/lib/wechat-pay.ts 里 refundWechatOrder() 一直有, 但**没有任何调用方** ——
//   退款只能人工去微信商户平台操作。用户要退款得先联系客服, 客服再去商户平台点。
//   后果: 退款全靠人, 慢、易漏、且**权益收回与否全凭人记得手动改库**。
//
// 这个接口做什么:
//   1. 管理员发起退款(带金额与原因)
//   2. 调微信退款接口(真退钱)
//   3. **立刻记账**到 Refund 表(outRefundNo 唯一 → 幂等)
//   4. 按退款金额占实付额的比例决定权益怎么处理
//
// ⚠ 为什么权益处理**不能**在这里拍脑袋:
//   「退了一部分钱该退到哪一档」是**商业决定**(¥399/¥2980/¥4980 三档开放的能力范围不同),
//   不能由代码猜。所以:
//     · 全额退完 → 收回权益(CANCELLED)
//     · 只退一部分 → **权益不动**, 但必须留痕等人处理
//   判定逻辑在 src/lib/subscription-refund.ts(纯函数, 有单测), 这里只负责落库。
//   与微信回调退款通知(/api/wechat/pay/notify)用的是**同一套** decideRefund,
//   所以「管理员主动退」和「微信退款通知到达」两条路径结论一致。
//
// ⚠ 幂等:
//   outRefundNo 唯一。微信会重复投递退款通知, 本接口也可能被重复调用。
//   所以: 同一 outRefundNo 第二次调用 → 直接返回第一次的结果, 不再退钱。
//   (真给用户退两次钱 = 直接的财务事故)
//
// ⚠ 鉴权:
//   只允许 ADMIN / SUPER_ADMIN。普通用户调 → 403。
// =====================================================
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth-helpers';
import { refundWechatOrder, assertPaymentReady } from '@/lib/wechat-pay';
import { decideRefund } from '@/lib/subscription-refund';
import { guardWrite } from '@/lib/api-guard';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  /** 要退的订单号(我们这边的 wechatOrderNo) */
  orderNo: z
    .string({ required_error: '请填写订单号', invalid_type_error: '订单号格式不正确' })
    .trim()
    .min(1, '请填写订单号'),
  /** 退款金额(分); 省略 = 全额退 */
  amountCents: z.number().int().positive().optional(),
  /** 退款原因(会传给微信, 也会留档) */
  reason: z
    .string({ required_error: '请填写退款原因', invalid_type_error: '退款原因格式不正确' })
    .trim()
    .min(1, '请填写退款原因')
    .max(200, '退款原因太长'),
});

export async function POST(req: Request) {
  // ---- 1. 鉴权: 只有管理员能退钱 ----
  // ⚠ requireAdmin 内部用 redirect() 拒绝未登录/非管理员, 在 API 里等价于抛错 → 统一拦成 403。
  const adminUser = await requireAdmin().catch(() => null);
  if (!adminUser) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  // ⚠ 2026-12-08 第三十七版: 业务写接口的通用限流(与全站其他写接口同一套规则)
  //   放在鉴权**之后** → 按管理员账号计数, 同一 NAT 出口的同事不会被连坐。
  const limited = await guardWrite(req, 'admin', adminUser.id);
  if (limited) return limited;

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_body', message: '退款参数不合法', fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }
  const { orderNo, reason } = parsed.data;

  // ---- 2. 找到这笔订单 ----
  const sub = await prisma.subscription.findUnique({
    where: { wechatOrderNo: orderNo },
    select: {
      id: true,
      status: true,
      cancelledAt: true,
      paidAmountCents: true,
      wechatOrderNo: true,
      wechatTransactionId: true,
      userId: true,
      planCode: true,
    },
  });
  if (!sub) {
    return NextResponse.json(
      { error: 'order_not_found', message: `找不到订单 ${orderNo}` },
      { status: 404 },
    );
  }
  if (!sub.wechatTransactionId) {
    return NextResponse.json(
      { error: 'not_paid', message: '这笔订单没有微信交易号, 不是已付款订单, 不能退' },
      { status: 400 },
    );
  }
  const totalCents = sub.paidAmountCents ?? 0;
  if (totalCents <= 0) {
    return NextResponse.json(
      { error: 'no_paid_amount', message: '库里没记实付金额, 判不准, 请人工核对后再退' },
      { status: 400 },
    );
  }

  // ---- 3. 退款金额不能超过实付 ----
  const amountCents = parsed.data.amountCents ?? totalCents;
  if (amountCents > totalCents) {
    return NextResponse.json(
      {
        error: 'amount_exceeds_paid',
        message: `退款金额 ${amountCents} 分超过实付 ${totalCents} 分`,
      },
      { status: 400 },
    );
  }

  // ---- 4. 幂等: 同一 outRefundNo 只退一次 ----
  // outRefundNo 用「订单号 + 累计已退金额」构造:
  //   第一次退 → REFUND_<order>_<0>; 再退剩下的 → REFUND_<order>_<已退额>
  //   同一个金额重复调用 → 同一个 outRefundNo → 唯一键拦下 → 不重复退钱。
  const already = await prisma.refund.aggregate({
    _sum: { amountCents: true },
    where: { outTradeNo: orderNo, status: 'SUCCESS' },
  });
  const refundedSoFar = already._sum.amountCents ?? 0;
  const remaining = totalCents - refundedSoFar;
  if (remaining <= 0) {
    return NextResponse.json(
      { error: 'already_refunded', message: `这笔订单已全额退款 (${refundedSoFar} 分)` },
      { status: 400 },
    );
  }
  if (amountCents > remaining) {
    return NextResponse.json(
      {
        error: 'amount_exceeds_remaining',
        message: `退款金额 ${amountCents} 分超过剩余可退 ${remaining} 分`,
      },
      { status: 400 },
    );
  }

  const outRefundNo = `REFUND_${orderNo}_${refundedSoFar}`;
  const existing = await prisma.refund.findUnique({ where: { outRefundNo } });
  if (existing) {
    return NextResponse.json({
      ok: true,
      idempotent: true,
      outRefundNo,
      message: '这笔退款已经发起过了, 未重复出款',
      refund: existing,
    });
  }

  // ---- 5. 调微信退款 ----
  // ⚠ 通道没开通时**明确报错**, 不记账 —— 否则会留下一笔「记了账但没退钱」的假记录。
  try {
    assertPaymentReady();
  } catch {
    return NextResponse.json(
      { error: 'payment_not_configured', message: '微信支付通道尚未开通, 无法发起退款' },
      { status: 503 },
    );
  }

  let refundId: string | undefined;
  try {
    const r = await refundWechatOrder({
      outTradeNo: orderNo,
      outRefundNo,
      reason,
      amountCents,
      totalCents,
    });
    refundId = r.refundId;
  } catch (e) {
    return NextResponse.json(
      {
        error: 'refund_failed',
        message: `微信退款失败: ${e instanceof Error ? e.message : String(e)}`,
      },
      { status: 502 },
    );
  }

  // ---- 6. 记账(幂等: 唯一键保证同一笔退款只记一次) ----
  // ⚠ 状态记 PROCESSING: 微信是**异步**退款的, 真正到账以退款通知为准。
  //   回调(/api/wechat/pay/notify)会把 PROCESSING 改成 SUCCESS 并收回权益。
  //   这里先记一笔, 是为了让「谁在什么时候退了多少」有据可查。
  try {
    await prisma.refund.create({
      data: {
        outRefundNo,
        refundId: refundId ?? null,
        outTradeNo: orderNo,
        subscriptionId: sub.id,
        userId: sub.userId,
        amountCents,
        status: 'PROCESSING',
      },
    });
  } catch (e) {
    // 并发重复调用: 唯一键拦下来了 → 当成已记账, 不再出款
    const dup =
      typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';
    if (!dup) throw e;
    return NextResponse.json({
      ok: true,
      idempotent: true,
      outRefundNo,
      message: '这笔退款已在处理中, 未重复出款',
    });
  }

  // ---- 7. 权益处置: **这里不动权益** ----
  // ⚠⚠ 2026-12-08 关键设计: 微信退款是**异步**的 —— 现在只是「发起」,
  //   钱还没退回来。此时如果就把订阅置成 CANCELLED, 就等于
  //   「钱还没退, 先把用户的权益收了」—— 退款失败的话就是白嫖。
  //
  //   所以: 权益收回**只**发生在微信的退款通知到达时
  //   (/api/wechat/pay/notify → handleRefund → decideRefund → 收回权益),
  //   那条路径已经处理好了「累计退款额」与「部分退款不降档」。
  //   本接口只负责: 发起退款 + 记账 + 告诉管理员**将会**怎么处理。
  const prospective = decideRefund({
    // 用 SUCCESS 算「退款完成后」的结论 —— 只作展示, 不落库
    refundStatus: 'SUCCESS',
    refundCents: amountCents,
    callbackTotalCents: totalCents,
    paidAmountCents: totalCents,
    cumulativeRefundedCents: refundedSoFar + amountCents,
  });

  console.log(
    `[admin-refund] 发起退款 ${outRefundNo}: 订单 ${orderNo} 金额 ${amountCents} 分, ` +
      `退款完成后权益将按「${prospective.action}」处理 (${prospective.reason})`,
  );

  return NextResponse.json({
    ok: true,
    outRefundNo,
    refundId: refundId ?? null,
    amountCents,
    totalCents,
    refundedSoFar,
    /** 退款**完成后**权益会怎么处理(预告; 实际收回以微信退款通知为准) */
    expectedEntitlement: prospective.action,
    note:
      prospective.action === 'partial_manual'
        ? '部分退款: 退款到账后权益暂不变, 已留痕请人工确认档位。'
        : '退款已发起。退款到账后微信会发退款通知, 届时自动收回权益; 在此之前权益保持不变。',
  });
}
