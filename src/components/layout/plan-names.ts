/**
 * 套餐 code → 显示名映射 (全局共用)
 * 2026-10-09 套餐体系: TRIAL / TRIAL_99 / ANNUAL_3000 / ANNUAL_5000
 *
 * ⚠ 2026-12-09 第三十八版: TRIAL_99 显示名与 plans.ts 的 Plan.name 对齐
 *   ('399 元深度体验包'), 两处叫法不一致会让用户以为买的是两个东西。
 * ⚠ 内部 code 沿用 ANNUAL_3000 / ANNUAL_5000 不改, 但**实价**是 2980 / 4980
 *   —— 显示名里不写金额, 避免再出现「名字里的 3000 与实价 2980 不一致」。
 */
export const PLAN_DISPLAY_NAMES: Record<string, string> = {
  TRIAL: '免费试用',
  TRIAL_99: '399 元深度体验包',
  ANNUAL_3000: '标准年包',
  ANNUAL_5000: '专业年包',
};