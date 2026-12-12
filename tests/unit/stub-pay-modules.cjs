// 支付守卫用的模块替身 (2026-12-12 第四十五版)
// =====================================================
// 一份文件顶三个模块, 因为它们在本守卫里要**共享同一条调用时间线**
// (global.__CALLS__), 才谈得上断言「先 assert 再埋点再下单」这种顺序:
//   · @/lib/wechat-pay          → assertPaymentReady / createWechatOrder
//   · @/lib/api-guard           → guardWrite(限流, 与本守卫无关, 直接放行)
//   · @/lib/subscription-activate→ activateSubscriptionRecord(免费路径激活)
//
// ⚠ 为什么要替掉 wechat-pay 而不是用真的:
//   真的 assertPaymentReady() 读真实 env 与证书文件 —— 本机没有商户凭据,
//   只会恒定地抛错, 测不出「通道就绪时的那条路径」。
//   这里用 global.__PAY_READY__ 开关控制两种状态, 于是两种状态都能真跑。
//
// ⚠ 判据落在**真实路由的实际行为**上(503/200、写了哪些库、记了哪些埋点),
//   不是断言这个替身自己 —— 替身只是把 IO 换掉。
// =====================================================
function record(op, args) {
  global.__CALLS__ = global.__CALLS__ || [];
  global.__CALLS__.push({ op, args });
}

module.exports = {
  // ---- @/lib/wechat-pay ----
  assertPaymentReady: () => {
    record('wechat.assertPaymentReady', {});
    if (global.__PAY_READY__ === true) return;
    throw new Error('WECHAT_PAY_NOT_CONFIGURED: 支付通道尚未开通');
  },
  createWechatOrder: async (input) => {
    record('wechat.createWechatOrder', input);
    return {
      prepayId: 'mock_prepay_guard',
      qrCode: 'weixin://wxpay/bizpayurl?pr=guard',
      payParams: {
        appId: 'wxguardappid',
        timeStamp: '1700000000',
        nonceStr: 'guardnonce',
        package: 'prepay_id=mock_prepay_guard',
        signType: 'RSA',
        paySign: '',
      },
    };
  },
  isPaymentConfigured: () => global.__PAY_READY__ === true,

  // ---- @/lib/api-guard ----
  // 限流与本守卫无关(另有守卫覆盖), 这里直接放行, 免得限流表把请求挡掉。
  guardWrite: async () => null,

  // ---- @/lib/subscription-activate ----
  activateSubscriptionRecord: async (input) => {
    record('subscription.activate', input);
    return { ok: true };
  },
};
