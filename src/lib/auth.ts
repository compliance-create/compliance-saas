// NextAuth v5 (Auth.js) 配置
// 支持: 邮箱+密码 / 微信小程序(走 /api/wechat/mp-login,不通过 NextAuth)
import NextAuth, { CredentialsSignin, type DefaultSession } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { prisma } from './prisma';
import { checkRateLimit, getClientIp, resetRateLimit, LOGIN_FAIL_RULE } from './rate-limit';
import { buildRateLimitedCode } from './login-error';
import { parseSourceCookie, parseVisitorCookie, trackEvent } from './track-server';

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      role: string;
      companyName?: string | null;
    } & DefaultSession['user'];
  }
}

/**
 * 登录被限流时抛的错误 (2026-11-14)
 *
 * 之前这里直接 `return null`, Auth.js 只能给出笼统的 CredentialsSignin,
 * 页面上一律显示「邮箱或密码错误」, 规则里写好的中文提示根本没机会展示
 * —— 用户不知道自己被限流, 只会反复重试, 越试越锁。
 *
 * Auth.js v5 支持抛 CredentialsSignin 的子类, 自定义 code 会进跳转 URL,
 * 客户端 signIn(..., { redirect:false }) 的返回值里就能拿到,
 * 于是可以显示「登录失败次数过多, 请 N 分钟后再试」。
 *
 * ⚠ code 只带剩余秒数, 不带任何敏感信息(它会出现在 URL 里)。
 */
export class LoginRateLimitedError extends CredentialsSignin {
  constructor(readonly retryAfter: number) {
    super('登录失败次数过多');
    this.code = buildRateLimitedCode(retryAfter);
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: 'jwt', maxAge: 60 * 60 * 24 * 30 },
  pages: { signIn: '/login' },
  providers: [
    // 邮箱 + 密码(主要给小微企业主用)
    Credentials({
      name: 'credentials',
      credentials: {
        email: { label: '邮箱', type: 'email' },
        password: { label: '密码', type: 'password' },
      },
      async authorize(creds, request) {
        if (!creds?.email || !creds?.password) return null;
        const email = String(creds.email);

        // 登录失败限流 (2026-11-08, 问题 #5): 同一 IP 15 分钟内最多失败 10 次。
        // 计数在失败时累加, 成功时清零 —— 用户偶尔输错几次不会被自己锁住。
        const ip = request ? getClientIp(request) : 'unknown';
        const failKey = `login:${ip}`;
        const limited = await checkRateLimit(failKey, LOGIN_FAIL_RULE);
        // 被限流时抛带 code 的错误, 让页面显示「请 N 分钟后再试」,
        // 而不是笼统的「邮箱或密码错误」(否则用户只会反复重试, 越试越锁)。
        if (!limited.ok) {
          await trackEvent({
            event: 'login_failed',
            path: '/login',
            props: { reason: 'rate_limited' },
          });
          throw new LoginRateLimitedError(limited.retryAfter);
        }

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user || !user.password) {
          await trackEvent({
            event: 'login_failed',
            path: '/login',
            props: { reason: 'bad_credentials' },
          });
          return null;
        }
        const ok = await bcrypt.compare(String(creds.password), user.password);
        if (!ok) {
          await trackEvent({
            event: 'login_failed',
            path: '/login',
            props: { reason: 'bad_credentials' },
          });
          return null;
        }

        // 登录成功 → 清零失败计数
        await resetRateLimit(failKey);

        // 转化漏斗: 登录成功(带来源归因)
        const src = parseSourceCookie(request);
        await trackEvent({
          event: 'login_success',
          userId: user.id,
          visitorId: parseVisitorCookie(request),
          path: '/dashboard',
          source: src.source,
          medium: src.medium,
          campaign: src.campaign,
        });

        return {
          id: user.id,
          email: user.email,
          name: user.name ?? user.email,
          image: user.image,
          role: user.role,
          companyName: user.companyName,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        const u = user as { id?: string; role?: string; companyName?: string | null };
        token.id = u.id;
        token.role = u.role ?? 'USER';
        token.companyName = u.companyName ?? null;
      }
      return token;
    },
    async session({ session, token }) {
      if (token && session.user) {
        session.user.id = token.id as string;
        session.user.role = (token.role as string) ?? 'USER';
        session.user.companyName = token.companyName as string | null;
      }
      return session;
    },
  },
});
