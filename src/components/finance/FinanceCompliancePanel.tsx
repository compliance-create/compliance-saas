'use client';

// =====================================================
// 财务模型 · 合规敞口面板 (2026-11-15)
// =====================================================
// 这是「风险 → 金额 → 现金流缺口」闭环的**输入端**:
//
//   审核引擎(已有) → 量化出年化损失(分)
//        ↓ 这里带入
//   年化合规敞口 + 一次性整改投入(模型单位)
//        ↓ 引擎跑两个情景
//   不整改: 现金什么时候撑不住 / 整改后: 几年回本
//
// ⚠ 三条纪律:
//   1. **平台不编金额**。敞口和整改投入都来自用户填的数或已完成的审核报告;
//      没有依据就留空, 引擎不给结论 —— 宁可少说, 不可说错。
//   2. **单位不换算**。这里填的和模型其它金额一个单位(元/万元/亿元),
//      只有「从报告带入」那一步会做 分 → 模型单位 的换算(units.ts 里的唯一一处)。
//   3. **口径只有一份**。引擎算出来的结果由 view.ts 统一取数,
//      屏幕和导出的 Excel 显示同一个数。
//
// 为什么整改投入要用户填:
//   整改成本没有通用公式 —— 补签 30 份合同、找律师、社保补缴, 金额差几十倍。
//   平台自己编一个系数, 等于替客户做决策。
// =====================================================

import { ShieldAlert } from 'lucide-react';
import { centsToModelUnit } from '@/lib/finance/units';
import type { ComplianceSource, FinanceAssumptions } from './finance-types';

export function FinanceCompliancePanel({
  assumptions,
  unit,
  sources = [],
  onChange,
}: {
  assumptions: FinanceAssumptions;
  unit: string;
  /** 可带入的审核报告 */
  sources: ComplianceSource[];
  onChange: (next: FinanceAssumptions) => void;
}) {
  const compliance = assumptions?.compliance;
  const exposure = compliance?.annual_exposure;
  const remediation = compliance?.remediation;

  function setCompliance(next: Record<string, unknown> | undefined) {
    const cur = { ...assumptions } as Record<string, unknown>;
    if (next === undefined) delete cur.compliance;
    else cur.compliance = next;
    onChange(cur as FinanceAssumptions);
  }

  /** 敞口输入 → 引擎要的 { annual_exposure } */
  function setExposure(text: string) {
    const t = text.trim();
    if (!t) {
      // 清空 = 不做合规对照(保留其它字段不动)
      if (!compliance) return;
      const { annual_exposure: _drop, ...rest } = compliance;
      setCompliance(Object.keys(rest).length ? rest : undefined);
      return;
    }
    const n = Number(t);
    if (!Number.isFinite(n) || n <= 0) return;
    setCompliance({
      ...compliance,
      annual_exposure: n,
    });
  }

  /** 整改投入输入 */
  function setRemediation(text: string) {
    const t = text.trim();
    if (!t) {
      const { remediation: _drop, ...rest } = compliance ?? {};
      setCompliance(Object.keys(rest).length ? rest : undefined);
      return;
    }
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) return;
    setCompliance({
      ...compliance,
      annual_exposure: exposure ?? 0,
      remediation: n,
    });
  }

  /** 从审核报告带入 */
  function applySource(id: string) {
    if (!id) {
      // 清除来源标记(金额保留, 用户可能手改过)
      const { source_report_id: _drop, label: _drop2, ...rest } = compliance ?? {};
      setCompliance(Object.keys(rest).length ? rest : undefined);
      return;
    }
    const src = sources.find((s) => s.id === id);
    if (!src) return;
    const amount = centsToModelUnit(src.totalImpactCents, unit);
    if (!Number.isFinite(amount) || amount <= 0) return;
    setCompliance({
      ...compliance,
      annual_exposure: amount,
      label: src.label,
      source_report_id: src.id,
    });
  }

  const currentSourceId = compliance?.source_report_id ?? '';

  return (
    <div className="card p-4">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-700">
        <ShieldAlert className="h-4 w-4 text-brand-600" />
        合规敞口与整改对照
      </div>
      <p className="mb-3 text-xs leading-relaxed text-slate-500">
        把审核量化的损失接进财务推演: 填入「年化合规敞口」后, 引擎会跑两个情景 ——
        <strong className="font-medium text-ink-700">不整改</strong>(每年都扣敞口, 看现金什么时候撑不住)
        与<strong className="font-medium text-ink-700">整改后</strong>(第一年扣一次性投入, 看几年回本)。
        金额单位跟模型一致, 平台不会替你猜数。
      </p>

      <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-ink-700" htmlFor="fc-exposure">
            年化合规敞口
          </label>
          <div className="flex items-center gap-1">
            <input
              id="fc-exposure"
              type="number"
              className="input"
              min={0}
              step="any"
              value={exposure != null ? String(exposure) : ''}
              placeholder="不填则不做对照"
              onChange={(e) => setExposure(e.target.value)}
            />
            <span className="text-xs text-slate-500">{unit}</span>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">
            不整改的话, 每年会发生的合规损失(年化金额)
          </p>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-ink-700" htmlFor="fc-remediation">
            一次性整改投入
          </label>
          <div className="flex items-center gap-1">
            <input
              id="fc-remediation"
              type="number"
              className="input"
              min={0}
              step="any"
              disabled={exposure == null}
              value={remediation != null ? String(remediation) : ''}
              placeholder={exposure == null ? '先填敞口' : '不填则只算不整改'}
              onChange={(e) => setRemediation(e.target.value)}
            />
            <span className="text-xs text-slate-500">{unit}</span>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">
            {exposure == null
              ? '补签合同 / 律师费 / 社保补缴等, 一次性花掉的钱'
              : '补签合同 / 律师费 / 社保补缴等, 一次性花掉的钱'}
          </p>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-ink-700" htmlFor="fc-source">
            从审核报告带入
          </label>
          <select
            id="fc-source"
            className="input"
            value={currentSourceId}
            onChange={(e) => applySource(e.target.value)}
          >
            <option value="">手工填写</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label} · 年化 {formatCents(s.totalImpactCents)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">
            {sources.length
              ? '带入的是报告里的年化损失, 已换算成模型单位'
              : '还没有已完成的审核报告, 可以手工填'}
          </p>
        </div>
      </div>

      {compliance?.label && (
        <p className="mt-3 rounded-md bg-paper-100 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
          当前敞口来源: {compliance.label}
          {compliance.source_report_id ? '（可在「风险诊断」里回看该报告）' : ''}
        </p>
      )}
    </div>
  );
}

/** 分 → 「万元」这种读法(只给下拉选项看, 不是模型口径) */
function formatCents(cents: number): string {
  const yuan = cents / 100;
  if (Math.abs(yuan) >= 10000) return `${(yuan / 10000).toFixed(2)} 万元`;
  return `${yuan.toFixed(2)} 元`;
}
