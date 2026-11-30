// =====================================================
// 财务模型 · 展示层格式化 (2026-11-14, 2026-11-15 修单位口径)
// =====================================================
// 引擎算出来的数就是**用户按模型单位录入的原值**(库里存的就是原值):
//   录入表写明「金额按『万元』录入」, Excel 导入也「原始数值保持不变」,
//   所以展示层**不做任何换算** —— 录 3400(万元) 就显示 3,400 万元。
//
// ⚠ 2026-11-15 修掉的 bug:
//   以前 toDisplayValue 是 `value / unitScale(unit)`(万元 ÷ 1e4),
//   于是「3400 万元」在指标卡上显示成「0.34 万元」—— **差 1 万倍**。
//   连带两处: 看板逐年明细表同样差 1 万倍; 图表 Y 轴把 scale() 之后的值
//   又交给 formatAxisAmount(内部乘 unitScale) → 换算两次, 轴上显示「3,400」
//   而不是「3,400万」。导出 Excel 也会带着这个错数字交给客户, 必须先修。
//
// 真正需要「折成元再缩写」的只有图表刻度, 那由 formatAxisAmount 负责
// (它乘 unitScale, 且接收的是**模型单位下的数值**)。
//
// 负数标红色标出(亏损、现金流为负一眼可见)。
//
// 单位口径只在 `src/lib/finance/units.ts` 写一份(展示层 / 服务端 / 导出层共用),
// 这里转发过去, 不再各写一份 —— 见 units.ts 里的说明。
// =====================================================

import { FINANCE_UNITS, unitScale, toDisplayValue } from '@/lib/finance/units';

export { FINANCE_UNITS, unitScale, toDisplayValue };

/** 金额(已按单位换算), 最多两位小数 */
export function formatAmount(
  value: number | null | undefined,
  unit: string,
): string {
  const v = toDisplayValue(value, unit);
  if (v == null) return '—';
  return v.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

/** 金额 + 单位后缀, 用于指标卡片 */
export function formatAmountWithUnit(
  value: number | null | undefined,
  unit: string,
): string {
  const v = toDisplayValue(value, unit);
  if (v == null) return '—';
  return `${v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} ${unit}`;
}

/** 已经是展示单位的数字, 只做千分位格式化(图表刻度、表格单元格用) */
export function formatNumber(value: number | null | undefined): string {
  if (value == null || typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

/** 比率(0.326 → "32.6%") */
export function formatRatio(value: number | null | undefined): string {
  if (value == null || typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  return `${(value * 100).toFixed(1)}%`;
}

/**
 * 图表 Y 轴的金额刻度(2026-11-14)
 *
 * 为什么不用完整数字: "34,000,000" 这种刻度文字宽度约 57px,
 * recharts 把刻度右对齐在轴线上, 文字往左超出 SVG 边界就会被
 * `svg { overflow: hidden }` 裁掉 —— 实测 "34,000,000" 只剩 "0",
 * "25,500,000" 只剩 "5,500,000"。改成万/亿缩写后最长 10 个字符,
 * 任何量级都不会再被裁。
 *
 * 口径: 不管模型单位是什么(元/万元/亿元), 轴上一律折算成元,
 * 再按万/亿/万亿缩写 —— 这样刻度永远是「3,400万」这种短形式,
 * 而不是「3,400」「0.34」这种要靠单位猜的写法。
 *
 * 每一档只在"尾数不超过 4 位整数"时才用, 保证刻度长度有上限;
 * 万亿都装不下的极端量级(≥1e16 元)用科学计数兜底。
 *
 * @param value **模型单位下的数值**(原值, 不做换算)
 * @param unit 模型单位(元 / 万元 / 亿元)
 */
const AXIS_AMOUNT_TIERS = [
  { div: 1e12, suffix: '万亿', digits: 2 },
  { div: 1e8, suffix: '亿', digits: 2 },
  { div: 1e4, suffix: '万', digits: 1 },
];

export function formatAxisAmount(value: number, unit: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  const yuan = value * unitScale(unit);
  const abs = Math.abs(yuan);
  for (const t of AXIS_AMOUNT_TIERS) {
    if (abs >= t.div && abs / t.div < 1e4) {
      return `${(yuan / t.div).toLocaleString('zh-CN', {
        maximumFractionDigits: t.digits,
      })}${t.suffix}`;
    }
  }
  if (abs >= 1e4) {
    // 万亿档都装不下(≥1e16 元): 科学计数兜底, 刻度长度依然有上限
    return yuan.toPrecision(3);
  }
  return yuan.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
}

/**
 * 图表 Y 轴的百分比刻度(2026-11-14)
 *
 * ⚠ 引擎给的毛利率/净利率是**比值**(0.463), 不是百分数(46.3)。
 * 之前 Y 轴直接 `${v.toFixed(0)}%` → 0.463 变成 "0%",
 * 整条轴上的刻度全是 "0%"(实测 0% / 0% / 0% / 0% / 1%)。
 * 这里统一乘 100 再取整。
 */
export function formatAxisPercent(value: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  return `${(value * 100).toFixed(0)}%`;
}

/** 天数 */
export function formatDays(value: number | null | undefined): string {
  if (value == null || typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  return `${value.toFixed(0)} 天`;
}

/** 负数返回 true, 用于红色标记 */
export function isNegative(value: number | null | undefined): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value < 0;
}

/** 本地时间展示(模型更新时间) */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}
