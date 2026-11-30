'use client';
import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { describeLoginError } from '@/lib/login-error';

/**
 * 登录表单(客户端)
 *
 * ⚠ 为什么拆出来(2026-11-19 · 报告 #15 口径统一):
 *   试用天数要显示**实际生效**的天数, 唯一数据源是 src/lib/plans.ts
 *   (读 env TRIAL_DAYS, 默认 3)。而客户端组件里非 NEXT_PUBLIC_ 的
 *   process.env **不会被打进包** —— 在这里直接 getPlan('TRIAL') 会拿到
 *   默认值, 与服务端渲染出来的天数不一致 → hydration mismatch。
 *   所以: 天数由服务端组件 (app/(auth)/login/page.tsx) 读出来, 当 props 传进来。
 */
export default function LoginForm({ trialDays }: { trialDays: number }) {
  const router = useRouter();
  const search = useSearchParams();
  const callbackUrl = search.get('callbackUrl') ?? '/dashboard';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await signIn('credentials', {
      email,
      password,
      redirect: false,
    });
    setLoading(false);
    if (res?.error) {
      // code 区分「被限流」和「密码错」:
      //   rate_limited_<秒> → "登录失败次数过多, 请 N 分钟后再试"
      //   其他 / 无 code     → "登录失败: 邮箱或密码错误"
      setError(describeLoginError(res.code));
    } else {
      router.push(callbackUrl);
    }
  }

  return (
    <div className="w-full max-w-md card p-8">
      <h1 className="text-2xl font-semibold text-slate-900">登录</h1>
      <p className="mt-1 text-sm text-slate-500">
        还没有账号?
        <a href="/register" className="ml-1 text-brand-600 hover:underline">
          免费试用 {trialDays} 天
        </a>
      </p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <div>
          <label className="label">邮箱</label>
          <input
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label">密码</label>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && <div className="text-sm text-risk-high">{error}</div>}
        <button type="submit" className="btn-primary w-full" disabled={loading}>
          {loading ? '登录中...' : '登录'}
        </button>
      </form>
      <div className="mt-4 text-center text-sm">
        没有账号?{' '}
        <Link href="/register" className="text-brand-600 hover:underline">
          免费试用
        </Link>
      </div>
    </div>
  );
}
