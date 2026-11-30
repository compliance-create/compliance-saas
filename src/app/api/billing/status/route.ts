// =====================================================
// 订阅状态查询 (2026-11-17)
// =====================================================
// 为什么需要:
//   用户扫码付完钱, 微信的回调到达服务器之前有几秒延迟, 回调到了才会把订阅
//   置成 ACTIVE。前端如果不做任何检查, 用户付完钱看到的还是"待支付" ——
//   于是**付了钱以为没付上**, 重复下单或直接找客服退款。
//   所以前端在展示二维码之后, 每 3 秒问一次这个接口, 一变成 ACTIVE 就刷新页面。
//
// ⚠ 只返回**当前登录用户自己**的订阅, 不接受别人的 orderNo
//   (orderNo 只是筛选条件, 查出来的仍然是自己的订阅; 拿别人的订单号查不到东西)
//
// ⚠⚠ 2026-11-21 补: **主动查单兜底**
//   微信的回调**不是 100% 送达**的。中间任何一环出问题(nginx 抖动、服务器正好
//   在重启、微信重试耗尽), 用户就**付了钱但订阅永远停在 PENDING** ——
//   前端每 3 秒轮询一次, 一直看到「待支付」→ 重复下单(付两次钱)或找客服退款。
//   所以这里在返回状态之前, 顺便问一次微信:「这笔单到底付了没?」
//   (微信官方推荐的「主动查单」补偿手段。金额口径与回调完全一致:
//    都拿 Subscription.paidAmountCents 比, 对不上就不开通。)
// =====================================================
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { queryWechatOrder, isMockMode, isPaymentConfigured } from '@/lib/wechat-pay';
import { activateSubscriptionRecord } from '@/lib/subscription-activate';
import { shouldQueryWechat, decideReconcile } from '@/lib/payment-reconcile';

export const dynamic = 'force-dynamic';

/**
 * 查单节流: 订单号 → 上次查单时刻
 *
 * ⚠ 内存态: PM2 cluster 每个实例各有一份 → 实际最多「每实例每 10 秒查一次」。
 *   对微信来说完全够(它的限流按商户算, 远高于这个量), 也够防住前端 3 秒一次的轮询。
 */
const lastQueriedAt = new Map<string, number>();

/** 节流表清一次过期项, 免得无限增长 */
function pruneThrottle(nowMs: number): void {
  if (lastQueriedAt.size < 500) return;
  for (const [k, v] of lastQueriedAt) {
    if (nowMs - v > 60 * 60 * 1000) lastQueriedAt.delete(k);
  }
}

type PendingSub = {
  id: string;
  status: string;
  paidAmountCents: number | null;
  wechatOrderNo: string | null;
  createdAt: Date;
  /** 开通后要同步改掉(查单补偿会把到期时间按真实支付时刻重算) */
  expiresAt: Date;
};

/**
 * 主动查单兜底: 回调没送达时, 替微信把账对上
 *
 * ⚠ 任何一步失败都**不能让轮询接口报错** —— 微信接口抖一下不该让用户的页面挂掉。
 */
async function reconcilePending(subs: PendingSub[]): Promise<void> {
  // mock 模式 / 支付通道还没配好 → 查不了(查了也会抛), 直接跳过
  if (isMockMode() || !isPaymentConfigured()) return;

  const now = Date.now();
  pruneThrottle(now);

  const pending = subs.filter((s) => s.status === 'PENDING' && s.wechatOrderNo);
  // ⚠ 只查**最近的一笔**: 同一个用户可能有多笔历史待支付单(每次重试下单都会新建一条),
  //   但他正在付的只有最新那一笔。查历史单只会浪费微信的接口配额。
  const sub = pending[0];
  if (!sub || !sub.wechatOrderNo) return;

  const gate = shouldQueryWechat({
    status: sub.status,
    orderNo: sub.wechatOrderNo,
    createdAtMs: sub.createdAt.getTime(),
    nowMs: now,
    lastQueriedAtMs: lastQueriedAt.get(sub.wechatOrderNo) ?? 0,
  });
  if (!gate.ok) return;

  lastQueriedAt.set(sub.wechatOrderNo, now);

  try {
    const r = await queryWechatOrder(sub.wechatOrderNo);
    const d = decideReconcile({
      tradeState: r.tradeState,
      transactionId: r.transactionId,
      queryTotalCents: r.amount?.total,
      paidAmountCents: sub.paidAmountCents,
    });

    if (d.action === 'activate') {
      // ⚠ 服务期从**微信记的支付时刻**起算, 不是从现在起算 ——
      //   查单补偿可能比真实支付晚了几十秒甚至几分钟, 从现在起算等于白送用户几分钟。
      const paidAt = r.successTime ? new Date(r.successTime) : undefined;
      const updated = await activateSubscriptionRecord({
        subId: sub.id,
        transactionId: d.transactionId,
        paidCents: d.totalCents,
        ...(paidAt && !Number.isNaN(paidAt.getTime()) ? { paidAt } : {}),
      });
      // 同步改内存里的状态, 免得多查一次库
      if (updated) {
        sub.status = updated.status;
        sub.expiresAt = updated.expiresAt;
      }
      console.log(
        `[billing-status] 主动查单开通: 订单 ${sub.wechatOrderNo} | ${d.reason}`,
      );
    } else if (d.reason.includes('金额对不上')) {
      // ⚠ 金额对不上是**要人看**的异常 → 用 error 级别, 监控能看见
      console.error(
        `[billing-status] ⚠ 查单金额对不上: 订单 ${sub.wechatOrderNo} | ${d.reason}`,
      );
    }
  } catch (e) {
    // 查单失败不影响轮询本身(微信接口抖动 / 网络问题)
    console.error(
      `[billing-status] 查单失败(已忽略): ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const orderNo = url.searchParams.get('orderNo');

  const subs = await prisma.subscription.findMany({
    where: {
      userId: user.id,
      ...(orderNo ? { wechatOrderNo: orderNo } : {}),
    },
    select: {
      id: true,
      planCode: true,
      status: true,
      expiresAt: true,
      paidAmountCents: true,
      wechatOrderNo: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });

  // ===== 主动查单兜底(回调没送达时的补偿) =====
  await reconcilePending(subs);

  return NextResponse.json({
    ok: true,
    subs: subs.map((s) => ({
      id: s.id,
      planCode: s.planCode,
      status: s.status,
      expiresAt: s.expiresAt.toISOString(),
      paidAmountCents: s.paidAmountCents,
      orderNo: s.wechatOrderNo,
    })),
  });
}
