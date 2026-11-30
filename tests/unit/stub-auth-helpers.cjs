// 假鉴权 —— 只给 SSR 渲染测试用(本机没有 PostgreSQL, 也拿不到会话)。
//
// 页面里调的是 requireUser() / hasModuleAccess(), 这里直接给固定结果,
// 让服务端组件能渲染出首屏 HTML。
module.exports = {
  requireUser: async () =>
    global.__FAKE_USER__ || {
      id: 'u_test',
      name: '测试用户',
      email: 'test@example.com',
      role: 'USER',
      companyName: '测试小微企业',
    },
  hasModuleAccess: async () => true,
  requireAdmin: async () =>
    global.__FAKE_USER__ || {
      id: 'u_test',
      name: '测试用户',
      email: 'test@example.com',
      role: 'SUPER_ADMIN',
      companyName: '测试小微企业',
    },
};
