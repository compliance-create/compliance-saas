// =====================================================
// 微信支付 V3 回调 (2026-11-17 补全验签)
// =====================================================
// 微信回调一共四步, 少一步就是「谁都能开通付费订阅」:
//   1. 读 Header: Wechatpay-Signature / -Timestamp / -Nonce / -Serial
//   2. 验签: 用**微信支付平台证书**的公钥验签 + 时间戳新鲜度(防重放)
//   3. 解密: 用商户 APIv3 密钥解 AES-256-GCM
//   4. 金额比对: 回调金额必须等于下单时写进库的应付金额 → 才开通
//
// ⚠ 2026-10-25 之前: 第 2 步整段是注释掉的(见下方历史说明),
//   只做了解密就开通 —— 当时靠"APIv3 密钥泄露才能伪造"这层运气挡着。
//   现在按微信官方规范补全, 而且**失败即拒**(fail closed)。
//
// ⚠ 为什么每一步都要失败即拒:
//   这里一旦放行一个伪造回调 = 一次白送年包; 一旦金额不比对就开通 =
//   有人改了订单金额就按便宜价开通。所以宁可拒掉让人来问, 也不能错开通。
// =====================================================
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { parseNotify, isMockMode, loadVerifyMaterials } from '@/lib/wechat-pay';
import { activateSubscriptionRecord } from '@/lib/subscription-activate';
import { evaluateNotify, notifyAmountMatches } from '@/lib/wechat-notify';
import type { DecryptedRefund } from '@/lib/wechat-notify';
import { decideRefund, refundSubscriptionUpdate } from '@/lib/subscription-refund';

// 回调每次都要读 body 和头, 绝不能被缓存
export const dynamic = 'force-dynamic';

type DecryptedResource = {
  out_trade_no: string;
  transaction_id: string;
  amount: { total: number; payer_total: number };
  attach: string;
};

export async function POST(req: Request) {
  const raw = await req.text();

  // ===== 真实环境: 验签 + 解密 + 金额比对 =====
  // isMockMode 现在必须显式开启 (ALLOW_MOCK_INTEGRATIONS=1) 且 NODE_ENV != production,
  // 所以生产环境永远走下面的验签分支, 不会被构造的回调激活订阅。
  const isMock = isMockMode();
  if (!isMock) {
    const decision = evaluateNotify({
      headers: {
        signature: req.headers.get('Wechatpay-Signature'),
        timestamp: req.headers.get('Wechatpay-Timestamp'),
        nonce: req.headers.get('Wechatpay-Nonce'),
        serial: req.headers.get('Wechatpay-Serial'),
      },
      rawBody: raw,
      // ⚠ 2026-12-12 第四十六版: 验签材料可以是平台证书, 也可以是**微信支付公钥**
      //   (本商户号 1005562681 走公钥模式 —— 只认平台证书会把公钥丢掉 → 回调永远 401)
      verifyMaterials: loadVerifyMaterials(),
      apiV3Key: process.env.WECHAT_PAY_API_V3_KEY ?? '',
      publicKeyId: process.env.WECHAT_PAY_PUBLIC_KEY_ID ?? null,
    });

    if (!decision.ok) {
      // 拒了就拒了, 但**必须留下痕迹**: 否则线上出现"用户付了钱没开通"时无从查起
      console.error(
        `[wechat-notify] 回调被拒: ${decision.reason} | ${decision.detail ?? ''}`,
      );
      return NextResponse.json(
        { code: 'FAIL', message: '校验失败' },
        { status: 401 },
      );
    }

    if (decision.kind === 'refund') {
      // ⚠ 退款通知: 用户把钱要回去了, 权益必须收回, 否则等于白送一份年包。
      //   微信的退款通知**打的是同一个地址**, 以前这里会当成交易通知走「开通」逻辑。
      let r: Awaited<ReturnType<typeof handleRefund>>;
      try {
        r = await handleRefund(decision.data as DecryptedRefund);
      } catch (e) {
        // ⚠ 数据库出错(比如 Refund 表还没建)时, **不要抛 500**:
        //   回一个干净的 FAIL, 微信会重试, 日志里也留得住现场。
        console.error(
          `[wechat-notify] 退款处理抛异常: ${e instanceof Error ? e.message : String(e)}`,
        );
        return NextResponse.json(
          { code: 'FAIL', message: '处理失败' },
          { status: 400 },
        );
      }
      if (!r.ok) {
        console.error(`[wechat-notify] 退款通知处理失败: ${r.reason}`);
        // ⚠ 回 FAIL 让微信重试: 退款金额拿回来了、权益没收回去 = 白送。
        //   宁可它反复重试, 也不能确认收到就当没事发生。
        return NextResponse.json(
          { code: 'FAIL', message: '处理失败' },
          { status: 400 },
        );
      }
      console.log(`[wechat-notify] 退款已处理: ${r.note}`);
      return NextResponse.json({ code: 'SUCCESS', message: '成功' });
    }

    if (decision.kind === 'ignored') {
      // 不是交易通知(未知事件类型等) → 确认收到即可, 不要开通任何东西
      console.log(`[wechat-notify] 忽略: ${decision.detail}`);
      return NextResponse.json({ code: 'SUCCESS', message: '成功' });
    }

    const data = decision.data as DecryptedResource;
    const totalCents = data.amount?.total;
    const result = await activateSubscription(
      data.out_trade_no,
      data.transaction_id ?? '',
      typeof totalCents === 'number' ? totalCents : NaN,
    );
    if (!result.ok) {
      console.error(
        `[wechat-notify] 不开通: ${result.reason} | 订单号 ${data.out_trade_no}`,
      );
      // 订单查不到 / 金额对不上 → 告诉微信失败, 让它重试(人工介入后可以补开通)
      return NextResponse.json(
        { code: 'FAIL', message: '处理失败' },
        { status: 400 },
      );
    }
    if (decision.detail) {
      console.log(`[wechat-notify] ${decision.detail}`);
    }
    return NextResponse.json({ code: 'SUCCESS', message: '成功' });
  }

  // ===== Mock 模式: 兼容旧版 XML/JSON 回调 =====
  const payload = parseNotify(raw);
  if (!payload.success && !payload.out_trade_no.startsWith('mock_')) {
    return new NextResponse('FAIL', { status: 400 });
  }
  if (payload.out_trade_no) {
    await activateSubscription(
      payload.out_trade_no,
      payload.transaction_id,
      payload.amount.total,
    );
  }
  return new NextResponse('SUCCESS');
}

/**
 * 金额对得上才开通
 *
 * ⚠ paidAmountCents 是**下单时**按「套餐价 − 抵扣」算好写进库的,
 *   不是回调里自己报的数字。两者不等 = 有人改了订单 → 不开通。
 * ⚠ 查不到订单 = 这笔回调对应的订单不在库里(可能已被清理) → 也不开通,
 *   但返回 400 让微信重试, 留个痕迹。
 */
async function activateSubscription(
  outTradeNo: string,
  transactionId: string,
  totalCents: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const sub = await prisma.subscription.findUnique({
    where: { wechatOrderNo: outTradeNo },
    select: { id: true, paidAmountCents: true },
  });
  if (!sub) {
    return { ok: false, reason: 'order_not_found' };
  }
  if (!notifyAmountMatches(sub.paidAmountCents, totalCents)) {
    return {
      ok: false,
      reason: `amount_mismatch(应付 ${sub.paidAmountCents ?? 'null'} 分 vs 回调 ${totalCents} 分)`,
    };
  }
  await activateSubscriptionRecord({
    subId: sub.id,
    transactionId,
    paidCents: totalCents,
  });
  return { ok: true };
}

/**
 * 处理一笔退款通知
 *
 * ⚠ 顺序是刻意的:
 *   1. 先找到这笔订单对应的订阅 —— 找不到就不能动(也不知道该动谁)
 *   2. **先记账**: `outRefundNo` 唯一 → 微信重复投递插不进来 → 累计退款额不会被算重
 *   3. 再从退款记录**求和**得出该订单累计已退金额(不另存字段, 避免两份数据源对不上)
 *   4. 累计额 vs 实付额: 退完了 → 收回权益; 没退完 → 只记账, 权益不动, 留痕等人拍板
 *
 * ⚠ 为什么「部分退款」不自动降档:
 *   权益是按档位给的(模块数量不同), 退了一部分该退到哪一档是**商业决定**。
 *   代码不猜 —— 不猜就不会错给。
 */
async function handleRefund(
  data: DecryptedRefund,
): Promise<{ ok: true; note: string } | { ok: false; reason: string }> {
  const outTradeNo = (data.out_trade_no ?? '').trim();
  const outRefundNo = (data.out_refund_no ?? '').trim();
  if (!outTradeNo) return { ok: false, reason: 'refund_without_out_trade_no' };
  if (!outRefundNo) return { ok: false, reason: 'refund_without_out_refund_no' };

  const sub = await prisma.subscription.findUnique({
    where: { wechatOrderNo: outTradeNo },
    select: {
      id: true,
      status: true,
      cancelledAt: true,
      paidAmountCents: true,
      userId: true,
    },
  });
  if (!sub) {
    // 订单不在库里 → 查不到该动谁。返回 FAIL 让微信重试并留下痕迹。
    return { ok: false, reason: `refund_order_not_found:${outTradeNo}` };
  }

  const status = (data.refund_status ?? '').trim().toUpperCase() || 'UNKNOWN';
  const refundCents = Number.isFinite(Number(data.amount?.refund))
    ? Math.trunc(Number(data.amount?.refund))
    : 0;

  // ---- 记账(幂等): 唯一键保证同一笔退款只记一次 ----
  const existing = await prisma.refund.findUnique({ where: { outRefundNo } });
  if (!existing) {
    try {
      await prisma.refund.create({
        data: {
          outRefundNo,
          refundId: data.refund_id ?? null,
          outTradeNo,
          subscriptionId: sub.id,
          userId: sub.userId,
          amountCents: refundCents,
          status,
        },
      });
    } catch (e) {
      // 并发重复投递: 被唯一键拦下来了 → 当成已记账, 继续往下走
      if (!isUniqueViolation(e)) throw e;
    }
  } else if (existing.status !== 'SUCCESS' && status === 'SUCCESS') {
    // 之前报的是 ABNORMAL / CLOSED, 现在成功了 → 改成 SUCCESS(它要计入累计)
    // ⚠ 反过来不行: 已经 SUCCESS 的**不降级** —— 投递顺序不保证
    await prisma.refund.update({
      where: { outRefundNo },
      data: {
        status: 'SUCCESS',
        amountCents: refundCents || existing.amountCents,
        refundId: data.refund_id ?? existing.refundId,
      },
    });
  }

  // ---- 累计已退金额(以退款记录表为准) ----
  const agg = await prisma.refund.aggregate({
    _sum: { amountCents: true },
    where: { outTradeNo, status: 'SUCCESS' },
  });
  const cumulative = agg._sum.amountCents ?? 0;

  const decision = decideRefund({
    refundStatus: status,
    refundCents,
    callbackTotalCents: data.amount?.total ?? null,
    paidAmountCents: sub.paidAmountCents,
    cumulativeRefundedCents: cumulative,
  });

  const update = refundSubscriptionUpdate(sub, decision);
  if (update) {
    await prisma.subscription.update({ where: { id: sub.id }, data: update });
  }

  const note =
    `${decision.action} | ${decision.reason} | 订单 ${outTradeNo} | 退款单 ${outRefundNo}` +
    (update ? ' | 已收回权益' : ' | 权益未变动');

  // ⚠ 部分退款: 权益没动, 但**必须让人知道** → 用 error 级别打出来, 监控能看见
  if (decision.action === 'partial_manual') {
    console.error(`[wechat-notify] ⚠ 部分退款待人工处理: ${note}`);
  } else {
    console.log(`[wechat-notify] ${note}`);
  }

  return { ok: true, note };
}

/** Prisma 唯一键冲突(P2002) —— 用来识别「并发重复投递」 */
function isUniqueViolation(e: unknown): boolean {
  return (
    typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002'
  );
}

// =====================================================
// ⚠ 2026-10-25 删除: PUT 模拟支付完成
// =====================================================
// 原来这里有个 PUT 处理器: 只要 POST 上来一个 orderNo, 就直接把该订阅
// 激活成「已付费」。**没有任何鉴权** —— 任何人注册免费账号后:
//   1. POST /api/billing/subscribe 拿到 orderNo (订阅状态 PENDING)
//   2. PUT /api/wechat/pay/notify {"orderNo":"..."}  → 订阅被激活
//   3. 拿到 ¥5,000/年的专业年包, 一分钱没付
// 实测当时生产 152.136.101.56 的该端点返回 200 {"ok":true}, 确认可利用。
//
// 本地开发要模拟支付, 用 POST 走 mock 分支即可
// (需在 .env.local 设 ALLOW_MOCK_INTEGRATIONS=1, 且 NODE_ENV 不能是 production)。
// =====================================================
