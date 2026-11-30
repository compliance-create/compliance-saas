// 假 prisma —— 只给 SSR 渲染测试用(本机没有 PostgreSQL)。
//
// 测试文件把数据通过 global.__TRACK_ROWS__ / global.__MODULE_ROWS__ 注入,
// 并用 global.__PRISMA_CALLS__ 回收调用参数(用来断言「查了库、查的哪张表」)。
module.exports = {
  prisma: {
    trackEvent: {
      findMany: async (args) => {
        global.__PRISMA_CALLS__ = global.__PRISMA_CALLS__ || [];
        global.__PRISMA_CALLS__.push(args);
        return global.__TRACK_ROWS__ || [];
      },
    },
    // 「合规模块」页要拿模块清单(含 _count.items)
    // ⚠ 这里要按真实 Prisma 语义过滤 where.slug.notIn ——
    //   页面靠这个条件把财务模型排除在合规模块之外, 打桩不实现的话,
    //   页面就算漏了过滤, 测试也发现不了。
    module: {
      findMany: async (args) => {
        global.__PRISMA_CALLS__ = global.__PRISMA_CALLS__ || [];
        global.__PRISMA_CALLS__.push(args);
        let rows = global.__MODULE_ROWS__ || [];
        const notIn =
          args && args.where && args.where.slug && args.where.slug.notIn;
        if (Array.isArray(notIn)) {
          rows = rows.filter((r) => notIn.indexOf(r.slug) === -1);
        }
        return rows;
      },
    },
  },
};
