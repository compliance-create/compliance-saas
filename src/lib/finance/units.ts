// =====================================================
// 财务模型 · 金额单位 (2026-11-15)
// =====================================================
// 为什么要单独一个模块:
//   单位换算有三处要用 —— 展示层(components)、服务端(API 把审核报告的「分」
//   换算成模型单位)、导出层(lib/finance/export)。三处各写一份必然漂移:
//   2026-11-15 上午就因为展示层把「万元 ÷ 1e4」当成换算, 把 3400 万元显示成
//   0.34 万元(差 1 万倍)。**单位口径只有这一份**。
//
// 口径(不可动摇):
//   **库里/引擎里的数 = 用户按模型单位录入的原值**
//   (录入表写明「金额按『万元』录入」, Excel 导入也「原始数值保持不变」)
//   所以:
//     元   → 原值就是元,  展示 1
//     万元 → 原值就是万元, 展示 1  (不换算!)
//     亿元 → 原值就是亿元, 展示 1  (不换算!)
//   唯一需要「折成元再缩写」的是图表刻度(formatAxisAmount), 那是**展示**,
//   不是数据口径。跨系统换算(比如审核报告用「分」)才用 toYuan / fromYuan。
// =====================================================

export const FINANCE_UNITS = ['元', '万元', '亿元'] as const;
export type FinanceUnit = (typeof FINANCE_UNITS)[number];

/** 单位 → 相对「元」的倍数 */
const UNIT_SCALE: Record<string, number> = {
  元: 1,
  万元: 1e4,
  亿元: 1e8,
};

/** 单位 → 相对「元」的倍数(非法单位按 1 算, 跟旧行为一致) */
export function unitScale(unit: string): number {
  return UNIT_SCALE[unit] ?? 1;
}

/**
 * 模型单位下的数值 → 展示用数值
 *
 * ⚠ **不做换算**(2026-11-15 修掉的 bug: 以前是 `value / unitScale(unit)`,
 *   把「3400 万元」显示成「0.34 万元」—— 差 1 万倍, 导出的 Excel 也会带着
 *   这个错数字交给客户)。
 *
 * @param _unit 保留参数是为了让调用方显式表达「这个值是哪个单位下的」。
 */
export function toDisplayValue(
  value: number | null | undefined,
  _unit: string,
): number | null {
  if (value == null || typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return value;
}

/** 模型单位下的数值 → 元(跨系统换算用, 比如审核报告的「分」→ 元) */
export function toYuan(value: number, unit: string): number {
  if (!Number.isFinite(value)) return 0;
  return value * unitScale(unit);
}

/** 元 → 模型单位下的数值 */
export function fromYuan(yuan: number, unit: string): number {
  if (!Number.isFinite(yuan)) return 0;
  return yuan / unitScale(unit);
}

/** 分 → 元 */
export function centsToYuan(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return cents / 100;
}

/** 元 → 分 */
export function yuanToCents(yuan: number): number {
  if (!Number.isFinite(yuan)) return 0;
  return Math.round(yuan * 100);
}

/**
 * 审核报告的「分」→ 模型单位下的数值
 *
 * 审核引擎算出来的年化影响是**分**(impactCents), 财务模型要的是**模型单位**。
 * 这是唯一一处「分 → 模型单位」的换算, 只此一处:
 *   分 → 元 → 除以单位系数
 */
export function centsToModelUnit(cents: number, unit: string): number {
  return fromYuan(centsToYuan(cents), unit);
}
