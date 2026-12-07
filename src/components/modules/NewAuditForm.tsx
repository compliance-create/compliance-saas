'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { INDUSTRY_CODES, INDUSTRY_LABELS } from '@/lib/industry-codes';

/**
 * 「启动一次新审核」表单。
 *
 * ⚠⚠⚠ **所属行业是受控的**(2026-12-07 第三十五版):
 *   以前这个组件自己管 `industryCode` 的 state, 还用 useEffect 从 URL/cookie 预填;
 *   而模块页顶部的统计卡片是**服务端**按另一套来源(query→cookie→资料)算的
 *   → 用户在下拉框换行业, 卡片数字**不动**(线上真实投诉)。
 *   现在行业由**父组件**(IndustryConsole)持有, 本表单只负责:
 *     ① 显示父组件给的值;
 *     ② 用户改了就上报给父组件(卡片与提交内容永远是同一个行业)。
 *
 * ⚠ 初始值由**服务端**传下来(已经按 query → cookie → 用户资料 算好),
 *   所以不再需要 useEffect 预填 —— SSR 首帧与客户端首帧天然一致,
 *   也不会出现「服务端渲染 general、客户端首帧 catering」的水合不一致。
 */
export function NewAuditForm({
  moduleSlug,
  industryCode,
  onIndustryChange,
}: {
  moduleSlug: string;
  industryCode: string;
  onIndustryChange: (code: string) => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    revenueCents: 50000000, // 50 万
    grossMargin: 0.4,
    headcount: 10,
    avgSalaryCents: 800000, // 8000
    companyName: '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch('/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moduleSlug, ...form, industryCode }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      setError(j.error?.formErrors?.[0] ?? '启动失败');
      setLoading(false);
      return;
    }
    const j = await res.json();
    router.push(`/dashboard/audit/${j.runId}`);
  }

  return (
    <div className="card p-6">
      <h2 className="text-lg font-semibold">启动一次新审核</h2>
      <p className="mt-1 text-sm text-slate-600">
        先填写公司基本信息, 量化引擎会基于《行业分析方法论》把每一项风险折算到你的营收/利润。
      </p>
      <form onSubmit={onSubmit} className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label className="label">公司名称(可选)</label>
          <input
            className="input"
            value={form.companyName}
            onChange={(e) => setForm({ ...form, companyName: e.target.value })}
          />
        </div>
        <div>
          <label className="label">所属行业</label>
          <select
            className="input"
            value={industryCode}
            onChange={(e) => onIndustryChange(e.target.value)}
          >
            {/* ⚠ 选项从 industry-codes.ts 单一数据源来。
                之前这里是写死的 5 个, 和落地页的 6 个行业对不上
                (food ≠ catering, 而且缺 retail / service 两个行业根本选不到)。 */}
            {INDUSTRY_CODES.map((code) => (
              <option key={code} value={code}>
                {INDUSTRY_LABELS[code]}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">
            选了行业, 审核清单会额外带上该行业的专属风险项(通用项一条不少);
            上面的统计卡片会<strong>跟着这个选择一起变</strong>。
          </p>
        </div>
        <div>
          <label className="label">年营收(元)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={form.revenueCents / 100}
            onChange={(e) => setForm({ ...form, revenueCents: Number(e.target.value) * 100 })}
          />
        </div>
        <div>
          <label className="label">毛利率(0~1)</label>
          <input
            className="input"
            type="number"
            step={0.05}
            min={0}
            max={1}
            value={form.grossMargin}
            onChange={(e) => setForm({ ...form, grossMargin: Number(e.target.value) })}
          />
        </div>
        <div>
          <label className="label">员工数(人)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={form.headcount}
            onChange={(e) => setForm({ ...form, headcount: Number(e.target.value) })}
          />
        </div>
        <div>
          <label className="label">平均月薪(元)</label>
          <input
            className="input"
            type="number"
            min={0}
            value={form.avgSalaryCents / 100}
            onChange={(e) => setForm({ ...form, avgSalaryCents: Number(e.target.value) * 100 })}
          />
        </div>
        {error && <div className="md:col-span-2 text-sm text-risk-high">{error}</div>}
        <div className="md:col-span-2">
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? '启动中...' : '开始审核'}
          </button>
        </div>
      </form>
    </div>
  );
}
