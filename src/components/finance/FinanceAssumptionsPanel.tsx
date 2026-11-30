'use client';

// =====================================================
// 财务模型 · 预测假设面板
// =====================================================
// 引擎默认全部「自动」: 从历史数据倒推比率 (P3), 再按滚动窗口外推 (P2)。
// 这对绝大多数小微企业是对的 —— 用户不该被一堆财务术语劝退。
//
// 但有两类场景必须能手动改:
//   1. 预测年数 —— 三年够不够看, 五年呢?
//   2. 比率中枢 —— 管理层知道明年要降价 / 要投研发, 引擎猜不出来。
// 所以这里只暴露这几个关键旋钮, 其余维持自动。
//
// ⚠ 比率在引擎里是**小数**(0.3 = 30%), 界面上按百分比显示(30),
//   读写时换算 —— 别把 30 直接塞进引擎, 毛利率会变成 3000%。
// =====================================================

import type { FinanceAssumptions } from './finance-types';

type NumKey =
  | 'forecast_years'
  | 'window'
  | 'revenue_growth'
  | 'gross_margin'
  | 'tax_rate'
  | 'depreciation_rate'
  | 'interest_rate'
  | 'dividend_payout'
  | 'capex_ratio';

interface Field {
  key: NumKey;
  label: string;
  hint: string;
  /** 能否选「自动」(比率类可以, 数值类不行) */
  auto?: boolean;
  min?: number;
  max?: number;
  step?: number;
  /** 自动模式下的兜底值(用户手动时从这里起步) */
  fallback: number;
  /** 显示单位: 'percent' 按百分比, 'number' 原样 */
  display: 'percent' | 'number';
}

const FIELDS: Field[] = [
  {
    key: 'forecast_years',
    label: '预测年数',
    hint: '从最后一个历史年往后推几年',
    min: 1,
    max: 10,
    step: 1,
    fallback: 3,
    display: 'number',
  },
  {
    key: 'window',
    label: '滚动窗口',
    hint: '取最近几年的平均值做预测锚点(源模型口径是 5 年)',
    min: 1,
    max: 10,
    step: 1,
    fallback: 5,
    display: 'number',
  },
  {
    key: 'revenue_growth',
    label: '收入增长率',
    hint: '自动 = 按历史增长率的滚动均值回归',
    auto: true,
    min: -100,
    max: 500,
    step: 0.5,
    fallback: 0,
    display: 'percent',
  },
  {
    key: 'gross_margin',
    label: '毛利率',
    hint: '自动 = 按历史毛利率的滚动均值回归',
    auto: true,
    min: -100,
    max: 100,
    step: 0.5,
    fallback: 0,
    display: 'percent',
  },
  {
    key: 'tax_rate',
    label: '所得税率',
    hint: '自动 = 按历史「所得税 ÷ 利润总额」倒推',
    auto: true,
    min: 0,
    max: 100,
    step: 0.5,
    fallback: 25,
    display: 'percent',
  },
  {
    key: 'capex_ratio',
    label: '资本开支占收入比',
    hint: '自动 = 按历史水平外推',
    auto: true,
    min: 0,
    max: 100,
    step: 0.5,
    fallback: 0,
    display: 'percent',
  },
  {
    key: 'depreciation_rate',
    label: '折旧率',
    hint: '自动 = 按「期初固定资产 + 资本开支 − 期末固定资产」倒推',
    auto: true,
    min: 0,
    max: 100,
    step: 0.5,
    fallback: 10,
    display: 'percent',
  },
  {
    key: 'interest_rate',
    label: '有息负债年利率',
    hint: '自动 = 按历史利息费用 ÷ 期初有息负债倒推',
    auto: true,
    min: 0,
    max: 100,
    step: 0.1,
    fallback: 5,
    display: 'percent',
  },
  {
    key: 'dividend_payout',
    label: '股利支付率',
    hint: '净利润里分给股东的比例, 影响权益滚存与现金',
    min: 0,
    max: 100,
    step: 1,
    fallback: 0,
    display: 'percent',
  },
];

/** 引擎里的小数 → 界面上的百分比文本 */
function toDisplay(v: unknown, display: 'percent' | 'number'): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '';
  if (display === 'number') return String(v);
  const p = v * 100;
  return String(Math.round(p * 100) / 100);
}

/** 界面上的百分比文本 → 引擎里的小数 */
function fromDisplay(text: string, display: 'percent' | 'number'): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return display === 'percent' ? n / 100 : n;
}

export function FinanceAssumptionsPanel({
  assumptions,
  onChange,
}: {
  assumptions: FinanceAssumptions;
  onChange: (next: FinanceAssumptions) => void;
}) {
  const cur = assumptions as Record<string, unknown>;

  function setValue(key: NumKey, value: number | 'auto' | undefined) {
    const next: Record<string, unknown> = { ...assumptions } as Record<string, unknown>;
    if (value === undefined) delete next[key];
    else next[key] = value;
    onChange(next as FinanceAssumptions);
  }

  return (
    <div className="card p-4">
      <div className="mb-1 text-sm font-semibold text-ink-700">预测假设</div>
      <p className="mb-3 text-xs leading-relaxed text-slate-500">
        默认全部按历史数据自动倒推 —— 引擎会从你的历史报表里算出比率中枢再外推。
        只有在你比引擎更了解未来时, 才需要手动改。
      </p>

      <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {FIELDS.map((f) => {
          const raw = cur[f.key];
          // ⚠ raw 为 undefined 时的语义:
          //   比率类 → 引擎默认就是「自动」(滚动均值回归), 所以勾着「自动」;
          //   数值类 → 引擎用自带默认值, 界面上直接显示这个默认值。
          const isAuto = f.auto && (raw === 'auto' || raw === undefined);
          const numeric = typeof raw === 'number' ? raw : undefined;
          const displayValue = isAuto
            ? ''
            : toDisplay(numeric ?? f.fallback, f.display);

          return (
            <div key={f.key}>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-ink-700" htmlFor={`fa-${f.key}`}>
                  {f.label}
                </label>
                {f.auto && (
                  <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-500 hover:text-brand-600">
                    <input
                      type="checkbox"
                      className="h-3 w-3 accent-brand-500"
                      checked={isAuto}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setValue(f.key, 'auto');
                        } else {
                          // 从自动切回手动: 用兜底值起步, 不留空
                          setValue(f.key, f.fallback);
                        }
                      }}
                    />
                    自动
                  </label>
                )}
              </div>

              <div className="flex items-center gap-1">
                <input
                  id={`fa-${f.key}`}
                  type="number"
                  className="input"
                  value={isAuto ? '' : displayValue}
                  placeholder={isAuto ? '自动' : ''}
                  disabled={isAuto}
                  min={f.min}
                  max={f.max}
                  step={f.step}
                  onChange={(e) => {
                    const v = fromDisplay(e.target.value, f.display);
                    if (v === null) {
                      // 清空 = 回到自动(如果支持) / 引擎会用缺省值
                      setValue(f.key, f.auto ? 'auto' : undefined);
                      return;
                    }
                    let clamped = v;
                    if (typeof f.min === 'number') clamped = Math.max(f.min, clamped);
                    if (typeof f.max === 'number') clamped = Math.min(f.max, clamped);
                    setValue(f.key, clamped);
                  }}
                />
                {f.display === 'percent' && <span className="text-xs text-slate-500">%</span>}
              </div>

              <p className="mt-1 text-[11px] leading-snug text-slate-400">{f.hint}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
