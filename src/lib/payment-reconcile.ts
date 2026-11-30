// =====================================================
// 支付对账兜底 —— 主动查单 (纯逻辑, 零依赖)
// =====================================================
// 为什么需要它:
//   微信的支付回调**不是 100% 送达**的。中间任何一环出问题(nginx 抖动、
//   服务器正好在重启、微信重试耗尽), 用户就**付了钱但订阅永远停在 PENDING**。
//   前端每 3 秒轮询一次状态, 一直看到「待支付」→ 用户要么重复下单(付两次钱),
//   要么直接找客服退款。
//
//   所以在用户**主动轮询状态**的时候, 顺便问一次微信:「这笔单到底付了没?」
//   ——这是「主动查单」, 微信官方推荐的补偿手段。
//
// ⚠ 为什么金额必须跟库里比:
//   查单回来的金额是微信说的, 但**开通什么档位**得按我们自己记的实付额算。
//   两个不等 → 不开通(宁可让人来问, 也不能开通错金额的套餐)。
//   这条规则跟回调里的金额比对是**同一套口径**(都拿 Subscription.paidAmountCents 比)。
//
// ⚠ 为什么不能每次轮询都去问微信:
//   前端 3 秒轮询一次 = 每分钟 20 次。这么打过去微信会限流, 用户自己的页面
//   也会被拖慢。所以: ① 下单后先等一会儿(给回调留时间); ② 同一笔单两次查询
//   之间要隔开(节流)。两个门槛都在 shouldQueryWechat() 里。
// =====================================================

/** 下单后至少等这么久才值得去问微信(秒) —— 给回调留出送达时间 */
export const RECONCILE_MIN_AGE_SEC = 10;

/** 同一笔单两次查询之间的最小间隔(秒) —— 别把微信接口打爆 */
export const RECONCILE_MIN_INTERVAL_SEC = 10;

export type ReconcileAction =
  /** 确认已付 → 开通 */
  | 'activate'
  /** 还没付成功 / 金额对不上 → 等着, 什么都不做 */
  | 'wait'
  /** 信息不全, 查不了 → 跳过 */
  | 'skip';

export type ReconcileDecision = {
  action: ReconcileAction;
  /** 人能看懂的原因(会进日志) */
  reason: string;
  /** 微信交易号(开通时要写进库) */
  transactionId: string;
  /** 微信报回来的订单金额(分) */
  totalCents: number;
};

export type QueryGate = {
  ok: boolean;
  reason: string;
};

/**
 * 该不该现在去问微信?
 *
 * @param lastQueriedAtMs 上次查这单的 unix 毫秒; 0 / undefined = 没查过
 */
export function shouldQueryWechat(input: {
  status?: string | null;
  orderNo?: string | null;
  /** 下单时刻(unix 毫秒) */
  createdAtMs: number;
  nowMs: number;
  /** 上次查单时刻(unix 毫秒) */
  lastQueriedAtMs?: number | null;
  minAgeSec?: number;
  minIntervalSec?: number;
}): QueryGate {
  const minAgeSec = input.minAgeSec ?? RECONCILE_MIN_AGE_SEC;
  const minIntervalSec = input.minIntervalSec ?? RECONCILE_MIN_INTERVAL_SEC;

  if (input.status !== 'PENDING') {
    return { ok: false, reason: `订阅状态=${input.status ?? '未知'}(只有 PENDING 才需要查)` };
  }
  const orderNo = (input.orderNo ?? '').trim();
  if (!orderNo) {
    return { ok: false, reason: '这单没有微信订单号, 查不了' };
  }

  const ageSec = Math.floor((input.nowMs - input.createdAtMs) / 1000);
  if (!Number.isFinite(ageSec) || ageSec < minAgeSec) {
    // 刚下单 → 回调多半还在路上, 这时候去问微信是白问
    return { ok: false, reason: `下单才 ${Math.max(0, ageSec)} 秒, 回调还没到, 先等等` };
  }

  const last = input.lastQueriedAtMs ?? 0;
  if (last > 0) {
    const sinceSec = Math.floor((input.nowMs - last) / 1000);
    if (sinceSec < minIntervalSec) {
      return { ok: false, reason: `${sinceSec} 秒前刚查过, 别把微信接口打爆` };
    }
  }

  return { ok: true, reason: `下单 ${ageSec} 秒了, 去微信查一下这笔单` };
}

/**
 * 查单结果该怎么处置
 *
 * ⚠ `paidAmountCents` 是**下单时**按「套餐价 − 抵扣」算好写进库的,
 *   不是微信报的那个数。两个不等 = 不开通。
 */
export function decideReconcile(input: {
  /** 微信报的交易状态: SUCCESS / REFUND / NOTPAY / CLOSED / REVOKED / USERPAYING / PAYERROR */
  tradeState?: string | null;
  transactionId?: string | null;
  /** 微信报的订单金额(分) */
  queryTotalCents?: number | null;
  /** 库里记的实付金额(分) */
  paidAmountCents?: number | null;
}): ReconcileDecision {
  const state = (input.tradeState ?? '').trim().toUpperCase();
  // ⚠⚠ `Number(null)` 是 **0**, 不是 NaN! 直接 Number() 会把「没记金额」当成「金额是 0」——
  //   那样一笔实付 0 的单会被拿去和 0 比 → 相等 → 凭空开通。所以必须先判空。
  const queryTotal = toAmount(input.queryTotalCents);
  const paid = toAmount(input.paidAmountCents);
  const transactionId = (input.transactionId ?? '').trim();

  const base = {
    transactionId,
    totalCents: Number.isFinite(queryTotal) ? queryTotal : 0,
  };

  if (!state) {
    return { ...base, action: 'skip', reason: '微信没给交易状态, 跳过' };
  }
  if (state !== 'SUCCESS') {
    return { ...base, action: 'wait', reason: `微信说 trade_state=${state}(还没付成功)` };
  }
  if (!Number.isFinite(paid)) {
    return { ...base, action: 'skip', reason: '库里没记实付金额, 判不准, 不开通' };
  }
  if (!Number.isFinite(queryTotal)) {
    return { ...base, action: 'wait', reason: '微信没报订单金额, 对不上账, 不开通' };
  }
  if (queryTotal !== paid) {
    return {
      ...base,
      action: 'wait',
      reason: `金额对不上(微信 ${queryTotal} 分 vs 库里 ${paid} 分) → 不开通`,
    };
  }
  if (!transactionId) {
    return { ...base, action: 'skip', reason: '微信没给交易号, 不开通' };
  }
  return {
    ...base,
    action: 'activate',
    reason: `微信确认已付 ${queryTotal} 分 → 开通`,
  };
}

/** 把「可能是 null/undefined/空串」的金额转成数字; **缺失一律 NaN, 绝不变成 0** */
function toAmount(v: unknown): number {
  if (v === null || v === undefined || v === '') return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

// =====================================================
// 微信查单返回值的字段映射
// =====================================================
// ⚠⚠ 为什么必须显式映射(2026-11-21 差点踩):
//   微信 V3 的查单接口返回的是**下划线**字段名:
//     out_trade_no / transaction_id / trade_state / success_time / amount.payer_total
//   而代码里用的是驼峰: tradeState / transactionId / payerTotal。
//   原来的 `queryWechatOrder` 直接 `resp.json() as OrderQueryResult` ——
//   TypeScript 的 as 只是**编译期**的断言, **不检查运行时字段名**!
//   于是 r.tradeState / r.transactionId 全是 undefined →
//   「微信说已付」永远判断不出来 → **主动查单兜底静默失效**。
//
//   更容易骗人的是: mock 分支返回的是**驼峰**, 真实分支返回**下划线**,
//   两个分支字段名不一致 → 本地 mock 测得好好的, 上线就是坏的。
//
//   规矩: **不许用 `as` 断言外部 JSON**。外部数据一律显式映射。
export type WechatOrderSnapshot = {
  outTradeNo: string;
  transactionId: string;
  tradeState: string;
  totalCents: number;
  payerTotalCents: number;
  attach: string;
  /** 支付成功时刻(ISO 字符串); 没给就是 null */
  successTime: string | null;
};

/**
 * 把微信查单的原始 JSON 映射成内部结构
 *
 * ⚠ 未知/缺失的字段一律给**安全的默认值**(空串 / 0 / NOTPAY),
 *   绝不让它变成 undefined 混进后面的判断。
 */
export function mapWechatOrderQuery(raw: unknown): WechatOrderSnapshot {
  const r = (raw && typeof raw === 'object' ? raw : {}) as {
    out_trade_no?: unknown;
    transaction_id?: unknown;
    trade_state?: unknown;
    success_time?: unknown;
    attach?: unknown;
    amount?: { total?: unknown; payer_total?: unknown };
  };
  const state = typeof r.trade_state === 'string' ? r.trade_state.trim().toUpperCase() : '';
  return {
    outTradeNo: typeof r.out_trade_no === 'string' ? r.out_trade_no : '',
    transactionId: typeof r.transaction_id === 'string' ? r.transaction_id : '',
    tradeState: state || 'NOTPAY',
    totalCents: toAmount(r.amount?.total) || 0,
    payerTotalCents: toAmount(r.amount?.payer_total) || 0,
    attach: typeof r.attach === 'string' ? r.attach : '',
    successTime: typeof r.success_time === 'string' ? r.success_time : null,
  };
}
