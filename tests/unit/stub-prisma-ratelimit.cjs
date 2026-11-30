// =====================================================
// 假 prisma.rateLimit —— 只替掉「计数器的存储」, 限流逻辑本身是真的
// =====================================================
// ⚠ 为什么要打桩:
//   本机没有 PostgreSQL, 而 checkRateLimit 把计数落在 RateLimit 表里。
//   这里只替掉**存储层**(upsert/update/deleteMany 三个方法),
//   被测对象 —— 窗口计算、超限判断、retryAfter 计算 —— 全部是真实实现。
//   这是「mock 存储」, 不是「mock 被测对象」。
//
// 语义必须与 Prisma 的 upsert 一致:
//   - key 不存在 → create(count=1, windowStart=create.windowStart)
//   - key 已存在 → update(count += 1), 返回原 windowStart
//
// ⚠ 还要模拟真实库里「并发下偶发窗口已过」的情况:
//   upsert 返回的 windowStart 若是**旧窗口**的, checkRateLimit 会调 update 重置。
//   所以这里保留 store 里真实的 windowStart, 由 checkRateLimit 自己判断。
const store = new Map();

/** 让下一次 upsert 返回一个「旧窗口」的行(用来触发窗口重置分支) */
let forceStaleWindow = false;

module.exports = {
  prisma: {
    rateLimit: {
      upsert: async ({ where, create, update }) => {
        // 模拟限流表故障(数据库抖动 / 表被误删)
        if (module.exports.__throw) throw module.exports.__throw;
        const key = where.key;
        const cur = store.get(key);
        if (!cur) {
          const row = {
            key: create.key,
            windowStart: new Date(create.windowStart.getTime ? create.windowStart.getTime() : create.windowStart),
            count: 1,
          };
          store.set(key, row);
          return { count: row.count, windowStart: row.windowStart };
        }
        // 命中已有 key → count 自增(与 update: { count: { increment: 1 } } 一致)
        cur.count += update && update.count && update.count.increment ? update.count.increment : 1;
        if (forceStaleWindow) {
          // 模拟「这条记录是上一个窗口的」—— checkRateLimit 应该把它重置
          cur.windowStart = new Date(cur.windowStart.getTime() - 10 * 60 * 1000);
          forceStaleWindow = false;
        }
        return { count: cur.count, windowStart: cur.windowStart };
      },
      update: async ({ where, data }) => {
        const key = where.key;
        const cur = store.get(key);
        if (!cur) return { count: 0, windowStart: new Date() };
        if (data && typeof data.count === 'number') cur.count = data.count;
        if (data && data.windowStart) {
          cur.windowStart = new Date(
            data.windowStart.getTime ? data.windowStart.getTime() : data.windowStart,
          );
        }
        return { count: cur.count, windowStart: cur.windowStart };
      },
      deleteMany: async ({ where }) => {
        const key = where && where.key;
        if (!key) return { count: store.size };
        if (store.has(key)) {
          store.delete(key);
          return { count: 1 };
        }
        return { count: 0 };
      },
    },
  },
  // ---- 测试用辅助 ----
  __store: store,
  __reset: () => store.clear(),
  __forceStaleWindow: () => {
    forceStaleWindow = true;
  },
  __throw: null, // 设成 Error 实例时, upsert 会抛(模拟限流表故障)
};
