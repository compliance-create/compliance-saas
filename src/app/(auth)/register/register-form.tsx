'use client';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import Link from 'next/link';
import { describeLoginError, parseRateLimited } from '@/lib/login-error';
import { describePasswordPolicy } from '@/lib/password-policy';

/**
 * 注册表单(客户端)
 *
 * ⚠ 为什么拆出来(2026-11-19 · 报告 #15 口径统一):
 *   试用天数要显示**实际生效**的天数, 唯一数据源是 src/lib/plans.ts
 *   (读 env TRIAL_DAYS, 默认 3)。客户端组件里非 NEXT_PUBLIC_ 的
 *   process.env **不会被打进包** —— 在这里直接 getPlan('TRIAL') 会拿到
 *   默认值, 与服务端渲染出来的天数不一致 → hydration mismatch。
 *   所以: 天数由服务端组件 (app/(auth)/register/page.tsx) 读出来, 当 props 传进来。
 */
export default function RegisterForm({ trialDays }: { trialDays: number }) {
  const router = useRouter();
  const [form, setForm] = useState({
    email: '',
    password: '',
    name: '',
    companyName: '',
    industryCode: 'general',
  });
  const [captchaId, setCaptchaId] = useState('');
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captchaImg, setCaptchaImg] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 拉取图形验证码 (2026-11-08, 问题 #5): 注册必须有真人验证
  const loadCaptcha = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/captcha', { cache: 'no-store' });
      const j = await res.json();
      if (!res.ok) {
        setCaptchaImg('');
        setCaptchaId('');
        return;
      }
      setCaptchaId(j.id);
      setCaptchaImg(j.imageDataUrl);
      setCaptchaAnswer('');
    } catch {
      setCaptchaImg('');
      setCaptchaId('');
    }
  }, []);

  useEffect(() => {
    void loadCaptcha();
  }, [loadCaptcha]);

  /**
   * ⚠ 2026-11-19 · 报告 #12(注册接口可枚举邮箱)带来的文案口径变化:
   *   接口现在对「邮箱已存在」和「注册成功」返回**完全相同**的响应,
   *   外部无法区分。所以前端**不能再说「注册成功」** ——
   *   那个邮箱可能早就开过号, 这次只是又提交了一次请求。
   *   统一改成中性表述, 与后端 REGISTER_ACCEPTED 的文案对齐。
   */
  const ACCEPTED_HINT = '已提交注册请求。若该邮箱此前已开通账号, 请直接用原密码登录。';

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!captchaId) {
      setError('验证码加载中, 请稍候重试');
      return;
    }
    setLoading(true);
    setError(null);
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, captchaId, captchaAnswer }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      const e = j.error;
      const msg =
        typeof e === 'string'
          ? e
          : e?.formErrors?.[0]
          ?? e?.fieldErrors?.email?.[0]
          ?? e?.fieldErrors?.password?.[0]
          // ⚠ 2026-11-13 补: 原来只取 email/password, **从不取验证码字段** →
          //   验证码缺失时用户看到的是「注册失败」而不是「请输入验证码」。
          ?? e?.fieldErrors?.captchaId?.[0]
          ?? e?.fieldErrors?.captchaAnswer?.[0]
          ?? e?.fieldErrors?.name?.[0]
          ?? e?.fieldErrors?.companyName?.[0]
          ?? j.message
          ?? '注册失败';
      setError(msg);
      setLoading(false);
      // 验证码一次性消费, 无论对错都得换一张
      void loadCaptcha();
      return;
    }
    // 自动登录
    const r2 = await signIn('credentials', {
      email: form.email,
      password: form.password,
      redirect: false,
    });
    setLoading(false);
    if (r2?.error) {
      // 自动登录没成。如果是被登录限流挡住的, 把「请 N 分钟后再试」带上,
      // 别让用户以为是密码错了(其实密码刚设好)。
      setError(
        parseRateLimited(r2.code) !== null
          ? `${ACCEPTED_HINT}(自动登录失败: ${describeLoginError(r2.code)})`
          : `${ACCEPTED_HINT}(自动登录未成功, 请手动登录)`,
      );
      router.push('/login');
    } else {
      router.push('/dashboard');
    }
  }

  // 密码要求 —— 直接读服务端口令策略的单一数据源, 不在前端另抄一份
  const passwordPolicy = describePasswordPolicy();

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50 px-4 py-12">
      {/* ⚠ 埋点组件在页面文件里(register/page.tsx), 不在这里 ——
          渠道落地页守卫是按「页面文件里有没有 TrackPageView」判定的。 */}
      <div className="w-full max-w-md card p-8">
        <h1 className="text-2xl font-semibold text-slate-900">免费试用 {trialDays} 天</h1>
        <p className="mt-1 text-sm text-slate-500">无需信用卡, 立即拿到全部模块的试用权限</p>
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div>
            <label className="label">邮箱</label>
            <input
              className="input"
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div>
            <label className="label">
              密码(至少 {passwordPolicy.minLength} 位, 不要用常见密码或连续数字)
            </label>
            <input
              className="input"
              type="password"
              required
              minLength={passwordPolicy.minLength}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
            <p className="mt-1 text-xs text-slate-400">{passwordPolicy.rules.join('; ')}</p>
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
            <label className="label">验证码</label>
            <div className="flex items-center gap-3">
              <input
                className="input flex-1"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                required
                placeholder="输入图中 4 位数字"
                value={captchaAnswer}
                onChange={(e) => setCaptchaAnswer(e.target.value)}
              />
              {captchaImg ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={captchaImg}
                  alt="图形验证码"
                  className="h-11 w-32 cursor-pointer rounded border border-slate-200"
                  onClick={() => void loadCaptcha()}
                  title="点击刷新"
                />
              ) : (
                <button
                  type="button"
                  className="btn-secondary h-11 whitespace-nowrap"
                  onClick={() => void loadCaptcha()}
                >
                  获取验证码
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400">看不清? 点击图片可刷新</p>
          </div>
          {error && <div className="text-sm text-risk-high">{error}</div>}
          <button type="submit" className="btn-primary w-full" disabled={loading}>
            {loading ? '注册中...' : '注册并开始试用'}
          </button>
        </form>
        <div className="mt-4 text-center text-sm">
          已有账号?{' '}
          <Link href="/login" className="text-brand-600 hover:underline">
            登录
          </Link>
        </div>
      </div>
    </main>
  );
}
