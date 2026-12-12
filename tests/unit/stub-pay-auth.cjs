// 支付守卫用的假 auth-helpers (2026-12-12 第四十五版)
// =====================================================
// 账单页与下单接口都要鉴权, 但本机没有会话 —— 这里给一份固定身份。
// ⚠ 只给守卫用, 不给别的测试用(别的测试的 stub 语义可能不一样)。
// =====================================================
const FAKE_USER = {
  id: 'u_pay_test',
  name: '支付守卫测试用户',
  email: 'pay-test@example.com',
  role: 'USER',
  companyName: '支付守卫测试小微企业',
};

module.exports = {
  requireUser: async () => global.__FAKE_USER__ || FAKE_USER,
  requireAdmin: async () => global.__FAKE_USER__ || FAKE_USER,
  getActiveSubscription: async () => global.__ACTIVE_SUB__ || null,
  hasModuleAccess: async () => true,
};
