'use client';

// =====================================================
// 财务模型 · 收入驱动线面板(量价拆解) (2026-11-15)
// =====================================================
// 这是引擎 P1「收入驱动线」的**录入端**。
//
// 为什么需要它:
//   默认口径下, 预测收入 = 最后一个历史年收入 × (1 + 历史增长率),
//   那个增长率是**从历史倒推出来的数字** —— 老板问「明年凭什么能做这么多」,
//   答不上来。量价拆解把收入变成「量 × 价」:
//     主店堂食   量 1200 单   价 35 元
//     线上外卖   量 800 单    价 28 元
//     员工服务   量 10 人    价 20000 元/人·月   期间系数 12
//   每年只要改这两个数, 预测就有依据了。
//
// 三条纪律(与「合规敞口面板」一致):
//   1. **平台不编数**: 量、价、增长率全部是用户填的, 平台只负责算。
//   2. **单位不换算**: 这里算出来的年收入跟模型其它金额一个单位(元/万元/亿元),
//      由用户自己选的模型单位决定。
//   3. **口径只有一份**: 引擎的算法(engine.ts 的 forecastRevenueFromLines)
//      和这里的预览用的是**同一个算式**(量 × 价 × 期间系数),
//      屏幕、看板、导出的 Excel 显示同一个数。
//
// ⚠ 输入一律用**文本**存本地草稿, 提交时才转数字。
//   受控的 number 输入在输入「1.」「-」这类中间态时会被浏览器判为非法值而清空,
//   出现输入抖动(打 "1.5" 结果变成 "15")。这是 FinanceCompliancePanel 之前的教训。
//
// ⚠ 期间系数 = 把「量 × 价」换算成**年度**的系数:
//   1  → 量价已是年度口径(年销量 × 单价)
//   4  → 季度口径
//   12 → 月度口径(月销量 × 月单价; 或 人数 × 人均月产值)
// =====================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2, TrendingUp } from 'lucide-react';
import { revenueLineSummary, revenueLineViews } from '@/lib/finance/view';
import type { FinanceAssumptions, FinanceRevenueLine } from './finance-types';

/** 期间系数的常用取值(选中即用这个系数; 也可以手填自定义) */
const FACTOR_PRESETS: Array<{ value: number; label: string }> = [
  { value: 1, label: '1 —— 量价已是年度口径(如 年销量 × 单价)' },
  { value: 4, label: '4 —— 季度口径(如 季销量 × 季单价)' },
  { value: 12, label: '12 —— 月度口径(如 月销量 × 月单价; 或 人数 × 人均月产值)' },
];

/** 一条驱动线的本地草稿(全部存文本) */
interface LineDraft {
  name: string;
  qty: string;
  price: string;
  factor: string;
  qtyGrowth: string;
  priceGrowth: string;
}

function toDrafts(lines: FinanceRevenueLine[] | null | undefined): LineDraft[] {
  return (lines ?? []).map((l) => ({
    name: l.name ?? '',
    qty: l.baseQty != null ? String(l.baseQty) : '',
    price: l.basePrice != null ? String(l.basePrice) : '',
    factor: l.periodFactor != null ? String(l.periodFactor) : '1',
    qtyGrowth: l.qtyGrowth != null ? String(round2(l.qtyGrowth * 100)) : '',
    priceGrowth: l.priceGrowth != null ? String(round2(l.priceGrowth * 100)) : '',
  }));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 文本 → 数字(空 / 非法 → null) */
function num(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** 草稿 → 引擎要的驱动线 */
function toLines(drafts: LineDraft[]): FinanceRevenueLine[] {
  return drafts.map((d, i) => {
    const line: FinanceRevenueLine = {
      name: d.name.trim() || `驱动线 ${i + 1}`,
    };
    const qty = num(d.qty);
    if (qty != null && qty >= 0) line.baseQty = qty;
    const price = num(d.price);
    if (price != null && price >= 0) line.basePrice = price;
    const factor = num(d.factor);
    line.periodFactor = factor != null && factor > 0 ? factor : 1;
    const qg = num(d.qtyGrowth);
    if (qg != null) line.qtyGrowth = qg / 100;
    const pg = num(d.priceGrowth);
    if (pg != null) line.priceGrowth = pg / 100;
    return line;
  });
}

/** 一条线的基期年收入 / 第一个预测年金额 → **不在这里算**。
 *
 * 算式只写一份: src/lib/finance/view.ts 的 revenueLineViews / revenueLineSummary,
 * 录入面板、导出的第 10 张表、引擎都跟它对齐。
 * 在组件里再写一遍 = 迟早跟屏幕/Excel 对不上。
 */

/** 驱动线的「内容签名」——用来判断外面的数据是不是我们自己刚发出去的那份 */
function sigOf(lines: FinanceRevenueLine[] | null | undefined): string {
  return (lines ?? [])
    .map((l) =>
      [
        l.name ?? '',
        l.baseQty ?? '',
        l.basePrice ?? '',
        l.periodFactor ?? '',
        l.qtyGrowth ?? '',
        l.priceGrowth ?? '',
      ].join('|'),
    )
    .join(';');
}

/**
 * 决定「本地草稿要不要跟着外面的数据重置」——**纯函数**, 抽出来是为了能被单测覆盖。
 *
 * ⚠ SSR 跑不了 useEffect, 所以「模型异步载入后面板要显示已存的驱动线」这件事
 *   **在本地渲染测试里验不到**(2026-11-15 就是这样漏到线上的, 被线上端到端验收抓出来)。
 *   把判断逻辑抽成纯函数, 单测就能直接覆盖这条路径。
 */
export function resolveDrafts(
  incoming: FinanceRevenueLine[] | null | undefined,
  pendingSig: string | null,
  current: LineDraft[],
): { drafts: LineDraft[]; consumedPending: boolean } {
  const sig = sigOf(incoming);
  // 这是我们自己刚发出去的那份 → 保留本地草稿(用户在输入的 "12." 不能被冲成 "12")
  if (pendingSig != null && pendingSig === sig) {
    return { drafts: current, consumedPending: true };
  }
  // 外面真的变了(模型载入 / 换模型)→ 重新对齐
  return { drafts: toDrafts(incoming), consumedPending: false };
}

export function FinanceRevenueLinesPanel({
  assumptions,
  unit,
  onChange,
}: {
  assumptions: FinanceAssumptions;
  unit: string;
  onChange: (next: FinanceAssumptions) => void;
}) {
  const incoming = assumptions?.revenue_lines ?? [];
  /**
   * ⚠ 这个面板是「本地草稿持有者」, 但它**不能只认自己那份**。
   *
   * 踩过的坑(2026-11-15 线上验收抓到):
   *   面板在模型**异步载入之前**就挂载了(工作台先渲染, 之后 useEffect 才把模型拉回来),
   *   那一刻 assumptions 还是空的 → 本地草稿停在空状态;
   *   等模型载入、驱动线真的进了库, 面板**不会重新读** → 页面上显示「未启用驱动线」,
   *   而库里明明有。更糟的是: 用户这时点一下「添加一条驱动线」,
   *   面板会把库里的线**整批覆盖掉** —— 静默丢数据。
   *
   * 所以这里做双向同步:
   *   - 外面变了(模型载入 / 换了模型)→ 重新对齐本地草稿
   *   - 外面这份是**我们自己刚发出去的** → 不动本地草稿
   *     (否则用户正在输入的 "12." 会被回填成 "12", 输入抖动)
   */
  const incomingSig = useMemo(() => sigOf(incoming), [incoming]);
  const pendingSig = useRef<string | null>(null);
  const [drafts, setDrafts] = useState<LineDraft[]>(() => toDrafts(incoming));

  useEffect(() => {
    const r = resolveDrafts(incoming, pendingSig.current, drafts);
    if (r.consumedPending) {
      pendingSig.current = null;
      return;
    }
    setDrafts(r.drafts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSig]);

  function commit(next: LineDraft[]) {
    setDrafts(next);
    const nextLines = toLines(next);
    // 记下「我发出去的是哪一份」, 免得下面 effect 把它当成外部改动又回填一遍
    pendingSig.current = sigOf(nextLines);
    const cur = { ...assumptions } as Record<string, unknown>;
    if (!nextLines.length) delete cur.revenue_lines;
    else cur.revenue_lines = nextLines;
    onChange(cur as FinanceAssumptions);
  }

  function update(index: number, patch: Partial<LineDraft>) {
    const next = drafts.map((d, i) => (i === index ? { ...d, ...patch } : d));
    commit(next);
  }

  function addLine() {
    commit([
      ...drafts,
      { name: '', qty: '', price: '', factor: '1', qtyGrowth: '', priceGrowth: '' },
    ]);
  }

  function removeLine(index: number) {
    commit(drafts.filter((_, i) => i !== index));
  }

  // 当前口径: 全部填全 → 用驱动线; 有线但没填全 → 部分回落; 无线 → 默认增长率
  // ⚠ 算式走共享口径(view.ts), 与引擎、导出第 10 张表完全一致
  const views = revenueLineViews(toLines(drafts));
  const summary = revenueLineSummary(views);
  const complete = summary.complete;
  const totalBase = summary.baseTotal;
  const totalFirst = summary.firstTotal;

  return (
    <div className="card p-4">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-700">
        <TrendingUp className="h-4 w-4 text-brand-600" />
        收入驱动线(量价拆解)
      </div>
      <p className="mb-3 text-xs leading-relaxed text-slate-500">
        默认口径下, 预测收入 = 最后一个历史年 × (1 + 历史增长率), 那个增长率只是从历史倒推的数字。
        填了驱动线之后, <strong className="font-medium text-ink-700">预测年</strong>
        的收入改由「量 × 价」算出 —— 明年能做多少, 取决于你填的量和价。历史年始终用你录入的真实数, 不受影响。
      </p>

      {drafts.length > 0 && (
        <div className="mb-3 overflow-x-auto">
          <table className="w-full min-w-[860px] text-xs">
            <thead>
              <tr className="border-b border-ink-200 text-left text-slate-500">
                <th className="py-1.5 pr-2 font-medium">名称</th>
                <th className="py-1.5 pr-2 font-medium">基期量</th>
                <th className="py-1.5 pr-2 font-medium">基期价</th>
                <th className="py-1.5 pr-2 font-medium">期间系数</th>
                <th className="py-1.5 pr-2 font-medium">量年增长</th>
                <th className="py-1.5 pr-2 font-medium">价年增长</th>
                <th className="py-1.5 pr-2 text-right font-medium">基期年收入</th>
                <th className="py-1.5 pl-1" />
              </tr>
            </thead>
            <tbody>
              {drafts.map((d, i) => {
                const base = views[i]?.baseAmount ?? null;
                const factorNum = num(d.factor);
                const factorIsCustom =
                  factorNum != null && !FACTOR_PRESETS.some((p) => p.value === factorNum);
                return (
                  <tr key={i} className="border-b border-ink-100 align-middle">
                    <td className="py-1.5 pr-2">
                      <input
                        className="input"
                        value={d.name}
                        placeholder={`驱动线 ${i + 1}`}
                        maxLength={40}
                        onChange={(e) => update(i, { name: e.target.value })}
                        aria-label={`驱动线 ${i + 1} 名称`}
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        className="input"
                        value={d.qty}
                        placeholder="如 1200"
                        inputMode="decimal"
                        onChange={(e) => update(i, { qty: e.target.value })}
                        aria-label={`驱动线 ${i + 1} 基期量`}
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        className="input"
                        value={d.price}
                        placeholder="如 35"
                        inputMode="decimal"
                        onChange={(e) => update(i, { price: e.target.value })}
                        aria-label={`驱动线 ${i + 1} 基期价`}
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      {factorIsCustom ? (
                        <input
                          className="input"
                          value={d.factor}
                          inputMode="decimal"
                          onChange={(e) => update(i, { factor: e.target.value })}
                          aria-label={`驱动线 ${i + 1} 期间系数`}
                        />
                      ) : (
                        <select
                          className="input"
                          value={String(factorNum ?? 1)}
                          onChange={(e) => update(i, { factor: e.target.value })}
                          aria-label={`驱动线 ${i + 1} 期间系数`}
                        >
                          {FACTOR_PRESETS.map((p) => (
                            <option key={p.value} value={String(p.value)}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="py-1.5 pr-2">
                      <div className="flex items-center gap-1">
                        <input
                          className="input"
                          value={d.qtyGrowth}
                          placeholder="0"
                          inputMode="decimal"
                          onChange={(e) => update(i, { qtyGrowth: e.target.value })}
                          aria-label={`驱动线 ${i + 1} 量年增长`}
                        />
                        <span className="text-slate-400">%</span>
                      </div>
                    </td>
                    <td className="py-1.5 pr-2">
                      <div className="flex items-center gap-1">
                        <input
                          className="input"
                          value={d.priceGrowth}
                          placeholder="0"
                          inputMode="decimal"
                          onChange={(e) => update(i, { priceGrowth: e.target.value })}
                          aria-label={`驱动线 ${i + 1} 价年增长`}
                        />
                        <span className="text-slate-400">%</span>
                      </div>
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {base == null ? (
                        <span className="text-slate-400">量价填全才算</span>
                      ) : (
                        <span className="font-medium text-ink-700">
                          {base.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pl-1">
                      <button
                        type="button"
                        onClick={() => removeLine(i)}
                        className="text-slate-400 hover:text-brand-600"
                        title="删除这条驱动线"
                        aria-label={`删除驱动线 ${i + 1}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={addLine} className="btn-secondary">
          <Plus className="h-4 w-4" />
          添加一条驱动线
        </button>

        {drafts.length > 0 && (
          <div className="text-xs text-slate-600">
            基期年收入合计{' '}
            <strong className="font-semibold tabular-nums text-ink-700">
              {totalBase.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}
            </strong>{' '}
            {unit}
            <span className="mx-1 text-slate-300">|</span>
            第 1 个预测年合计{' '}
            <strong className="font-semibold tabular-nums text-ink-700">
              {totalFirst.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}
            </strong>{' '}
            {unit}
          </div>
        )}
      </div>

      <p className="mt-3 rounded-md bg-paper-100 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
        {drafts.length === 0
          ? '当前未启用驱动线: 预测收入按历史增长率外推。'
          : complete === drafts.length
            ? `已启用: ${drafts.length} 条驱动线全部填全了量价, 预测年收入按「量 × 价 × 期间系数」计算。`
            : `还有 ${drafts.length - complete} 条没填全量价 —— 这些线不参与计算, 引擎会按历史增长率外推(不会算错, 但也不是你想的口径)。`}
        {' '}期间系数把「量 × 价」换算成年度: 量价已是年度数填 1, 季度填 4, 月度填 12(人数 × 人均月产值也填 12)。
      </p>
    </div>
  );
}
