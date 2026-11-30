'use client';

// =====================================================
// 财务模型 · 经营看板
// =====================================================
// 数据全部来自引擎结果(result), 本组件不调接口、不改数据:
//   指标卡  —— 取最后一个预测年的 income / indicators
//   图表    —— 收入利润趋势、利润率趋势(历史与预测分区)
//   预测表  —— 逐年明细, 预测年浅底 + 年份带 E
//   诊断区  —— 引擎的风险提示, 可跳转到对应合规模块
// =====================================================

import Link from 'next/link';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Info, XCircle } from 'lucide-react';
import {
  formatAmount,
  formatAmountWithUnit,
  formatAxisAmount,
  formatAxisPercent,
  formatDays,
  formatNumber,
  formatRatio,
} from './finance-format';
// 取数口径与导出的 Excel **同源**: 规则只写在 src/lib/finance/view.ts 一份。
// 屏幕改了口径而导出没跟着改, 客户拿着文件跟页面对不上 —— 那比没有导出更糟。
import {
  COMPLIANCE_SUMMARY_CARDS,
  COMPLIANCE_TABLE_ROWS,
  DASHBOARD_METRICS,
  DASHBOARD_TABLE_ROWS,
  complianceRows,
  pickFocusRow,
  pickIndicator,
  pickNum,
  yearLabel,
} from '@/lib/finance/view';
import type { FinanceResult } from './finance-types';

/** 诊断里指向的平台模块 */
const MODULE_LINKS: Record<string, { href: string; label: string }> = {
  contract: { href: '/dashboard/modules/contract', label: '去合同合规模块' },
  labour: { href: '/dashboard/modules/labour', label: '去劳动用工合规模块' },
  tax: { href: '/dashboard/modules/tax', label: '去税务合规模块' },
};

export function FinanceDashboard({
  result,
  unit,
  loading,
}: {
  result: FinanceResult | null;
  unit: string;
  loading: boolean;
}) {
  // ---------------- 空状态 ----------------
  if (!result) {
    return (
      <div className="card p-10 text-center">
        <h3 className="font-serif text-base font-semibold text-ink-700">
          还没有经营看板
        </h3>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
          切到「录入数据」填入至少「营业收入」和「营业成本」, 然后点「计算」。
          引擎会按历史数据倒推增长率、毛利率等假设, 生成未来三年的经营预测,
          这里就会显示收入利润趋势、利润率、现金流与周转效率。
        </p>
      </div>
    );
  }

  const rows = result.rows ?? [];

  // 引擎跑出来了但没有年度数据: 多半是「营业收入 / 营业成本」没录
  if (rows.length === 0) {
    return (
      <div className="card p-10 text-center">
        <h3 className="font-serif text-base font-semibold text-ink-700">
          引擎没有产出年度数据
        </h3>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
          请回到「录入数据」确认「营业收入」和「营业成本」已经填了,
          保存后重新点「计算」。
        </p>
      </div>
    );
  }

  // 指标取「最后一个预测年」; 没有预测年就退回最后一年
  const focus = pickFocusRow(rows);

  // ---------------- 图表数据 ----------------
  // ⚠ 引擎的数就是**模型单位下的原值**(录入表「金额按『万元』录入」,
  //   导入层「原始数值保持不变」), 所以这里**不能再除一次单位系数** ——
  //   formatAxisAmount 内部会乘 unitScale 折成元再缩写, 外面再除就成了
  //   换算两次(轴上显示「3,400」而不是「3,400万」)。
  const chartData = rows.map((r) => {
    const label = yearLabel(r);
    return {
      label,
      tip: r.forecast ? `${label} (预测)` : label,
      revenue: pickNum(r.income, 'revenue'),
      netProfit: pickNum(r.income, 'net_profit'),
      grossMargin: pickIndicator(r.indicators, 'gross_margin'),
      netMargin: pickIndicator(r.indicators, 'net_margin'),
      forecast: r.forecast,
    };
  });
  const tipMap: Record<string, string> = {};
  for (const d of chartData) tipMap[d.label] = d.tip;

  const firstForecast = chartData.find((d) => d.forecast)?.label ?? null;
  const lastLabel = chartData.length ? chartData[chartData.length - 1].label : '';

  // ---------------- 指标 ----------------
  // 取数规则来自 src/lib/finance/view.ts(与导出的 Excel 同源)
  const metrics = focus
    ? DASHBOARD_METRICS.map((def) => {
        const raw = def.pick(focus);
        const value =
          def.kind === 'ratio'
            ? formatRatio(raw)
            : def.kind === 'days'
              ? formatDays(raw)
              : formatAmountWithUnit(raw, unit);
        return {
          label: def.label,
          value,
          sub: def.sub(focus),
          negative: def.negative(focus),
        };
      })
    : [];

  // ---------------- 资产负债校验 ----------------
  const balanceIssues = Object.entries(result.checks?.balance ?? {}).filter(
    ([, v]) => Math.abs(v) > 0.01,
  );

  const diagnostics = result.diagnostics ?? [];

  // ---------------- 合规敞口对照 ----------------
  // 只有填了敞口才有这块; 取数口径与导出的 Excel 同源(view.ts)
  const compliance = result.compliance ?? null;
  const cmpRows = complianceRows(rows);

  return (
    <div className="space-y-4">
      {/* ---------------- 指标卡 ---------------- */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {metrics.map((m) => (
          <div key={m.label} className="card p-4">
            <div className="text-xs text-slate-500">{m.label}</div>
            <div
              className={`mt-1 font-serif text-xl font-semibold ${
                m.negative ? 'text-risk-high' : 'text-ink-700'
              }`}
            >
              {m.value}
            </div>
            {/* ⚠ 副标题**不许截断**: 「缺存货 / 应收 / 应付任一项时不显示」这种
                解释被 truncate 砍成「缺存货 / 应收 / …」就等于没说明白。
                换行显示, 卡片高度由 grid 自动对齐。 */}
            <div className="mt-1 break-words text-xs leading-snug text-slate-400">
              {m.sub}
            </div>
          </div>
        ))}
      </div>

      {metrics.length > 0 && (
        <p className="text-xs text-slate-400">
          指标取自最后一个预测年({focus?.year}
          {focus?.forecast ? ', 引擎推算' : ''})。
          {result.mode === 'light'
            ? ' 当前是「简表分析」模式 —— 缺资产负债表科目, 只能算利润与现金流趋势。'
            : ' 当前是「三表联动」模式, 预测由资产负债表勾稽推导。'}
          {result.revenueSource === 'lines'
            ? ' 预测收入按「量价拆解」计算。'
            : result.revenueSource === 'mixed'
              ? ' 预测收入部分按「量价拆解」计算, 部分按历史增长率外推。'
              : ' 预测收入按历史增长率外推。'}
        </p>
      )}

      {/* ---------------- 图表 ---------------- */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="card p-5">
          <h3 className="font-serif text-base font-semibold text-ink-700">
            营业收入与净利润趋势
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            单位: {unit} · Y 轴按万/亿缩写 · 浅黄色区域与带「E」的年份为引擎预测值
          </p>
          <div className="mt-3 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 12, bottom: 4, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ececec" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#7a7a7a' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#7a7a7a' }}
                  width={68}
                  tickFormatter={(v: unknown) => formatAxisAmount(Number(v), unit)}
                />
                <Tooltip
                  labelFormatter={(l: unknown) => tipMap[String(l)] ?? String(l)}
                  formatter={(v: unknown) => `${formatNumber(Number(v))} ${unit}`}
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #d4d4d4',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {firstForecast && (
                  <>
                    <ReferenceArea
                      x1={firstForecast}
                      x2={lastLabel}
                      fill="#fefce8"
                      fillOpacity={1}
                    />
                    <ReferenceLine
                      x={firstForecast}
                      stroke="#d4a017"
                      strokeDasharray="4 4"
                    />
                  </>
                )}
                <Line
                  type="monotone"
                  dataKey="revenue"
                  name="营业收入"
                  stroke="#c0395c"
                  strokeWidth={2}
                  dot={{ r: 2.5 }}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="netProfit"
                  name="净利润"
                  stroke="#1a1a1a"
                  strokeWidth={2}
                  dot={{ r: 2.5 }}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card p-5">
          <h3 className="font-serif text-base font-semibold text-ink-700">
            利润率趋势
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            毛利率 / 净利率 · 引擎按历史滚动均值外推
          </p>
          <div className="mt-3 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 12, bottom: 4, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ececec" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#7a7a7a' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#7a7a7a' }}
                  width={56}
                  tickFormatter={(v: unknown) => formatAxisPercent(Number(v))}
                />
                <Tooltip
                  labelFormatter={(l: unknown) => tipMap[String(l)] ?? String(l)}
                  formatter={(v: unknown) => {
                    const n = Number(v);
                    return Number.isFinite(n) ? `${(n * 100).toFixed(1)}%` : '—';
                  }}
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #d4d4d4',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {firstForecast && (
                  <>
                    <ReferenceArea
                      x1={firstForecast}
                      x2={lastLabel}
                      fill="#fefce8"
                      fillOpacity={1}
                    />
                    <ReferenceLine
                      x={firstForecast}
                      stroke="#d4a017"
                      strokeDasharray="4 4"
                    />
                  </>
                )}
                <Line
                  type="monotone"
                  dataKey="grossMargin"
                  name="毛利率"
                  stroke="#c0395c"
                  strokeWidth={2}
                  dot={{ r: 2.5 }}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="netMargin"
                  name="净利率"
                  stroke="#d4a017"
                  strokeWidth={2}
                  dot={{ r: 2.5 }}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* ---------------- 逐年预测表 ---------------- */}
      <div className="card p-5">
        <h3 className="font-serif text-base font-semibold text-ink-700">
          逐年经营明细
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          单位: {unit} · 预测年浅色底, 年份带「E」
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-ink-200 text-xs text-slate-500">
                <th className="w-40 py-2 pr-3 text-left font-medium">科目</th>
                {rows.map((r) => (
                  <th
                    key={r.year}
                    className={`px-3 py-2 text-right font-medium ${
                      r.forecast ? 'bg-accent-50' : ''
                    }`}
                  >
                    {yearLabel(r)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {DASHBOARD_TABLE_ROWS.map((row) => (
                <tr key={row.label} className="border-b border-ink-100 last:border-0">
                  <td className="py-2 pr-3 text-ink-700">{row.label}</td>
                  {rows.map((r) => {
                    const raw = row.pick(r);
                    return (
                      <td
                        key={r.year}
                        className={`px-3 py-2 text-right ${
                          r.forecast ? 'bg-accent-50' : ''
                        } ${
                          raw != null && raw < 0
                            ? 'text-risk-high'
                            : 'text-ink-700'
                        }`}
                      >
                        {formatNumber(raw)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 资产负债不平的年度 */}
        {balanceIssues.length > 0 && (
          <div className="mt-3 space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
            {balanceIssues.map(([y, v]) => (
              <div key={y} className="text-xs text-amber-900">
                {y} 年资产 ≠ 负债 + 权益, 可能漏填科目(差额{' '}
                {formatAmount(v, unit)} {unit})
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ---------------- 合规敞口 → 现金流缺口 ---------------- */}
      {compliance && (
        <div className="card p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="font-serif text-base font-semibold text-ink-700">
              合规敞口与现金流缺口
            </h3>
            <span className="text-xs text-slate-500">
              单位: {unit}
              {compliance.label ? ` · 来源: ${compliance.label}` : ''}
            </span>
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
            引擎跑两个情景: <strong>不整改</strong>(每个预测年都扣年化敞口)与
            <strong>整改后</strong>(第一年扣一次性投入, 之后不再有敞口)。
            现金缺口 = 期末现金为负、需要外部补足的金额。
          </p>

          {/* 结论卡 */}
          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
            {COMPLIANCE_SUMMARY_CARDS.map((card) => {
              const raw = card.pick(compliance);
              const value =
                card.kind === 'amount'
                  ? raw == null
                    ? '—'
                    : formatAmountWithUnit(raw, unit)
                  : card.key === 'payback'
                    ? raw != null
                      ? `第 ${raw} 个预测年`
                      : compliance.remediation == null
                        ? '未填整改投入'
                        : '预测期内未回本'
                    : '—';
              const alert = card.alert(compliance);
              return (
                <div key={card.key} className="rounded-md border border-ink-200 p-3">
                  <div className="text-xs text-slate-500">{card.label}</div>
                  <div
                    className={`mt-1 font-serif text-lg font-semibold ${
                      alert ? 'text-risk-high' : 'text-ink-700'
                    }`}
                  >
                    {value}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-snug text-slate-400">
                    {card.sub}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 逐年对照 */}
          {cmpRows.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-ink-200 text-xs text-slate-500">
                    <th className="w-48 py-2 pr-3 text-left font-medium">项目</th>
                    {cmpRows.map((r) => (
                      <th
                        key={r.year}
                        className="bg-accent-50 px-3 py-2 text-right font-medium"
                      >
                        {yearLabel(r)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COMPLIANCE_TABLE_ROWS.map((row) => (
                    <tr key={row.label} className="border-b border-ink-100 last:border-0">
                      <td className="py-2 pr-3 text-ink-700">{row.label}</td>
                      {cmpRows.map((r) => {
                        const raw = row.pick(r);
                        return (
                          <td
                            key={r.year}
                            className={`bg-accent-50 px-3 py-2 text-right ${
                              row.negative(r) ? 'text-risk-high' : 'text-ink-700'
                            }`}
                          >
                            {formatNumber(raw)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {compliance.unmitigated.firstGapYear && (
            <div className="mt-3 rounded-md border border-risk-high bg-brand-50 px-3 py-2 text-xs text-brand-800">
              不整改情景下, {compliance.unmitigated.firstGapYear} 期末现金为负,
              最大缺口 {formatAmountWithUnit(compliance.unmitigated.maxGap, unit)}
              —— 需要外部资金补足, 否则模型推不出下一步。
            </div>
          )}
        </div>
      )}

      {/* ---------------- 诊断 ---------------- */}
      <div className="card p-5">
        <h3 className="font-serif text-base font-semibold text-ink-700">
          风险诊断
          <span className="ml-2 text-xs font-normal text-slate-400">
            {diagnostics.length} 条
          </span>
        </h3>

        {diagnostics.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            引擎没有发现异常。数据完整、勾稽关系正常。
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {diagnostics.map((d, idx) => {
              const border =
                d.level === 'error'
                  ? 'border-risk-high'
                  : d.level === 'warn'
                    ? 'border-amber-400'
                    : 'border-blue-400';
              const icon =
                d.level === 'error' ? (
                  <XCircle className="h-4 w-4 text-risk-high" />
                ) : d.level === 'warn' ? (
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                ) : (
                  <Info className="h-4 w-4 text-blue-500" />
                );
              const link = d.module ? MODULE_LINKS[d.module] : null;
              return (
                <div
                  key={`${d.code}-${idx}`}
                  className={`rounded-md border-l-4 bg-paper-100 px-4 py-3 ${border}`}
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 shrink-0">{icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-ink-700">
                        {d.title}
                      </div>
                      <div className="mt-1 text-xs leading-relaxed text-slate-600">
                        {d.detail}
                      </div>
                      {link && (
                        <Link
                          href={link.href}
                          className="mt-2 inline-block text-xs font-medium text-brand-600 hover:underline"
                        >
                          {link.label} →
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {loading && (
        <p className="text-center text-xs text-slate-400">正在更新看板…</p>
      )}
    </div>
  );
}
