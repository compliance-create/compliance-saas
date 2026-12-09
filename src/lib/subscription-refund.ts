// =====================================================
// 微信退款 → 订阅权益处置 (纯逻辑, 零依赖)
// =====================================================
// 为什么单独拆一个文件:
//   退款是**唯一**会让用户「付了钱又拿回去」的事件 —— 处理对了是合规,
//   处理错了就是白送年包。这条逻辑必须**可测**, 但它又不该依赖数据库,
//   所以把「怎么判」拆成纯函数(本文件), 把「怎么落库」留在路由里。
//
// 三种处置:
//   revoke         → 全额退完 → 收回权益(status=CANCELLED)
//   partial_manual → 只退了一部分 → 权益暂不变, 但**必须留痕等人处理**
//   ignore         → 退款没成功 / 金额对不上 / 信息不全 → 什么都不动
//
// ⚠ 为什么「部分退款」不自动改档位:
//   本平台的权益是**按档位**给的(¥399 / ¥2980 / ¥4980 三档, 开放的能力范围不同)。
//   退了一部分钱该退到哪一档, 是个**商业决定**, 不能由代码猜。
//   所以这里只记账 + 留痕, 由人拍板 —— 不猜就不会错给。
//
// ⚠ 金额口径: 分母用 `paidAmountCents`(下单时按「套餐价 − 抵扣」算好后存进库的),
//   不是回调里自己报的数。微信退的就是用户实付的那部分, 两者同口径。
// =====================================================

export type RefundAction = 'revoke' | 'partial_manual' | 'ignore';

export type RefundDecision = {
  action: RefundAction;
  /** 人能看懂的原因(会进日志, 不要写成机器码) */
  reason: string;
  /** 本次退款金额(分) */
  refundCents: number;
  /** 分母: 订单实付金额(分) */
  totalCents: number;
  /** 该订单**累计**已退金额(分, 含本次) */
  cumulativeRefundedCents: number;
};

/** 把微信可能给的各种数字形态收敛成整数分; 拿不准就返回 null */
function toCents(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

/**
 * 判断一笔退款通知该怎么处置
 *
 * ⚠ `cumulativeRefundedCents` 是**数据库里算出来的该订单累计已退金额(含本次)**,
 *   不是「之前的累计」。调用方必须先把这笔退款记账、再求和, 再调本函数。
 *   唯一性靠 `outRefundNo` 保证重复投递不会重复计入。
 */
export function decideRefund(input: {
  /** 退款状态: SUCCESS / ABNORMAL / CLOSED / CHANGE */
  refundStatus?: string | null;
  /** 本次退款金额(分) */
  refundCents?: number | null;
  /** 回调里的订单总额(分) —— paidAmountCents 没有时用它兜底 */
  callbackTotalCents?: number | null;
  /** 库里记的实付金额(分) —— 分母优先用这个 */
  paidAmountCents?: number | null;
  /** 该订单累计已退金额(分, 含本次) */
  cumulativeRefundedCents?: number | null;
}): RefundDecision {
  const refundCents = toCents(input.refundCents) ?? 0;
  const totalCents = toCents(input.paidAmountCents) ?? toCents(input.callbackTotalCents) ?? 0;
  const cumulative = Math.max(0, toCents(input.cumulativeRefundedCents) ?? 0);
  const status = (input.refundStatus ?? '').trim().toUpperCase();

  const base = { refundCents, totalCents, cumulativeRefundedCents: cumulative };

  // ① 退款没成功(ABNORMAL / CLOSED) → 钱没退回来, 权益一个字都不动
  if (status !== 'SUCCESS') {
    return {
      ...base,
      action: 'ignore',
      reason: `退款状态=${status || '未知'}(只有 SUCCESS 才处置权益)`,
    };
  }

  // ② 分母都没有 → 不知道退的是不是全部, 不敢动
  if (totalCents <= 0) {
    return {
      ...base,
      action: 'ignore',
      reason: '订单实付金额缺失, 判不出是不是全退, 权益暂不变',
    };
  }

  // ③ 累计退完 → 收回权益
  if (cumulative >= totalCents) {
    return {
      ...base,
      action: 'revoke',
      reason: `累计退款 ${cumulative} 分 >= 实付 ${totalCents} 分 → 全额退回, 收回权益`,
    };
  }

  // ④ 只退了一部分 → 权益不动, 但要留痕等人拍板
  if (refundCents <= 0) {
    return {
      ...base,
      action: 'ignore',
      reason: '退款金额缺失, 且累计未退完, 权益暂不变',
    };
  }
  return {
    ...base,
    action: 'partial_manual',
    reason: `累计退款 ${cumulative} 分 < 实付 ${totalCents} 分 → 部分退款, 权益暂不变, 需人工确认档位`,
  };
}

/**
 * 由退款处置结论算出要写回订阅的字段
 *
 * ⚠ 返回 null = **不要动这张订阅**。
 *   幂等: 已经 CANCELLED 的再退一次, 返回 null, 不重复改 cancelledAt。
 */
export function refundSubscriptionUpdate(
  sub: { status: string; cancelledAt?: Date | null },
  decision: RefundDecision,
  now: Date = new Date(),
): { status: string; cancelledAt: Date | null } | null {
  if (decision.action !== 'revoke') return null;
  // 已经收回过了 → 不重复改(微信会重复投递退款通知)
  if (sub.status === 'CANCELLED') return null;
  return {
    status: 'CANCELLED',
    cancelledAt: sub.cancelledAt ?? now,
  };
}
