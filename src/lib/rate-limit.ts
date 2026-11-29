// =====================================================
// IP 频率限制 (2026-11-08, 问题 #5)
// =====================================================
// 目的: 挡住暴力注册 / 密码爆破 / 撞库 / 接口刷量。
//
// 为什么用数据库而不是内存 Map:
//   生产是 PM2 cluster (instances: 'max'), 每个 worker 各有一份内存。
//   内存计数会被放大 N 倍 —— 限流形同虚设。所以计数器必须落在数据库。
//
// 为什么不用 Redis:
//   单机轻量服务器, 不想为一个小站引入新中间件, 还要运维它。
//   PostgreSQL 的 UPSERT 足以做固定窗口计数, 且零新增基础设施。
//
// 固定窗口 (Fixed Window) 算法:
//   每个 key 记一条记录, 含窗口起始时间与计数。
//   窗口过期后计数归零重开。
//
// 清理: 过期记录由 instrumentation 的定时任务批量删除, 避免表膨胀。
// =====================================================
import { prisma } from './prisma';

/** 限流规则 */
export type LimitRule = {
  /** 窗口内允许的最大次数 */
  max: number;
  /** 窗口长度(秒) */
  windowSeconds: number;
  /** 触发限流时返回给用户的中文提示 */
  message: string;
};

export type RateLimitResult =
  | { ok: true; remaining: number; limit: number }
  | { ok: false; remaining: 0; limit: number; retryAfter: number; message: string };

/**
 * 从请求里取客户端 IP
 *
 * nginx 配了 proxy_set_header X-Real-IP $remote_addr,
 * 所以优先用 X-Real-IP; 其次 X-Forwarded-For 的第一段; 最后兜底 'unknown'。
 */
export function getClientIp(req: Request): string {
  const real = req.headers.get('x-real-ip');
  if (real) return real.trim();
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown';
}

/** 取当前时间桶 (固定窗口的起点) */
function windowStart(now: number, windowMs: number): number {
  return Math.floor(now / windowMs) * windowMs;
}

/**
 * 消耗一次配额, 返回是否放行
 * @param key 限流键 (通常是 `${scope}:${ip}`)
 */
export async function checkRateLimit(
  key: string,
  rule: LimitRule,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = rule.windowSeconds * 1000;
  const start = new Date(windowStart(now, windowMs));
  const startMs = start.getTime();
  const endMs = startMs + windowMs;

  // 原子 UPSERT: 同一 key 并发时只会有一条记录, 计数由数据库累加
  const row = await prisma.rateLimit.upsert({
    where: { key },
    create: { key, windowStart: start, count: 1 },
    update: { count: { increment: 1 } },
    select: { count: true, windowStart: true },
  });

  // 窗口已过 (并发下偶发) → 重置
  const rowStartMs = row.windowStart.getTime();
  if (rowStartMs < startMs) {
    await prisma.rateLimit.update({
      where: { key },
      data: { count: 1, windowStart: start },
    });
    return { ok: true, remaining: rule.max - 1, limit: rule.max };
  }

  if (row.count > rule.max) {
    return {
      ok: false,
      remaining: 0,
      limit: rule.max,
      retryAfter: Math.max(1, Math.ceil((endMs - now) / 1000)),
      message: rule.message,
    };
  }

  return { ok: true, remaining: rule.max - row.count, limit: rule.max };
}

/**
 * 失败后清零 (登录成功时用)
 * 语义: 密码猜错累计到上限才锁, 猜对了就重置计数 —— 避免用户输错几次
 * 就被自己锁住。
 */
export async function resetRateLimit(key: string): Promise<void> {
  try {
    await prisma.rateLimit.deleteMany({ where: { key } });
  } catch {
    // 清零失败不影响登录
  }
}

// =====================================================
// 各场景的限流规则
// =====================================================

/** 注册: 同一 IP 1 小时内最多 5 次 */
export const REGISTER_RULE: LimitRule = {
  max: 5,
  windowSeconds: 3600,
  message: '注册过于频繁, 请 1 小时后再试。',
};

/** 登录失败: 同一 IP 15 分钟内最多 10 次 */
export const LOGIN_FAIL_RULE: LimitRule = {
  max: 10,
  windowSeconds: 900,
  message: '登录失败次数过多, 请 15 分钟后再试。',
};

/** 通用 API 写操作: 同一 IP 1 分钟内最多 60 次 */
export const API_WRITE_RULE: LimitRule = {
  max: 60,
  windowSeconds: 60,
  message: '请求过于频繁, 请稍后再试。',
};

/** 验证码接口: 同一 IP 1 分钟内最多 20 次 */
export const CAPTCHA_RULE: LimitRule = {
  max: 20,
  windowSeconds: 60,
  message: '验证码获取过于频繁, 请稍后再试。',
};

/**
 * 埋点上报: 同一 IP 1 分钟内最多 600 次 (2026-11-14)
 *
 * 为什么单独一条规则, 不共用 API_WRITE_RULE:
 *   业务写接口 60 次/分钟, 而一次页面浏览就会打 1~3 个埋点
 *   (页面浏览 + 模块入口 + CTA)。共用配额的话,
 *   用户正常用站就会把业务接口的限流提前触发 —— 埋点反噬主流程。
 */
export const TRACK_RULE: LimitRule = {
  max: 600,
  windowSeconds: 60,
  message: '上报过于频繁, 已忽略。',
};

/**
 * 清理过期的限流记录 (由定时任务调用)
 * 保留最近 2 小时的记录, 够覆盖所有还在用的窗口。
 */
export async function pruneRateLimits(): Promise<number> {
  const cutoff = new Date(Date.now() - 2 * 3600 * 1000);
  const res = await prisma.rateLimit.deleteMany({ where: { windowStart: { lt: cutoff } } });
  return res.count;
}
