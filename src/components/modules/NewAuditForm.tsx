'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { INDUSTRY_CODES, INDUSTRY_LABELS, resolveIndustryCode } from '@/lib/industry-codes';
import { readIndustryCookie } from '@/lib/industry-cookie';

export function NewAuditForm({ moduleSlug }: { moduleSlug: string }) {
  const router = useRouter();
  const [form, setForm] = useState({
    revenueCents: 50000000, // 50 万
    grossMargin: 0.4,
    headcount: 10,
    avgSalaryCents: 800000, // 8000
    industryCode: 'general',
    companyName: '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ⚠ 从行业落地页进来时预填所属行业 (?industry=catering)
  //   用 useEffect 而不是 useState 的初始值: 后者会让 SSR 渲染的是 'general'、
  //   客户端首帧是真实行业 → hydration 不一致警告。
  //
  // ⚠⚠⚠ 2026-11-27 加 cookie 兜底: 未登录跳转会把 ?industry= **整个丢掉**
  //   (requireUser() 里 `redirect('/login')` 不带原路径) → 用户登录后从侧边栏进模块,
  //   URL 里没有行业 → 表单退回 'general' → 6 个行业看到的是同一份 79 项清单。
  //   cookie 记的是「最近看过的行业」, 跨登录跳转不丢。
  //   回落顺序(query → cookie)统一走 resolveIndustryCode, 别在这儿自己写。
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('industry');
    const code = resolveIndustryCode({ query: raw, cookie: readIndustryCookie() });
    if (code !== 'general') setForm((f) => ({ ...f, industryCode: code }));
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch('/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moduleSlug, ...form }),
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
            value={form.industryCode}
            onChange={(e) => setForm({ ...form, industryCode: e.target.value })}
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
            选了行业, 审核清单会额外带上该行业的专属风险项(通用项一条不少)。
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
