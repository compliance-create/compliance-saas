'use client';

// =====================================================
// 财务模型 · 行业适配面板 (2026-11-15)
// =====================================================
// 把《跨行业建模方法论》第六章的「行业适配对照表」落到平台里:
//   选行业 → 看到该行业的收入驱动树、关键科目、口径提醒 → 直接套用驱动线模板。
//
// 三条纪律(与「收入驱动线」「合规敞口」面板一致):
//   1. **平台不编数**: 套用模板只写「驱动线名称 + 期间系数」,
//      量与价一律留空 —— 必须用户按自己业务填。
//   2. **口径只有一份**: 方法论原文、关键科目、提醒全部走
//      src/lib/finance/view.ts 的 industryAdaptationView,
//      屏幕、导出的「行业适配」表显示同一个内容。
//   3. **行业不改变引擎算法**: 行业只做两件事 ——
//      ① 按该行业「关键科目」检查录入完整度(引擎出诊断)
//      ② 给出驱动树建议与口径提醒。
//      引擎的比率口径(存货分母用营业成本等)不随行业变, 那是方法论统一要求的。
//
// ⚠ 这份「行业」跟落地页 src/lib/industries.ts 的「行业」不是一回事:
//   落地页那六个是获客用的(餐饮/专业服务/建筑…),
//   这里六个是**财务建模方法论**的(电信/零售快消/制造/房地产/互联网SaaS/公用事业)。
// =====================================================

import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Layers, Lightbulb, Sparkles } from 'lucide-react';
import { FINANCE_INDUSTRY_OPTIONS, buildTemplateLines } from '@/lib/finance/industry';
import { draftValues, industryAdaptationView } from '@/lib/finance/view';
import type { Draft, FinanceAssumptions } from './finance-types';

export { buildTemplateLines };

export function FinanceIndustryPanel({
  assumptions,
  draft,
  onChange,
}: {
  assumptions: FinanceAssumptions;
  /** 当前录入草稿 —— 用来判断关键科目「录了没」 */
  draft: Draft;
  onChange: (next: FinanceAssumptions) => void;
}) {
  const selected = assumptions?.industry ?? 'generic';

  // ⚠ 算式与取数走共享口径(view.ts), 与引擎诊断、导出第 11 张表完全一致
  const values = useMemo(() => draftValues(draft), [draft]);
  const view = useMemo(
    () => industryAdaptationView(selected, values),
    [selected, values],
  );

  function selectIndustry(slug: string) {
    const cur = { ...assumptions } as Record<string, unknown>;
    if (slug === 'generic') delete cur.industry;
    else cur.industry = slug;
    onChange(cur as FinanceAssumptions);
  }

  function applyTemplate() {
    const existing = assumptions?.revenue_lines ?? [];
    const fresh = buildTemplateLines(
      view.drivers,
      existing.map((l) => l.name ?? ''),
    );
    if (!fresh.length) return;
    const nextLines = [
      ...existing,
      ...fresh.map((d) => ({ name: d.name, periodFactor: d.periodFactor })),
    ];
    onChange({ ...assumptions, revenue_lines: nextLines } as FinanceAssumptions);
  }

  const existingNames = (assumptions?.revenue_lines ?? []).map((l) => l.name ?? '');
  const canApply =
    view.drivers.length > 0 &&
    view.drivers.some((d) => !existingNames.includes(d.name));

  return (
    <div className="card p-4">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-700">
        <Layers className="h-4 w-4 text-brand-600" />
        行业适配
      </div>
      <p className="mb-3 text-xs leading-relaxed text-slate-500">
        不同行业的收入驱动方式和关键科目不一样。选了行业之后, 平台会按该行业的方法论口径
        提示<strong className="font-medium text-ink-700">该录哪些科目</strong>、
        <strong className="font-medium text-ink-700">收入该怎么拆</strong>,
        并在计算时检查录入是否完整。
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <label className="label mr-0" htmlFor="finance-industry">
          所属行业
        </label>
        <select
          id="finance-industry"
          className="select w-auto min-w-[180px]"
          value={selected}
          onChange={(e) => selectIndustry(e.target.value)}
        >
          {FINANCE_INDUSTRY_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {view.slug !== 'generic' && (
          <span className="text-xs text-slate-500">
            已启用「{view.name}」口径
            {view.missingForecastCount > 0 && (
              <span className="ml-1 text-amber-600">
                · 有 {view.missingForecastCount} 个影响预测的关键科目没录
              </span>
            )}
          </span>
        )}
      </div>

      {/* ---------------- 行业内容 ---------------- */}
      {view.slug === 'generic' ? (
        <div className="mt-3 rounded-md bg-paper-100 px-3 py-2 text-xs leading-relaxed text-slate-600">
          当前是<strong className="font-medium text-ink-700">通用口径</strong>
          : 预测收入按历史增长率外推, 营运资金按余额 ÷ 收入(存货 ÷ 营业成本)倒推。
          选一个行业可以看到该行业的驱动树与关键科目。
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {/* 收入驱动树 */}
          <div className="rounded-md border border-ink-200 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-700">
              <Lightbulb className="h-3.5 w-3.5 text-gold-600" />
              收入驱动树(方法论建议)
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {view.revenueTree}
            </p>

            {view.drivers.length > 0 && (
              <>
                <div className="mt-2.5 overflow-x-auto">
                  <table className="w-full min-w-[520px] text-xs">
                    <thead>
                      <tr className="border-b border-ink-200 text-left text-slate-500">
                        <th className="py-1.5 pr-2 font-medium">建议驱动线</th>
                        <th className="py-1.5 pr-2 font-medium">量填什么</th>
                        <th className="py-1.5 pr-2 font-medium">价填什么</th>
                        <th className="py-1.5 pr-2 text-right font-medium">期间系数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.drivers.map((d) => (
                        <tr key={d.name} className="border-b border-ink-100 align-top">
                          <td className="py-1.5 pr-2 font-medium text-ink-700">
                            {d.name}
                            <div className="mt-0.5 font-normal leading-snug text-slate-400">
                              {d.note}
                            </div>
                          </td>
                          <td className="py-1.5 pr-2 text-slate-600">{d.qtyHint}</td>
                          <td className="py-1.5 pr-2 text-slate-600">{d.priceHint}</td>
                          <td className="py-1.5 pr-2 text-right tabular-nums text-slate-600">
                            {d.periodFactor}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={applyTemplate}
                    disabled={!canApply}
                    className="btn-secondary"
                  >
                    <Sparkles className="h-4 w-4" />
                    套用驱动线模板
                  </button>
                  <span className="text-xs text-slate-500">
                    只生成「线名 + 期间系数」, 量价仍然留空 —— 由你按业务填。
                  </span>
                </div>
              </>
            )}
          </div>

          {/* 关键科目 */}
          <div className="rounded-md border border-ink-200 p-3">
            <div className="text-xs font-semibold text-ink-700">该行业的关键科目</div>
            <div className="mt-1.5 space-y-1">
              {view.keyAccounts.map((k) => (
                <div key={k.key} className="flex items-start gap-2 text-xs">
                  {k.filled ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        k.forecastInput ? 'text-amber-600' : 'text-slate-400'
                      }`}
                    />
                  )}
                  <span className="flex-1 leading-relaxed">
                    <span className="font-medium text-ink-700">{k.label}</span>
                    <span
                      className={`ml-1 rounded px-1 py-0.5 text-[10px] ${
                        k.filled
                          ? 'bg-emerald-50 text-emerald-700'
                          : k.forecastInput
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-paper-100 text-slate-500'
                      }`}
                    >
                      {k.filled ? '已录' : '未录'}
                    </span>
                    <span className="text-slate-500"> · {k.note}</span>
                    {!k.filled && (
                      <span className={k.forecastInput ? 'text-amber-600' : 'text-slate-400'}>
                        {k.forecastInput
                          ? ' —— 没录, 引擎只能用兜底假设硬推, 预测会失真'
                          : ' —— 没录, 资产负债可能对不上'}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 特别注意 */}
          {view.cautions.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50/60 p-3">
              <div className="text-xs font-semibold text-amber-900">特别注意</div>
              <ul className="mt-1 space-y-0.5 text-xs leading-relaxed text-amber-900/90">
                {view.cautions.map((c) => (
                  <li key={c}>· {c}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* ---------------- 换行业要改哪几层(方法论 6.1) ---------------- */}
      <details className="mt-3 rounded-md border border-ink-200">
        <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-ink-700">
          换行业时真正要替换的东西(四层输入清单)
        </summary>
        <div className="overflow-x-auto border-t border-ink-200 p-3">
          <table className="w-full min-w-[640px] text-xs">
            <thead>
              <tr className="border-b border-ink-200 text-left text-slate-500">
                <th className="py-1.5 pr-2 font-medium">层</th>
                <th className="py-1.5 pr-2 font-medium">源模型里是什么</th>
                <th className="py-1.5 pr-2 font-medium">换行业时的动作</th>
                <th className="py-1.5 pr-2 font-medium">平台里对应</th>
                <th className="py-1.5 pr-2 font-medium">工作量</th>
              </tr>
            </thead>
            <tbody>
              {view.layers.map((l) => (
                <tr key={l.layer} className="border-b border-ink-100 align-top">
                  <td className="py-1.5 pr-2 font-medium text-ink-700">{l.layer}</td>
                  <td className="py-1.5 pr-2 text-slate-600">{l.content}</td>
                  <td className="py-1.5 pr-2 text-slate-600">{l.action}</td>
                  <td className="py-1.5 pr-2 text-slate-600">{l.platform}</td>
                  <td className="py-1.5 pr-2 text-slate-500">{l.effort}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-3 text-xs font-semibold text-ink-700">
            移植时最容易忽略的细节
          </div>
          <div className="mt-1 space-y-1">
            {view.portingNotes.map((n) => (
              <div key={n.title} className="text-xs leading-relaxed">
                <span className="font-medium text-ink-700">{n.title}</span>
                <span
                  className={`ml-1 rounded px-1 py-0.5 text-[10px] ${
                    n.handled
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {n.handled ? '平台已处理' : '需人工确认'}
                </span>
                <span className="ml-1 text-slate-600">{n.detail}</span>
              </div>
            ))}
          </div>

          <ul className="mt-3 space-y-0.5 border-t border-ink-100 pt-2 text-[11px] leading-relaxed text-slate-500">
            {view.notes.map((n) => (
              <li key={n}>· {n}</li>
            ))}
          </ul>
        </div>
      </details>
    </div>
  );
}
