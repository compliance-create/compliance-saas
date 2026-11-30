'use client';

// =====================================================
// 财务模型 · 录入数据面板
// =====================================================
// 表格按科目字典的分组拆成几张卡: 每组一张卡, 卡内行=科目、列=年份。
// 输入只改本地草稿(draft), 不发请求; 点「保存」才 PATCH, 「计算」才跑引擎。
// =====================================================

import { AlertTriangle, Calculator, CheckCircle2, Save, Plus, X } from 'lucide-react';
import {
  FINANCE_ACCOUNTS,
  FINANCE_GROUP_META,
  accountsOfGroup,
  type FinanceAccount,
} from '@/lib/finance/accounts';
import { formatAmount, unitScale } from './finance-format';
import { FinanceAssumptionsPanel } from './FinanceAssumptionsPanel';
import { FinanceIndustryPanel } from './FinanceIndustryPanel';
import { FinanceRevenueLinesPanel } from './FinanceRevenueLinesPanel';
import { FinanceCompliancePanel } from './FinanceCompliancePanel';
import type {
  ComplianceSource,
  Draft,
  FinanceAssumptions,
  FinanceResult,
} from './finance-types';

/**
 * 卡片顺序: 利润表先行, 其余按字典分组。
 *
 * ⚠ 利润表卡用 `group === 'income'` 判定而不是 `section === 'income'`:
 * 现金流量组的 cfo / capex 在字典里也标了 section='income'(它们是流量表科目),
 * 用 section 判定会把它们同时画进「利润表」和「现金流量」两张卡, 变成重复输入。
 */
const SECTIONS: Array<{ title: string; desc: string; accounts: FinanceAccount[] }> = [
  {
    title: '利润表',
    desc: `${FINANCE_GROUP_META.income.desc} · 收入/收益类填正数, 成本费用类也填正数金额(财务费用保留原符号, 负数表示利息收入多于利息支出)`,
    accounts: accountsOfGroup('income'),
  },
  {
    title: FINANCE_GROUP_META.working.label,
    desc: FINANCE_GROUP_META.working.desc,
    accounts: accountsOfGroup('working'),
  },
  {
    title: FINANCE_GROUP_META.longterm.label,
    desc: FINANCE_GROUP_META.longterm.desc,
    accounts: accountsOfGroup('longterm'),
  },
  {
    title: FINANCE_GROUP_META.capital.label,
    desc: FINANCE_GROUP_META.capital.desc,
    accounts: accountsOfGroup('capital'),
  },
  {
    title: FINANCE_GROUP_META.cashflow.label,
    desc: FINANCE_GROUP_META.cashflow.desc,
    accounts: accountsOfGroup('cashflow'),
  },
];

const LABEL_MAP = new Map(FINANCE_ACCOUNTS.map((a) => [a.key, a.label]));

export function FinanceEntryTable({
  modelId,
  name,
  unit,
  years,
  draft,
  assumptions,
  complianceSources,
  dirty,
  saving,
  running,
  result,
  onRename,
  onUnitChange,
  onAssumptionsChange,
  onChangeCell,
  onAddYear,
  onRemoveYear,
  onSave,
  onRun,
}: {
  /** 当前模型 id —— 只用来给「收入驱动线面板」当 key(换模型时重新挂载, 清掉本地草稿) */
  modelId: string;
  name: string;
  unit: string;
  years: string[];
  draft: Draft;
  assumptions: FinanceAssumptions;
  /** 可带入的审核报告(合规敞口来源) */
  complianceSources: ComplianceSource[];
  dirty: boolean;
  saving: boolean;
  running: boolean;
  result: FinanceResult | null;
  onRename: (name: string) => void;
  onUnitChange: (unit: string) => void;
  onAssumptionsChange: (next: FinanceAssumptions) => void;
  onChangeCell: (accountKey: string, year: string, text: string) => void;
  onAddYear: () => void;
  onRemoveYear: (year: string) => void;
  onSave: () => void;
  onRun: () => void;
}) {
  const missing = result?.missingAccounts ?? [];
  const balanceIssues = Object.entries(result?.checks.balance ?? {}).filter(
    ([, v]) => Math.abs(v) > 0.01,
  );

  return (
    <div className="space-y-4">
      {/* ---------------- 工具条 ---------------- */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[180px] flex-1">
            <label className="label" htmlFor="finance-model-name">
              模型名称
            </label>
            <input
              id="finance-model-name"
              className="input"
              value={name}
              maxLength={60}
              onChange={(e) => onRename(e.target.value)}
            />
          </div>
          <div className="w-32">
            <label className="label" htmlFor="finance-model-unit">
              金额单位
            </label>
            <select
              id="finance-model-unit"
              className="select"
              value={unit}
              onChange={(e) => onUnitChange(e.target.value)}
            >
              <option value="元">元</option>
              <option value="万元">万元</option>
              <option value="亿元">亿元</option>
            </select>
          </div>

          <div className="ml-auto flex items-center gap-2 self-end">
            <span
              className={`flex items-center gap-1 text-xs ${
                dirty ? 'text-amber-600' : 'text-slate-400'
              }`}
            >
              {dirty ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5" />
                  有未保存的修改
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  已保存
                </>
              )}
            </span>
            <button
              type="button"
              onClick={onSave}
              disabled={saving || running}
              className="btn-secondary"
            >
              <Save className="h-4 w-4" />
              {saving ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              onClick={onRun}
              disabled={running || saving}
              className="btn-primary"
            >
              <Calculator className="h-4 w-4" />
              {running ? '计算中…' : '计算'}
            </button>
          </div>
        </div>

        {/* 年度管理 */}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
          <span className="text-xs text-slate-500">年度</span>
          {years.length === 0 && (
            <span className="text-xs text-amber-600">
              还没有年度, 点右边「增加年份」开始录入
            </span>
          )}
          {years.map((y) => (
            <span
              key={y}
              className="inline-flex items-center gap-1 rounded-full border border-ink-200 bg-paper-100 px-2.5 py-0.5 text-xs text-ink-700"
            >
              {y}
              <button
                type="button"
                onClick={() => onRemoveYear(y)}
                className="text-slate-400 transition hover:text-risk-high"
                title={`删除 ${y} 年(该年所有数据清空)`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={onAddYear}
            className="btn-ghost px-2 py-1 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            增加年份
          </button>
        </div>
      </div>

      {/* ---------------- 预测假设 ---------------- */}
      <FinanceAssumptionsPanel
        assumptions={assumptions}
        onChange={onAssumptionsChange}
      />

      {/* ---------------- 行业适配(方法论第六章) ---------------- */}
      {/* 放在收入驱动线之前: 读起来是「选行业 → 套驱动线模板 → 往下填量价」 */}
      <FinanceIndustryPanel
        assumptions={assumptions}
        draft={draft}
        onChange={onAssumptionsChange}
      />

      {/* ---------------- 收入驱动线(量价拆解) ---------------- */}
      {/* key={modelId}: 换模型时重新挂载, 本地草稿不会串到别的模型上 */}
      <FinanceRevenueLinesPanel
        key={modelId}
        assumptions={assumptions}
        unit={unit}
        onChange={onAssumptionsChange}
      />

      {/* ---------------- 合规敞口与整改对照 ---------------- */}
      <FinanceCompliancePanel
        assumptions={assumptions}
        unit={unit}
        sources={complianceSources}
        onChange={onAssumptionsChange}
      />

      {/* ---------------- 分组录入表 ---------------- */}
      {years.length === 0 ? (
        <div className="card p-8 text-center">
          <p className="text-sm text-slate-600">
            先点「增加年份」建立年度列, 就能开始录入经营数据了。
          </p>
          <p className="mt-2 text-xs text-slate-400">
            录入口径: 收入/收益类填正数; 成本费用类填正数金额;
            财务费用保留原符号(负数 = 利息收入多于利息支出)。
          </p>
        </div>
      ) : (
        SECTIONS.map((section) => (
          <div key={section.title} className="card p-5">
            <h3 className="font-serif text-base font-semibold text-ink-700">
              {section.title}
            </h3>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
              {section.desc}
            </p>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-ink-200 text-left text-xs text-slate-500">
                    <th className="w-48 py-2 pr-3 font-medium">科目</th>
                    {years.map((y) => (
                      <th key={y} className="px-2 py-2 text-right font-medium">
                        {y}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {section.accounts.map((acc) => {
                    const cells = draft[acc.key] ?? {};
                    return (
                      <tr
                        key={acc.key}
                        className="border-b border-ink-100 last:border-0"
                      >
                        <td className="py-1.5 pr-3 align-top">
                          <div className="flex items-start gap-1">
                            {acc.core && (
                              <span
                                title="关键科目: 缺它只能做简表分析"
                                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500"
                              />
                            )}
                            <div className="min-w-0">
                              <span
                                className={
                                  acc.core
                                    ? 'font-semibold text-ink-700'
                                    : 'text-ink-700'
                                }
                              >
                                {acc.label}
                              </span>
                              {acc.derived && (
                                <span className="ml-1 text-xs text-slate-400">
                                  (可不填)
                                </span>
                              )}
                              {acc.hint && (
                                <div className="mt-0.5 text-xs leading-snug text-slate-400">
                                  {acc.hint}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        {years.map((y) => (
                          <td key={y} className="px-1 py-1.5">
                            <input
                              type="number"
                              step="any"
                              inputMode="decimal"
                              className="input px-2 py-1 text-right text-sm"
                              value={cells[y] ?? ''}
                              placeholder="—"
                              aria-label={`${acc.label} ${y}`}
                              onChange={(e) =>
                                onChangeCell(acc.key, y, e.target.value)
                              }
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}

      {/* ---------------- 引擎回执 ---------------- */}
      {(missing.length > 0 || balanceIssues.length > 0) && (
        <div className="card border-amber-300 bg-amber-50/60 p-4">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="space-y-2 text-xs text-amber-900">
              {missing.length > 0 && (
                <div>
                  <div className="font-medium">
                    还缺 {missing.length} 个关键科目, 当前只能做简表分析:
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {missing.map((k) => (
                      <span
                        key={k}
                        className="rounded-full border border-amber-300 bg-white px-2 py-0.5"
                      >
                        {LABEL_MAP.get(k) ?? k}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {balanceIssues.length > 0 && (
                <div>
                  <div className="font-medium">资产负债没平的年度:</div>
                  <ul className="mt-1 space-y-0.5">
                    {balanceIssues.map(([y, v]) => (
                      <li key={y}>
                        {y} 年资产 ≠ 负债 + 权益(差额 {formatAmount(v, unit)}{' '}
                        {unit}), 可能漏填科目
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {result && missing.length === 0 && balanceIssues.length === 0 && (
        <div className="card border-emerald-200 bg-emerald-50/50 p-4 text-xs text-emerald-800">
          关键科目齐全, 各年度资产负债也能对上 —— 当前是「三表联动」模式,
          预测精度比简表分析高得多。
        </div>
      )}

      <p className="text-xs text-slate-400">
        提示: 金额按「{unit}」录入
        {unit === '元'
          ? '(引擎内部单位无关, 展示即原值)'
          : `(1 ${unit} = ${unitScale(unit).toLocaleString('zh-CN')} 元)`}
        。引擎会先按历史数据倒推增长率、毛利率等假设, 再外推预测期。
      </p>
    </div>
  );
}
