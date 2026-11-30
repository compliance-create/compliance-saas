import { Suspense } from 'react';
import { getPlan } from '@/lib/plans';
import LoginForm from './login-form';

/**
 * 登录页(服务端组件)
 *
 * ⚠ 为什么要拆成「RSC 薄壳 + 客户端表单」(2026-11-19 · 报告 #15 口径统一):
 *   试用天数要显示**实际生效**的天数, 唯一数据源是 src/lib/plans.ts
 *   (读 env TRIAL_DAYS, 默认 3)。客户端组件里非 NEXT_PUBLIC_ 的
 *   process.env 不会被打进包 —— 在客户端直接取会拿到默认值, 与服务端渲染
 *   出来的天数不一致 → hydration mismatch。
 *   所以这里在服务端读出真实天数, 当 props 传给客户端表单。
 */
export default function LoginPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <Suspense fallback={<div className="text-slate-400">加载中…</div>}>
        <LoginForm trialDays={getPlan('TRIAL').durationDays} />
      </Suspense>
    </main>
  );
}
