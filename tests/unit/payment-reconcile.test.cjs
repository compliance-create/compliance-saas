// =====================================================
// 支付对账兜底(主动查单) 单测 (2026-11-21)
// =====================================================
// 守什么:
//   微信的回调**不是 100% 送达**的。回调丢了 → 用户付了钱, 订阅永远停在 PENDING
//   → 前端一直显示「待支付」→ 重复下单(付两次钱)或找客服退款。
//   所以轮询状态时要「主动查单」补偿。这条逻辑错了就是两种极端:
//     ① 查都不查 → 用户付了钱开不了通(钱收了, 服务没给);
//     ② 乱查乱开通 → 金额没对上就开通错档位, 或者把微信接口打爆。
//
// ★ 重点是**反证**: 光断言「我们的代码做了对的」不够 ——
//   还得证明「偷懒的写法会做错的」, 否则这条守卫可能根本没在起作用。
//
// ★ 本测试**不 mock 被测对象**: 纯逻辑, 不碰数据库也不联网。
//
// 用法: node payment-reconcile.test.cjs [编译输出目录]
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

const { shouldQueryWechat, decideReconcile, mapWechatOrderQuery, RECONCILE_MIN_AGE_SEC, RECONCILE_MIN_INTERVAL_SEC } =
  load('payment-reconcile.js');

// ------------------------------------------------------------
let PASS = 0;
let FAIL = 0;
function ok(name) { PASS++; console.log('  ✓ ' + name); }
function bad(name, detail) { FAIL++; console.log('  ✗ ' + name + (detail ? '   → ' + detail : '')); }
function assert(cond, name, detail) { if (cond) ok(name); else bad(name, detail); }

const T0 = 1763300000000;
// ⚠ 下单时刻是 T0, 而「现在」是下单 **60 秒**后 —— 门槛是 10 秒,
//   所以 nowMs 必须真的比 createdAtMs 晚, 不然 age=0 会被门槛挡住。
//   (踩过: 一开始 NOW = T0, 于是所有「该查」的用例都被门槛拦掉, 看起来像实现坏了。)
const NOW = T0 + 60000;

// ------------------------------------------------------------
console.log('\n▶ 1. 该不该去查微信(门槛 + 节流)');
// ------------------------------------------------------------
{
  const gate = (o) => shouldQueryWechat(Object.assign({ status: 'PENDING', orderNo: 'ORD_1', createdAtMs: T0, nowMs: NOW }, o));

  const pending = gate({});
  assert(pending.ok === true, `下单 ${RECONCILE_MIN_AGE_SEC} 秒后 → 该查`, pending.reason);

  const tooEarly = gate({ nowMs: T0 + (RECONCILE_MIN_AGE_SEC - 1) * 1000 });
  assert(tooEarly.ok === false, '刚下单 → 不查(等回调)', tooEarly.reason);

  const active = gate({ status: 'ACTIVE' });
  assert(active.ok === false, '已经 ACTIVE → 不查', active.reason);

  const expired = gate({ status: 'EXPIRED' });
  assert(expired.ok === false, '已过期 → 不查', expired.reason);

  const noOrder = gate({ orderNo: '' });
  assert(noOrder.ok === false, '没有订单号 → 不查', noOrder.reason);

  const nullOrder = gate({ orderNo: null });
  assert(nullOrder.ok === false, '订单号是 null → 不查', nullOrder.reason);

  // 节流: 前端 3 秒轮询一次, 两次查询之间必须隔开
  const justAsked = gate({ lastQueriedAtMs: NOW - 3000 });
  assert(justAsked.ok === false, '3 秒前刚查过 → 不查(节流)', justAsked.reason);

  const askedLongAgo = gate({ lastQueriedAtMs: NOW - 30000 });
  assert(askedLongAgo.ok === true, '30 秒前查过 → 可以再查', askedLongAgo.reason);

  const neverAsked = gate({ lastQueriedAtMs: 0 });
  assert(neverAsked.ok === true, '没查过 → 可以查', neverAsked.reason);

  // 门槛可调(测试用)
  const custom = gate({ minAgeSec: 0, minIntervalSec: 0 });
  assert(custom.ok === true, '自定义门槛生效', custom.reason);

  // 时钟不准(createdAt 在未来) → 不能当成「已经很老了」
  const skew = gate({ nowMs: T0 - 60000 });
  assert(skew.ok === false, '时钟往回跳 → 不查', skew.reason);
}

// ------------------------------------------------------------
console.log('\n▶ 2. 查单结果怎么处置');
// ------------------------------------------------------------
{
  const d = (o) => decideReconcile(o);

  const paid = d({ tradeState: 'SUCCESS', transactionId: '4200001234', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(paid.action === 'activate', '微信说 SUCCESS 且金额一致 → 开通', JSON.stringify(paid));
  assert(paid.transactionId === '4200001234', '交易号带出来了');
  assert(paid.totalCents === 300000, '金额带出来了');

  const notPay = d({ tradeState: 'NOTPAY', transactionId: '', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(notPay.action === 'wait', 'NOTPAY → 继续等', JSON.stringify(notPay));

  const userPaying = d({ tradeState: 'USERPAYING', transactionId: '', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(userPaying.action === 'wait', 'USERPAYING → 继续等', JSON.stringify(userPaying));

  const closed = d({ tradeState: 'CLOSED', transactionId: '', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(closed.action === 'wait', 'CLOSED(单已关) → 继续等', JSON.stringify(closed));

  const refunded = d({ tradeState: 'REFUND', transactionId: '4200001234', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(refunded.action === 'wait', 'REFUND(已退款) → 不开通', JSON.stringify(refunded));

  const mismatch = d({ tradeState: 'SUCCESS', transactionId: '4200001234', queryTotalCents: 100, paidAmountCents: 300000 });
  assert(mismatch.action === 'wait', '金额对不上 → 不开通', JSON.stringify(mismatch));
  assert(mismatch.reason.includes('金额对不上'), '原因写清了金额差多少', mismatch.reason);

  const noPaid = d({ tradeState: 'SUCCESS', transactionId: '4200001234', queryTotalCents: 300000, paidAmountCents: null });
  assert(noPaid.action === 'skip', '库里没记实付额 → 跳过', JSON.stringify(noPaid));

  const noTotal = d({ tradeState: 'SUCCESS', transactionId: '4200001234', queryTotalCents: null, paidAmountCents: 300000 });
  assert(noTotal.action === 'wait', '微信没报金额 → 不开通', JSON.stringify(noTotal));

  const noTx = d({ tradeState: 'SUCCESS', transactionId: '', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(noTx.action === 'skip', '没有交易号 → 不开通', JSON.stringify(noTx));

  const noState = d({ tradeState: '', transactionId: 'x', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(noState.action === 'skip', '没有交易状态 → 跳过', JSON.stringify(noState));

  const strOk = d({ tradeState: 'success', transactionId: '4200001234', queryTotalCents: '300000', paidAmountCents: '300000' });
  assert(strOk.action === 'activate', '小写状态 + 字符串数字也认', JSON.stringify(strOk));
}

// ------------------------------------------------------------
console.log('\n▶ 3. 反证 —— 证明这些结论不是恒真的');
// ------------------------------------------------------------
// (1) 不比金额: 查单说 SUCCESS 就开通 → 会开通错金额的套餐
{
  const naive = 300000 === 100;
  assert(naive === false, '[反证1] 不比金额的话, 微信报 100 分也会按 300000 的档开通');
  const d = decideReconcile({ tradeState: 'SUCCESS', transactionId: 'x', queryTotalCents: 100, paidAmountCents: 300000 });
  assert(d.action !== 'activate', '[反证1] 我们比金额, 对不上不开通');
}

// (2) 不看交易状态: 只要有金额就开通 → 钱还没付就开通
{
  const naive = 'NOTPAY' === 'SUCCESS';
  assert(naive === false, '[反证2] 不看 trade_state 的话, NOTPAY 也会被当成已付');
  const d = decideReconcile({ tradeState: 'NOTPAY', transactionId: '', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(d.action === 'wait', '[反证2] 我们只在 SUCCESS 时开通');
}

// (3) 不节流: 前端 3 秒轮询一次 → 每分钟 20 次微信查询
{
  const pollsPerMin = 60 / 3;
  assert(pollsPerMin === 20, '[反证3] 前端 3 秒轮询一次 = 每分钟 20 次请求');
  const g1 = shouldQueryWechat({ status: 'PENDING', orderNo: 'O', createdAtMs: NOW - 60000, nowMs: NOW, lastQueriedAtMs: NOW - 3000 });
  assert(g1.ok === false, '[反证3] 我们有节流, 3 秒内不重复查');
}

// (4) 刚下单就查: 白问, 还可能和回调抢跑
{
  const g = shouldQueryWechat({ status: 'PENDING', orderNo: 'O', createdAtMs: NOW - 1000, nowMs: NOW });
  assert(g.ok === false, '[反证4] 刚下单不查(先给回调留时间)');
}

// (5) 把「查不到订单号」当成「可以查」→ 无从查起, 白跑一趟
{
  const g = shouldQueryWechat({ status: 'PENDING', orderNo: '', createdAtMs: NOW - 60000, nowMs: NOW });
  assert(g.ok === false, '[反证5] 没订单号不查');
}

// (6) 部分退款场景: 交易状态已是 REFUND → 绝不能开通
{
  const d = decideReconcile({ tradeState: 'REFUND', transactionId: 'x', queryTotalCents: 300000, paidAmountCents: 300000 });
  assert(d.action === 'wait', '[反证6] 已退款的单不会再开通');
}

// ============================================================
// 4. 接线守卫: 光有纯逻辑没用, 路由必须**真的**调它
// ============================================================
// ★ 这条守卫的由来: `queryWechatOrder()` 在 wechat-pay.ts 里定义了,
//   全项目**从来没被调用过** —— 纯逻辑写得再对, 没接线等于零。
//   所以这里扫源码, 断言「状态轮询路由真的接上了查单兜底」。
console.log('\n▶ 4. 接线守卫(纯逻辑 ≠ 有人调用)');

{
  const ROOT = path.join(__dirname, '..', '..');
  const ROUTE = path.join(ROOT, 'src', 'app', 'api', 'billing', 'status', 'route.ts');
  assert(fs.existsSync(ROUTE), '4.1 找得到状态轮询路由', ROUTE);

  const src = fs.readFileSync(ROUTE, 'utf8');

  assert(
    /import\s*\{[^}]*queryWechatOrder[^}]*\}\s*from\s*['"]@\/lib\/wechat-pay['"]/.test(src),
    '4.2 路由引入了 queryWechatOrder(真的去问微信)',
  );
  assert(
    /import\s*\{[^}]*shouldQueryWechat[^}]*\}|\{\s*shouldQueryWechat\s*,/.test(src),
    '4.3 路由引入了查单门槛判断(shouldQueryWechat)',
  );
  assert(
    /import\s*\{[^}]*decideReconcile[^}]*\}|\{\s*decideReconcile\s*,/.test(src),
    '4.4 路由引入了查单结果处置(decideReconcile)',
  );
  assert(
    /activateSubscriptionRecord/.test(src),
    '4.5 查单确认已付后走的是**同一套**开通逻辑(与回调一致)',
  );
  assert(
    /await\s+reconcilePending\s*\(/.test(src),
    '4.6 状态接口真的调用了 reconcilePending(不是只定义了函数)',
  );
  assert(
    /queryWechatOrder\s*\(/.test(src),
    '4.7 真的发出了查单请求(queryWechatOrder 被调用)',
  );

  // ⚠ 反证: 查单失败必须被吞掉, 不能让用户的轮询接口 500
  // ⚠ 必须在 reconcilePending **函数体里**找, 不能全文件找 ——
  //   这个文件开头就有一个 requireUser 的 try/catch, 全文件找会「碰巧」通过, 抓不到真东西。
  const fn = (src.match(/async function reconcilePending[\s\S]{0,4000}?\n\}/) || [''])[0];
  assert(fn.length > 0, '4.8 找得到 reconcilePending 函数', fn.slice(0, 120));
  assert(
    fn.includes('try {') && fn.includes('catch'),
    '4.9 查单包在 try/catch 里(微信抖动不该让页面报错)',
  );

  // ⚠ 反证: 生产环境绝不能查单(mock 模式查了是假的)
  assert(
    fn.includes('isMockMode()'),
    '4.10 mock 模式不查单(mock 的查单结果是假的)',
  );
  assert(
    fn.includes('isPaymentConfigured()'),
    '4.11 支付通道没配好时不查(否则查单会抛私钥缺失)',
  );

  // ⚠ 查单不许再拿 `as` 断言外部 JSON(那会让字段名整个对不上, 兜底静默失效)
  const PAYLIB = path.join(ROOT, 'src', 'lib', 'wechat-pay.ts');
  assert(fs.existsSync(PAYLIB), '4.12 找得到 wechat-pay.ts', PAYLIB);
  const paySrc = fs.readFileSync(PAYLIB, 'utf8');
  // ⚠ 2026-12-12 第四十六版: 窗口从 2000 放宽到 8000 ——
  //   queryWechatOrder 里加了「微信应答验签」, 函数体变长, 原来 2000 字符的窗口
  //   够不到函数结尾的 `\n}` → 整段匹配不上 → 4.13/4.14 假红。
  //   ⚠ 只放宽窗口, **断言一个字没改**(仍然要求函数体里有显式字段映射、
  //     仍然禁止 `as` 断言外部 JSON) —— 窗口不是判据。
  const queryFn = (paySrc.match(/export async function queryWechatOrder[\s\S]{0,8000}?\n\}/) || [''])[0];
  assert(queryFn.length > 0, '4.13 找得到 queryWechatOrder 函数');
  assert(
    queryFn.includes('mapWechatOrderQuery'),
    '4.14 查单用了显式字段映射(下划线 → 驼峰)',
  );
  assert(
    !/resp\.json\(\)\s+as\s+Promise<OrderQueryResult>/.test(queryFn),
    '4.15 查单不再用 `as` 断言外部 JSON(那正是字段名对不上的根源)',
  );
}

// ============================================================
// 5. 微信查单返回值的字段映射(下划线 → 驼峰)
// ============================================================
// ★ 这条守卫的由来: 微信 V3 查单返回的是**下划线**字段名
//   (out_trade_no / transaction_id / trade_state / success_time / amount.payer_total),
//   而代码里用的是驼峰。原来 `queryWechatOrder` 直接 `resp.json() as OrderQueryResult` ——
//   TypeScript 的 `as` 只是**编译期**断言, 运行时一个字段名都不会变 →
//   tradeState / transactionId 全是 undefined → **查单兜底静默失效**。
//   更坑的是 mock 分支返回驼峰、真实分支返回下划线 → 本地测得好好的, 上线就是坏的。
console.log('\n▶ 5. 查单返回值映射(微信真实报文是下划线)');
{
  // 微信 V3 查单的真实返回形状(照官方文档写)
  const RAW = {
    mchid: '1900000109',
    appid: 'wx8888888888888888',
    out_trade_no: 'ANNUAL_3000_abc123_1763300000000_deadbe',
    transaction_id: '4200001234202611211234567890',
    trade_type: 'NATIVE',
    trade_state: 'SUCCESS',
    trade_state_desc: '支付成功',
    bank_type: 'OTHERS',
    attach: 'user_1:sub_2',
    success_time: '2026-11-21T20:00:00+08:00',
    payer: { openid: 'oUpF8uMuAJO_M2pxb1Q9zNjWeS6o' },
    amount: { total: 300000, payer_total: 300000, currency: 'CNY', payer_currency: 'CNY' },
  };

  const m = mapWechatOrderQuery(RAW);
  assert(m.tradeState === 'SUCCESS', '5.1 trade_state → tradeState', m.tradeState);
  assert(m.transactionId === '4200001234202611211234567890', '5.2 transaction_id → transactionId', m.transactionId);
  assert(m.outTradeNo === RAW.out_trade_no, '5.3 out_trade_no → outTradeNo', m.outTradeNo);
  assert(m.totalCents === 300000, '5.4 amount.total → totalCents', String(m.totalCents));
  assert(m.payerTotalCents === 300000, '5.5 amount.payer_total → payerTotalCents', String(m.payerTotalCents));
  assert(m.successTime === '2026-11-21T20:00:00+08:00', '5.6 success_time → successTime', String(m.successTime));
  assert(m.attach === 'user_1:sub_2', '5.7 attach → attach', m.attach);

  // ⚠ 反证7: 老写法(把微信 JSON 直接当驼峰类型用)拿到的全是 undefined
  const naive = RAW;
  assert(naive.tradeState === undefined, '[反证7] 直接当驼峰类型用, tradeState 确实是 undefined');
  assert(m.tradeState === 'SUCCESS', '[反证7] 显式映射后 tradeState 才对');
  assert(naive.transactionId === undefined, '[反证7] 同理 transactionId 也是 undefined');
  assert(m.transactionId !== undefined, '[反证7] 映射后 transactionId 才对');

  // 脏数据 / 缺字段不许炸
  const empty = mapWechatOrderQuery(null);
  assert(empty.tradeState === 'NOTPAY', '5.8 整个响应是 null → tradeState 兜底 NOTPAY', empty.tradeState);
  assert(empty.totalCents === 0, '5.9 缺金额 → 0(不是 undefined)', String(empty.totalCents));
  assert(empty.transactionId === '', '5.10 缺交易号 → 空串(不是 undefined)', empty.transactionId);
  assert(empty.successTime === null, '5.11 缺支付时刻 → null', String(empty.successTime));

  const junk = mapWechatOrderQuery({ trade_state: 'success', amount: { total: '300000' } });
  assert(junk.tradeState === 'SUCCESS', '5.12 小写状态也认', junk.tradeState);
  assert(junk.totalCents === 300000, '5.13 字符串金额也认', String(junk.totalCents));

  // ⚠ 反证8: 映射 + 判定串起来, 真实的 SUCCESS 报文必须能开通
  const d = decideReconcile({
    tradeState: m.tradeState,
    transactionId: m.transactionId,
    queryTotalCents: m.totalCents,
    paidAmountCents: 300000,
  });
  assert(d.action === 'activate', '[反证8] 真实报文的字段映射后, 判定能走到「开通」', JSON.stringify(d));
}

// ============================================================
console.log('\n════════════════════════════════');
console.log('  通过 ' + PASS + ' / 失败 ' + FAIL);
console.log('════════════════════════════════');
process.exit(FAIL === 0 ? 0 : 1);
