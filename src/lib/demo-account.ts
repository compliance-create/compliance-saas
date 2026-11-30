// =====================================================
// demo 账号策略 (2026-11-19, 低风险 #16)
// =====================================================
// 背景:
//   报告里的一条低风险缺口是「demo 明文密码在首次 seed 时打印进部署日志;
//   demo 账号持最高档权限」。
//
//   这两件事要分开看, 危害完全不同:
//   ① 明文密码进日志 —— **日志会被 PM2 落盘、被运维看到、被备份带走**,
//      一旦日志外泄, demo 账号就是公开的。这是**必须彻底修掉**的。
//   ② demo 账号持最高档 —— 这是「影响放大器」, 不是漏洞本身。
//      demo 账号是这类产品的固有形态: 销售演示、线上验收脚本、渠道体验都靠它。
//      直接降档会让**线上验收跑批挂掉**(验收脚本登录 demo 账号跑行业方法论量化,
//      量化是专业年包专属), 也让演示看不到最核心的能力 —— 那不是整改, 是砸功能。
//
//   所以这里的取舍是:
//   - ① 彻底修: 明文密码**永不进日志**, 只落到一个 0600 的文件里。
//   - ② 可一键收敛: 档位与有效期由 env 决定, 运营改一行 .env 重跑 seed 就生效,
//     不需要改代码、不需要改部署流程。默认值保持现状是为了不打断验收与演示,
//     但**风险从此可见、可控**。
//
// 纯函数模块: 不依赖数据库, 可脱离数据库实跑验证。
// =====================================================

/** demo 账号允许的套餐档位(与 src/lib/plans.ts 的 PlanCode 一致, 但这里独立定义避免耦合) */
export const DEMO_PLAN_CODES = ['TRIAL', 'TRIAL_99', 'ANNUAL_3000', 'ANNUAL_5000'] as const;

export type DemoPlanCode = (typeof DEMO_PLAN_CODES)[number];

/** demo 账号默认套餐 */
export const DEFAULT_DEMO_PLAN: DemoPlanCode = 'ANNUAL_5000';
/** demo 账号默认有效期(天) */
export const DEFAULT_DEMO_DAYS = 365;
/** 有效期上限(天) —— 超过一年没有意义, 防止 env 写错导致永久订阅 */
export const MAX_DEMO_DAYS = 365;

/**
 * 解析 demo 套餐档位。
 *
 * ⚠ 非法值**不静默回退到默认值**, 而是回退到默认值但同时**可以被调用方发现** ——
 *   这里返回结构里带 `raw`, 由 seed 负责在日志里提示「写错了」,
 *   免得运营以为自己设了 3000 档, 实际还是 5000 档。
 */
export function parseDemoPlanCode(raw: string | null | undefined): {
  planCode: DemoPlanCode;
  raw: string | null;
  valid: boolean;
} {
  const s = String(raw ?? '').trim();
  if (!s) return { planCode: DEFAULT_DEMO_PLAN, raw: null, valid: true };
  const upper = s.toUpperCase();
  const hit = DEMO_PLAN_CODES.find((c) => c === upper);
  if (hit) return { planCode: hit, raw: s, valid: true };
  return { planCode: DEFAULT_DEMO_PLAN, raw: s, valid: false };
}

/**
 * 解析 demo 订阅有效期(天)。
 *
 * ⚠ 与档位不同: 这里非法值**直接回退到默认值**, 不报错。
 *   有效期写错的后果只是"演示账号到期早了一点", 不值得让 seed 失败。
 */
export function parseDemoDays(raw: string | null | undefined): number {
  const n = Number(String(raw ?? '').trim());
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_DEMO_DAYS;
  const v = Math.floor(n);
  return v > MAX_DEMO_DAYS ? MAX_DEMO_DAYS : v;
}

/**
 * demo 账号的密码处置策略(供 seed 与测试共用)。
 *
 * ⚠ allowPrintPlaintext 必须永远是 false:
 *   seed 的输出会被 PM2 落盘到 logs/*.log, 而日志会被备份带走、会被运维看到。
 *   明文密码进日志 = 密码公开。这条规则要**能被测试断言**, 不能只靠 code review 盯着。
 *
 * ⚠ createWithoutPassword 必须永远是 false:
 *   创建一个密码拿不到的账号没有意义 —— 只会留一个谁也登不进去的壳,
 *   同时还让人误以为 demo 账号可用。
 */
export const DEMO_PASSWORD_POLICY = {
  /** 明文密码允许出现在 stdout / 日志里吗 */
  allowPrintPlaintext: false,
  /** 没配密码时是否也创建 demo 账号 */
  createWithoutPassword: false,
} as const;
