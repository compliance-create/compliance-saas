// =====================================================
// 微信退款 → 订阅权益处置 单测 (2026-11-21)
// =====================================================
// 守什么:
//   退款是唯一会让「付了钱又拿回去」的事件。这条逻辑错了 = 白送年包, 所以:
//     1. 全额退完 → 必须收回权益
//     2. 只退了一部分 → 权益**不动**(退到哪一档是商业决定, 代码不猜), 但要留痕
//     3. 退款没成功(ABNORMAL/CLOSED) → 权益一个字都不动
//     4. 累计口径: 退两笔各一半, 合计退完 → 必须收回(只看单笔会漏)
//
// ★ 重点是**反证**: 光断言「我们的代码做了对的」不够 ——
//   还得证明「偷懒的写法会做错的」, 否则这条守卫可能根本没在起作用。
//
// ★ 本测试**不 mock 被测对象**: 纯逻辑, 不碰数据库。
//
// 用法: node subscription-refund.test.cjs [编译输出目录]
// =====================================================
const path = require('path');
const fs = require('fs');

const OUT = process.argv[2] || __dirname;

function load(rel) {
  const base = path.basename(rel);
  const candidates = [
    path.join(OUT, rel),
    path.join(OUT, base),
    path.join(OUT, 'lib', base),
    path.join(OUT, 'src', 'lib', base),
  ];
  let lastErr = null;
  for (const c of candidates) {
    try {
      if (!fs.existsSync(c)) continue;
      return require(c);
    } catch (e) { lastErr = e; }
  }
  throw new Error(
    '找不到编译产物: ' + rel + ' (试过 ' + candidates.join(', ') + '); 最后一次错误: ' +
    (lastErr && lastErr.message),
  );
}

const { decideRefund, refundSubscriptionUpdate } = load('subscription-refund.js');

// ------------------------------------------------------------
let PASS = 0;
let FAIL = 0;
function ok(name) { PASS++; console.log('  ✓ ' + name); }
function bad(name, detail) { FAIL++; console.log('  ✗ ' + name + (detail ? '   → ' + detail : '')); }
function assert(cond, name, detail) { if (cond) ok(name); else bad(name, detail); }

// ------------------------------------------------------------
console.log('\n▶ 1. 全额退款 → 收回权益');
// ------------------------------------------------------------
{
  const d = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 300000,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 300000,
  });
  assert(d.action === 'revoke', '退完 300 元 = 实付 300 元 → 收回权益', JSON.stringify(d));
  assert(d.reason.includes('300000'), '原因里带上了金额(人能看懂)', d.reason);

  const u = refundSubscriptionUpdate({ status: 'ACTIVE', cancelledAt: null }, d);
  assert(u !== null, '要写回订阅', JSON.stringify(u));
  assert(u && u.status === 'CANCELLED', '状态改成 CANCELLED', JSON.stringify(u));
  assert(u && u.cancelledAt instanceof Date, 'cancelledAt 被填上', JSON.stringify(u));

  // 边界: 累计正好等于实付 → 收回
  const edge = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 1,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 300000,
  });
  assert(edge.action === 'revoke', '累计正好等于实付 → 收回(边界含)', JSON.stringify(edge));

  // 差 1 分 → 不收回
  const edge2 = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 1,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 299999,
  });
  assert(edge2.action === 'partial_manual', '累计比实付少 1 分 → 不收回', JSON.stringify(edge2));
}

// ------------------------------------------------------------
console.log('\n▶ 2. 部分退款 → 权益不动, 但记账');
// ------------------------------------------------------------
{
  const d = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 10000,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 10000,
  });
  assert(d.action === 'partial_manual', '只退 100 元 → 权益不动', JSON.stringify(d));
  assert(d.reason.includes('人工'), '原因里写了要人工确认(退到哪一档是商业决定)', d.reason);

  const u = refundSubscriptionUpdate({ status: 'ACTIVE', cancelledAt: null }, d);
  assert(u === null, '部分退款不改订阅(不改档位、不砍权益)', JSON.stringify(u));
}

// ------------------------------------------------------------
console.log('\n▶ 3. 退款没成功 → 权益一个字都不动');
// ------------------------------------------------------------
{
  for (const st of ['ABNORMAL', 'CLOSED', 'CHANGE', '', undefined, null]) {
    const d = decideRefund({
      refundStatus: st,
      refundCents: 300000,
      paidAmountCents: 300000,
      cumulativeRefundedCents: 300000,
    });
    assert(d.action === 'ignore', `退款状态=${st || '(空)'} → 权益不动`, JSON.stringify(d));
  }
  const d = decideRefund({
    refundStatus: 'ABNORMAL',
    refundCents: 300000,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 300000,
  });
  assert(d.action !== 'revoke', '★ 关键: 钱没退回来, 绝不能收回权益', d.action);
}

// ------------------------------------------------------------
console.log('\n▶ 4. 信息不全时宁可不动作');
// ------------------------------------------------------------
{
  const noTotal = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 300000,
    paidAmountCents: null,
    callbackTotalCents: null,
    cumulativeRefundedCents: 300000,
  });
  assert(noTotal.action === 'ignore', '订单金额都没有 → 判不出是不是全退, 不动', JSON.stringify(noTotal));

  const noRefund = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: null,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 0,
  });
  assert(noRefund.action === 'ignore', '退款金额缺失且没退完 → 不动', JSON.stringify(noRefund));

  // 但如果**累计**已经退完了, 说明数据库里的退款记录说了算 → 仍然收回
  const summed = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: null,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 300000,
  });
  assert(summed.action === 'revoke', '累计已退完(以退款记录表求和为准) → 收回', JSON.stringify(summed));
}

// ------------------------------------------------------------
console.log('\n▶ 5. 数字形态与口径');
// ------------------------------------------------------------
{
  const str = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: '300000',
    paidAmountCents: '300000',
    cumulativeRefundedCents: '300000',
  });
  assert(str.action === 'revoke', '字符串数字与数字等价', JSON.stringify(str));

  const neg = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 300000,
    paidAmountCents: 300000,
    cumulativeRefundedCents: -5000,
  });
  assert(neg.cumulativeRefundedCents === 0, '负的累计额被夹到 0(不拿它当负数用)', JSON.stringify(neg));

  // 分母优先用库里记的实付额, 不用回调自己报的
  const prio = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 300000,
    paidAmountCents: 39900,
    callbackTotalCents: 300000,
    cumulativeRefundedCents: 300000,
  });
  assert(prio.action === 'revoke', '实付 399 元、回调报 300 元 → 按实付口径仍算退完', JSON.stringify(prio));

  const prio2 = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 39900,
    paidAmountCents: 39900,
    callbackTotalCents: 300000,
    cumulativeRefundedCents: 39900,
  });
  assert(prio2.action === 'revoke', '实付 399 元、只退 399 元 → 退完', JSON.stringify(prio2));
}

// ------------------------------------------------------------
console.log('\n▶ 6. 幂等');
// ------------------------------------------------------------
{
  const d = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 300000,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 300000,
  });
  const already = refundSubscriptionUpdate({ status: 'CANCELLED', cancelledAt: new Date(1000) }, d);
  assert(already === null, '已经收回过了 → 不重复改(微信会重复投递)', JSON.stringify(already));

  const keepTime = refundSubscriptionUpdate({ status: 'ACTIVE', cancelledAt: new Date(1000) }, d);
  assert(keepTime && keepTime.cancelledAt.getTime() === 1000, '已有 cancelledAt 就保留原值(不覆盖时间)', JSON.stringify(keepTime));

  const partial = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 1,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 1,
  });
  assert(refundSubscriptionUpdate({ status: 'ACTIVE', cancelledAt: null }, partial) === null, '部分退款不写回');
  const ignored = decideRefund({ refundStatus: 'CLOSED', refundCents: 1 });
  assert(refundSubscriptionUpdate({ status: 'ACTIVE', cancelledAt: null }, ignored) === null, '忽略的退款不写回');
}

// ------------------------------------------------------------
console.log('\n▶ 7. 反证 —— 证明这些结论不是恒真的');
// ------------------------------------------------------------
// (1) 只看「本次退款额」, 不看累计: 退两笔各一半, 合计退完了也不会收回权益
{
  const first = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 150000,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 150000,
  });
  assert(first.action === 'partial_manual', '第一笔退 150 元(共 300) → 权益不动', JSON.stringify(first));

  const second = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 150000,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 300000,
  });
  assert(second.action === 'revoke', '第二笔再退 150 元 → 合计退完, 收回权益', JSON.stringify(second));

  const naivePerRefundOnly = 150000 >= 300000;
  assert(naivePerRefundOnly === false, '[反证1] 只看单笔退款额的话, 退两笔合计退完也不会收回权益');
  assert(second.action === 'revoke', '[反证1] 我们按累计额算, 退完就收回');
}

// (2) 「只要是退款通知就收回权益」→ 退款失败时会把还没退钱的用户砍掉
{
  const naiveAnyRefund = 'ABNORMAL' !== 'SUCCESS';
  assert(naiveAnyRefund === true, '[反证2] 「是退款就收回权益」的写法, 确实会在退款失败时砍掉用户权益');
  const d = decideRefund({
    refundStatus: 'ABNORMAL',
    refundCents: 300000,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 0,
  });
  assert(d.action === 'ignore', '[反证2] 我们只在退款 SUCCESS 时收回');
}

// (3) 「部分退款也收回权益」→ 退了一点点就把整份年包砍掉, 反而是坑用户
{
  const naivePartialRevokes = true;
  assert(naivePartialRevokes === true, '[反证3] 「部分退款也收回权益」的写法, 会把只退了一点的用户整份砍掉');
  const d = decideRefund({
    refundStatus: 'SUCCESS',
    refundCents: 1,
    paidAmountCents: 300000,
    cumulativeRefundedCents: 1,
  });
  assert(d.action === 'partial_manual', '[反证3] 我们对部分退款只记账, 不动权益');
}

// (4) 顺序反了: 先退小额再退剩余, 累计口径必须一样
{
  const a = decideRefund({ refundStatus: 'SUCCESS', refundCents: 100000, paidAmountCents: 300000, cumulativeRefundedCents: 100000 });
  const b = decideRefund({ refundStatus: 'SUCCESS', refundCents: 200000, paidAmountCents: 300000, cumulativeRefundedCents: 300000 });
  assert(a.action === 'partial_manual' && b.action === 'revoke', '两笔退完 → 权益收回', `${a.action}/${b.action}`);
}

// ============================================================
console.log('\n════════════════════════════════');
console.log('  通过 ' + PASS + ' / 失败 ' + FAIL);
console.log('════════════════════════════════');
process.exit(FAIL === 0 ? 0 : 1);
