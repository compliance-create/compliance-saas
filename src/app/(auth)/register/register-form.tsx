'use client';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import Link from 'next/link';
import { describeLoginError, parseRateLimited } from '@/lib/login-error';
import { describePasswordPolicy } from '@/lib/password-policy';
import { INDUSTRY_CODES, INDUSTRY_LABELS } from '@/lib/industry-codes';
import {
  ACCOUNT_TYPE_LABELS,
  ACCOUNT_TYPE_PLACEHOLDER,
  ACCOUNT_TYPES,
  type AccountType,
} from '@/lib/account-identifier';

/**
 * 注册表单(客户端)
 *
 * ⚠ 为什么拆出来(2026-11-19 · 报告 #15 口径统一):
 *   试用天数要显示**实际生效**的天数, 唯一数据源是 src/lib/plans.ts
 *   (读 env TRIAL_DAYS, 默认 3)。客户端组件里非 NEXT_PUBLIC_ 的
 *   process.env **不会被打进包** —— 在这里直接 getPlan('TRIAL') 会拿到
 *   默认值, 与服务端渲染出来的天数不一致 → hydration mismatch。
 *   所以: 天数由服务端组件 (app/(auth)/register/page.tsx) 读出来, 当 props 传进来。
 *
 * ⚠⚠⚠ 2026-12-08 · 第三十六版: 表单按用户给的截图重做
 *   1. 三档 Tab: 个人用户 / 律师用户 / 法人用户
 *   2. 每档**一个**标识输入框:
 *      · 个人 / 律师: 「请输入手机号/居民身份证号」(二选一, 不强制两个都填)
 *      · 法人: 「请输入统一社会信用代码」
 *   3. 密码 + 图形验证码
 *   4. **不再要邮箱** —— 这是「注册过于复杂」的根源之一。
 *      邮箱现在可空(见 prisma/schema.prisma), 存量账号仍可用邮箱登录。
 *
 * ⚠ 前端只做提示, 服务端才是硬闸门:
 *   前端校验走 src/lib/account-identifier.ts(与后端同一份),
 *   但真正的拒绝在 POST /api/auth/register。
 */
export default function RegisterForm({ trialDays }: { trialDays: number }) {
  const router = useRouter();
  const [accountType, setAccountType] = useState<AccountType>('personal');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [industryCode, setIndustryCode] = useState('general');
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
   *   接口现在对「账号已存在」和「注册成功」返回**完全相同**的响应,
   *   外部无法区分。所以前端**不能再说「注册成功」** ——
   *   那个账号可能早就开过, 这次只是又提交了一次请求。
   *   统一改成中性表述, 与后端 REGISTER_ACCEPTED 的文案对齐。
   */
  const ACCEPTED_HINT = '已提交注册请求。若该账号此前已开通, 请直接用原密码登录。';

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
      body: JSON.stringify({
        accountType,
        identifier,
        password,
        name,
        companyName,
        industryCode,
        captchaId,
        captchaAnswer,
      }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      const e = j.error;
      const msg =
        typeof e === 'string'
          ? e
          : e?.formErrors?.[0]
          ?? e?.fieldErrors?.identifier?.[0]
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
    // ⚠ 2026-12-08: 用**刚提交的标识**登录, 不再用邮箱(邮箱现在可能压根没有)
    const r2 = await signIn('credentials', {
      identifier,
      password,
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

        {/* 三档 Tab —— 用户截图里的第一行 */}
        <div className="mt-6 grid grid-cols-3 border-b border-slate-200">
          {ACCOUNT_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setAccountType(t)}
              className={
                'py-2.5 text-sm transition-colors ' +
                (accountType === t
                  ? 'border-b-2 border-brand-600 font-medium text-brand-700'
                  : 'text-slate-500 hover:text-slate-700')
              }
            >
              {ACCOUNT_TYPE_LABELS[t]}
            </button>
          ))}
        </div>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div>
            <label className="label">
              {accountType === 'corporate' ? '统一社会信用代码' : '手机号 / 居民身份证号'}
            </label>
            <input
              className="input"
              type="text"
              required
              inputMode={accountType === 'corporate' ? 'text' : 'text'}
              autoComplete="username"
              placeholder={ACCOUNT_TYPE_PLACEHOLDER[accountType]}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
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
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="mt-1 text-xs text-slate-400">{passwordPolicy.rules.join('; ')}</p>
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

          {/* ⚠ 姓名 / 公司 / 行业 收进「可选项」——
              注册是**为了拿到试用资格**, 这些信息在设置页随时能补,
              放在注册页只会把表单变长(这正是用户嫌「过于复杂」的地方)。 */}
          <details className="rounded border border-slate-200 px-3 py-2">
            <summary className="cursor-pointer text-sm text-slate-600">
              补充信息(选填, 稍后可在「设置」里填)
            </summary>
            <div className="mt-3 space-y-3">
              <div>
                <label className="label">姓名</label>
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <label className="label">公司 / 店铺名称</label>
                <input
                  className="input"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                />
              </div>
              <div>
                <label className="label">所属行业</label>
                <select
                  className="input"
                  value={industryCode}
                  onChange={(e) => setIndustryCode(e.target.value)}
                >
                  {/* ⚠ 选项从 industry-codes.ts 单一数据源来 —— 别在这里另抄一份 */}
                  {INDUSTRY_CODES.map((code) => (
                    <option key={code} value={code}>
                      {INDUSTRY_LABELS[code]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </details>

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
