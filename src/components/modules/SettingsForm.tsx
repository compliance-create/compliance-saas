'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Trash2 } from 'lucide-react';
import { INDUSTRY_CODES, INDUSTRY_LABELS, normalizeIndustryCode } from '@/lib/industry-codes';
import { accountConfirmSuffix, accountDisplayMask, maskEmail } from '@/lib/account-identifier';

export function SettingsForm({
  user,
  assumption,
}: {
  user: {
    name: string | null;
    email: string | null;
    phone: string | null;
    idCard: string | null;
    unifiedCreditCode: string | null;
    companyName: string | null;
    industryCode: string | null;
  };
  assumption: {
    revenueCents: number;
    grossMargin: number;
    headcount: number;
    avgSalaryCents: number;
    industryCode: string;
  } | null;
}) {
  const router = useRouter();
  // ⚠ 显式声明 industryCode 为 string:
  //   normalizeIndustryCode 的返回值是字面量联合类型, 直接用会让
  //   <select onChange> 里的普通 string 赋不进去(TS2322)。
  const [form, setForm] = useState<{
    name: string;
    companyName: string;
    industryCode: string;
    revenueCents: number;
    grossMargin: number;
    headcount: number;
    avgSalaryCents: number;
  }>({
    name: user.name ?? '',
    companyName: user.companyName ?? '',
    // ⚠ 存量用户的 industryCode 可能是 'food'(旧体系), 必须归一化,
    //   否则 <select value="food"> 在选项里找不到 → 浏览器显示空白,
    //   看着像"没设置行业"。
    industryCode: normalizeIndustryCode(user.industryCode ?? 'general'),
    revenueCents: assumption?.revenueCents ?? 50000000,
    grossMargin: assumption?.grossMargin ?? 0.4,
    headcount: assumption?.headcount ?? 10,
    avgSalaryCents: assumption?.avgSalaryCents ?? 800000,
  });
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ---- 注销账号 ----
  const [showDelete, setShowDelete] = useState(false);
  // ⚠ 2026-12-08 · 第三十六版: 确认码从「整个邮箱」改成「账号标识末 4 位」。
  //   账号标识可能是 18 位身份证号 —— 要用户逐字敲一遍既折磨,
  //   又逼着页面把完整身份证号显示出来。末 4 位足够防手滑。
  const [confirmCode, setConfirmCode] = useState('');
  const [deleting, setDeleting] = useState(false);

  // 账号标识的脱敏展示(手机号/身份证号/信用代码/邮箱, 取第一个有的)
  const identifierMask = accountDisplayMask(user);
  // 注销确认码: 末 4 位(服务端算好后下发, 不含完整标识)
  const confirmSuffix = accountConfirmSuffix(user);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setSaved(false);
    setError(null);
    // ⚠ 2026-11-19 安全整改(高风险 #3): 这里以前是一段 setTimeout 假动作,
    //   保存按钮根本不落库。现在真的写库(更正权)。
    try {
      const res = await fetch('/api/users/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          companyName: form.companyName,
          industryCode: form.industryCode,
          assumption: {
            revenueCents: form.revenueCents,
            grossMargin: form.grossMargin,
            headcount: form.headcount,
            avgSalaryCents: form.avgSalaryCents,
          },
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        setError(j.message ?? j.error ?? '保存失败');
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      router.refresh();
    } catch {
      setError('网络错误, 请稍后重试');
    } finally {
      setLoading(false);
    }
  }

  async function onDelete() {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch('/api/users/me/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmCode }),
      });
      const j = await res.json();
      if (!res.ok) {
        setError(j.message ?? j.error ?? '注销失败');
        setDeleting(false);
        return;
      }
      // 账号已注销 → 回登录页
      router.push('/login');
      router.refresh();
    } catch {
      setError('网络错误, 请稍后重试');
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <form onSubmit={onSubmit} className="card p-6 space-y-4">
        <div className="text-sm text-slate-500">
          登录账号: {identifierMask || '未设置'}
          {/* ⚠ 2026-12-08 · 第三十六版: 邮箱也**脱敏**显示 ——
              注销区写着「完整标识不会显示在页面上」, 顶上却摆着完整邮箱,
              自相矛盾; 而且这里就是"页面上不出现完整标识"那条纪律的落点。
              (用户仍能在「导出我的全部数据」里拿到自己的完整邮箱) */}
          {user.email ? (
            <span className="ml-2 text-xs text-slate-400">邮箱: {maskEmail(user.email)}</span>
          ) : null}
        </div>
        <div>
          <label className="label">姓名</label>
          <input
            className="input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div>
          <label className="label">公司 / 店铺名称</label>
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
                之前这里写死 5 个选项, 和落地页的 6 个行业对不上
                (food ≠ catering, 而且缺 retail / service 两个行业根本选不到)。 */}
            {INDUSTRY_CODES.map((code) => (
              <option key={code} value={code}>
                {INDUSTRY_LABELS[code]}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">
            选定行业后, 劳动用工审核清单会额外带上该行业的专属风险项(通用项一条不少)。
          </p>
        </div>
        <div className="pt-2 border-t border-slate-200">
          <div className="text-sm font-medium">行业假设(用于量化引擎)</div>
          <div className="text-xs text-slate-500 mb-3">
            这些数据将作为《行业分析方法论》中"折现率/净产出"计算的输入。
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">年营收(元)</label>
              <input
                className="input"
                type="number"
                value={form.revenueCents / 100}
                onChange={(e) =>
                  setForm({ ...form, revenueCents: Number(e.target.value) * 100 })
                }
              />
            </div>
            <div>
              <label className="label">毛利率(0~1)</label>
              <input
                className="input"
                type="number"
                step={0.05}
                value={form.grossMargin}
                onChange={(e) => setForm({ ...form, grossMargin: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">员工数</label>
              <input
                className="input"
                type="number"
                value={form.headcount}
                onChange={(e) => setForm({ ...form, headcount: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">平均月薪(元)</label>
              <input
                className="input"
                type="number"
                value={form.avgSalaryCents / 100}
                onChange={(e) =>
                  setForm({ ...form, avgSalaryCents: Number(e.target.value) * 100 })
                }
              />
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? '保存中...' : '保存'}
          </button>
          {saved && <span className="text-sm text-emerald-600">已保存 ✓</span>}
          {error && <span className="text-sm text-risk-high">{error}</span>}
        </div>
      </form>

      {/* ---- 查阅权: 数据导出 ---- */}
      <div className="card p-6">
        <h2 className="text-lg font-semibold">我的数据</h2>
        <p className="text-sm text-slate-600 mt-1">
          依据《个人信息保护法》, 你有权查阅并获取平台保存的与你有关的个人数据。
        </p>
        <a
          href="/api/users/me/export"
          className="btn-secondary mt-4 inline-flex items-center gap-2"
        >
          <Download className="h-4 w-4" />
          导出我的全部数据(JSON)
        </a>
      </div>

      {/* ---- 删除权: 注销账号 ---- */}
      <div className="card p-6 border-red-200">
        <h2 className="text-lg font-semibold text-risk-high">注销账号</h2>
        <p className="text-sm text-slate-600 mt-1">
          注销后, 你的审核记录、报告、财务模型、AI 问答、合同审阅等全部数据将被删除,
          账号无法恢复。依据《个人信息保护法》, 注销即视为撤回全部授权。
        </p>
        {!showDelete ? (
          <button
            type="button"
            onClick={() => setShowDelete(true)}
            className="btn-secondary mt-4 inline-flex items-center gap-2 text-risk-high"
          >
            <Trash2 className="h-4 w-4" />
            注销账号
          </button>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="text-sm text-slate-700">
              请输入账号标识末 4 位 <strong>{confirmSuffix || '—'}</strong> 以确认注销。
            </div>
            <p className="text-xs text-slate-500">
              账号标识: {identifierMask || '未设置'} · 完整标识不会显示在页面上, 也无需完整输入。
            </p>
            <input
              className="input"
              type="text"
              placeholder={confirmSuffix}
              value={confirmCode}
              onChange={(e) => setConfirmCode(e.target.value)}
            />
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onDelete}
                disabled={deleting || !confirmSuffix || confirmCode.trim().toUpperCase() !== confirmSuffix}
                className="btn-primary inline-flex items-center gap-2"
              >
                <Trash2 className="h-4 w-4" />
                {deleting ? '注销中...' : '确认注销(不可恢复)'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowDelete(false);
                  setConfirmCode('');
                }}
                className="btn-secondary"
              >
                取消
              </button>
            </div>
          </div>
        )}
        {error && showDelete && <div className="mt-3 text-sm text-risk-high">{error}</div>}
      </div>
    </div>
  );
}
