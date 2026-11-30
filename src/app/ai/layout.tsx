// =====================================================
// /ai/* 服务端权限门
// =====================================================
// 背景 (2026-10-15): /ai/contract-review 整页是 'use client' 客户端组件,
// 自己不做任何鉴权; 又因为它不在 (dashboard) 路由组里,
// 也就吃不到 dashboard/layout.tsx 的 requireUser()。
// 结果: 未登录访客可以直接打开审阅页, 看到完整表单 + 示例合同 + 上传入口。
//
// 这里补一个 layout, 在服务端渲染前就把未登录用户送去 /login。
// 真正的边界仍在各自 API (route.ts 里都调了 requireUser),
// 这里只是提前挡住 UI —— 否则访客白填一遍合同全文才收到 401。
//
// 2026-11-08 追加: 订阅过期/未付费的用户也要挡住。
// 之前只在 API 层拦, 结果用户会看到完整表单、粘贴几百字合同全文,
// 点「开始 AI 审阅」才收到 403 —— 白填一遍还白等一次请求。
// 现在服务端渲染前就换成升级引导页。
// =====================================================
import { ReactNode } from 'react';
import Link from 'next/link';
import { Lock, Sparkles } from 'lucide-react';
import { requireUser, hasModuleAccess } from '@/lib/auth-helpers';
import { getAiQuotaUsage } from '@/lib/ai-quota';

export default async function AiLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  // /ai 下目前只有合同审阅, 归属 contract 模块
  const allowed = await hasModuleAccess(user.id, 'contract');

  if (!allowed) {
    return (
      <div className="p-6 md:p-8">
        <div className="card p-8 max-w-2xl mx-auto text-center">
          <div className="flex items-center justify-center gap-2 text-brand-600">
            <Lock className="h-5 w-5" />
            <span className="text-sm font-medium">需要有效订阅</span>
          </div>
          <h1 className="mt-4 text-2xl font-semibold">AI 合同审阅</h1>
          <p className="mt-2 text-sm text-slate-600">
            上传合同或粘贴合同全文, 自动识别当事人与金额, 标注风险点与缺失条款,
            并生成带批注的修订版 Word(原合同文字一字不改)。
          </p>
          <p className="mt-4 text-sm text-slate-500">
            试用已到期或尚未开通订阅。请前往「订阅管理」升级后继续使用。
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Link href="/dashboard/billing" className="btn-primary inline-flex items-center gap-1">
              <Sparkles className="h-4 w-4" />
              前往订阅管理
            </Link>
            <Link href="/pricing" className="btn-secondary">
              查看档位差异
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // 今日 AI 额度提示 (2026-11-08, 问题 #5)
  // 不显示会导致用户用着用着突然撞 429, 以为是故障。
  let quotaBar: ReactNode = null;
  try {
    const q = await getAiQuotaUsage(user.id);
    if (Number.isFinite(q.limit) && q.limit > 0) {
      const pct = Math.min(100, Math.round((q.used / q.limit) * 100));
      const low = q.remaining <= Math.max(1, Math.ceil(q.limit * 0.1));
      quotaBar = (
        <div
          className={`mb-4 rounded-lg border px-4 py-2 text-sm ${
            low
              ? 'border-amber-300 bg-amber-50 text-amber-800'
              : 'border-slate-200 bg-slate-50 text-slate-600'
          }`}
        >
          今日 AI 额度已用 {q.used} / {q.limit} 次, 剩余 {q.remaining} 次。
          {low && ' 额度即将用尽, 明日 0 点自动重置, 或前往「订阅管理」升级。'}
        </div>
      );
    }
  } catch {
    // 配额查询失败不影响主流程
  }

  return (
    <>
      {quotaBar}
      {children}
    </>
  );
}
