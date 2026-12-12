// 支付守卫用的假 prisma (2026-12-12 第四十五版)
// =====================================================
// 为什么要有这个:
//   新的支付守卫要**真跑**账单页与下单接口, 但本机没有 PostgreSQL,
//   而且真的 PrismaClient 在构造时就会去读 schema/连库 —— 跑不起来。
//   所以这里给一份**只记调用、不碰库**的假 prisma。
//
// 记什么:
//   每次调用都往 global.__PRISMA_CALLS__ 里推一条 { op, args },
//   守卫据此断言「到底有没有建 PENDING 行」「有没有写 checkout_started」。
//   ⚠ 这不是「断言自己的函数」—— 判定落在**真实路由/页面的实际行为**上。
//
// 用法: 由 tests/unit/billing-notice.test.cjs 通过 Module._resolveFilename
//   把编译产物里的 prisma 换成本文件。
// =====================================================
function record(op, args) {
  global.__PRISMA_CALLS__ = global.__PRISMA_CALLS__ || [];
  global.__PRISMA_CALLS__.push({ op, args });
  // ⚠ 同时写进**共享调用时间线** —— 守卫要断言的不只是「有没有建行」,
  //   还有「assert → 建行 → 埋点 → 下单」这个**先后顺序**。
  //   各桩各记各的数组就没法比顺序, 必须共用一条时间线。
  global.__CALLS__ = global.__CALLS__ || [];
  global.__CALLS__.push({ op, args });
}

module.exports = {
  prisma: {
    subscription: {
      findMany: async (args) => {
        record('subscription.findMany', args);
        return global.__SUB_ROWS__ || [];
      },
      findFirst: async (args) => {
        record('subscription.findFirst', args);
        return global.__SUB_FIRST__ || null;
      },
      findUnique: async (args) => {
        record('subscription.findUnique', args);
        return global.__SUB_UNIQUE__ || null;
      },
      create: async (args) => {
        record('subscription.create', args);
        return Object.assign({ id: 'sub_test' }, (args && args.data) || {});
      },
      update: async (args) => {
        record('subscription.update', args);
        return { id: 'sub_test' };
      },
      updateMany: async (args) => {
        record('subscription.updateMany', args);
        return { count: 0 };
      },
      delete: async (args) => {
        record('subscription.delete', args);
        return { id: 'sub_test' };
      },
    },
    trackEvent: {
      create: async (args) => {
        record('trackEvent.create', args);
        return { id: 'te_test' };
      },
      findMany: async (args) => {
        record('trackEvent.findMany', args);
        return global.__TRACK_ROWS__ || [];
      },
    },
  },
};
