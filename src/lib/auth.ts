// NextAuth v5 (Auth.js) 配置
// 支持: 账号标识+密码(手机号/居民身份证号/统一社会信用代码/邮箱任一)
//       微信小程序(走 /api/wechat/mp-login,不通过 NextAuth)
import NextAuth, { CredentialsSignin, type DefaultSession } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { prisma } from './prisma';
import { checkRateLimit, getClientIp, resetRateLimit, LOGIN_FAIL_RULE } from './rate-limit';
import { buildRateLimitedCode } from './login-error';
import { parseSourceCookie, parseVisitorCookie, trackEvent } from './track-server';
import {
  normalizeEmail,
  normalizeIdCard,
  normalizePhone,
  normalizeUnifiedCreditCode,
} from './account-identifier';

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

/**
 * 按账号标识查用户 (2026-12-08 · 第三十六版)
 *
 * ⚠⚠⚠ 为什么是「四类一起查」而不是「先判断是哪一类, 再查那一列」:
 *   全数字的 18 位串里约 0.3% 既能通过身份证校验、又能通过统一社会信用代码校验
 *   (实测 20 万样本有 588 个同时通过)。如果靠"猜"决定查哪一列,
 *   这类号会登到别人的账号上 —— 这是**串号**, 不是体验问题。
 *   四个条件放进同一个 OR, 命中哪条就是哪条, 猜错也不会串。
 *
 * ⚠ 归一化必须与注册时**完全一致**(见 src/lib/account-identifier.ts):
 *   手机号去空格横线 / 身份证末位大写 / 信用代码大写 / 邮箱小写。
 *   两边归一化规则不一致 → 用户注册时填的号登不进去。
 */
async function findUserByIdentifier(rawIdentifier: string) {
  const identifier = rawIdentifier.trim();
  if (!identifier) return null;
  return prisma.user.findFirst({
    where: {
      OR: [
        { phone: normalizePhone(identifier) },
        { idCard: normalizeIdCard(identifier) },
        { unifiedCreditCode: normalizeUnifiedCreditCode(identifier) },
        { email: normalizeEmail(identifier) },
      ],
    },
  });
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: 'jwt', maxAge: 60 * 60 * 24 * 30 },
  pages: { signIn: '/login' },
  providers: [
    // 账号标识 + 密码 (2026-12-08 · 第三十六版)
    //
    // ⚠ 为什么字段名从 email 改成 identifier:
    //   注册不再强制要邮箱, 用户拿「手机号 / 居民身份证号 / 统一社会信用代码」
    //   都能注册 —— 登录也必须认这三种, 否则注册完登不进去。
    //   存量账号仍然有 email, 也照样能登(见下面的查库条件)。
    //
    // ⚠ credentials 的声明只影响 **内置** signin 页的渲染;
    //   本项目走 pages.signIn='/login' 自建页, 真正决定行为的是 authorize()。
    Credentials({
      name: 'credentials',
      credentials: {
        identifier: { label: '手机号 / 身份证号 / 统一社会信用代码 / 邮箱', type: 'text' },
        // ⚠ 兼容字段: 老客户端 / 外部脚本还在发 email。
        //   Auth.js v5 的 authorize 拿到的是**整个 body**, 不按上面的声明过滤,
        //   所以这里能读到。留着它 → 存量脚本与老会话不必一起改。
        email: { label: '邮箱(兼容旧客户端)', type: 'text' },
        password: { label: '密码', type: 'password' },
      },
      async authorize(creds, request) {
        // ⚠ 兼容: identifier 优先, 没有就退回 email(老客户端发的是这个)。
        // ⚠ 用 `||` 而不是 `??`: identifier 传空串时也该退回,
        //   `??` 只对 null/undefined 生效, 空串会让老客户端直接登不进去。
        const rawIdentifier = String(creds?.identifier || creds?.email || '').trim();
        const password = String(creds?.password ?? '');
        if (!rawIdentifier || !password) return null;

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

        const user = await findUserByIdentifier(rawIdentifier);
        if (!user || !user.password) {
          await trackEvent({
            event: 'login_failed',
            path: '/login',
            props: { reason: 'bad_credentials' },
          });
          return null;
        }
        const ok = await bcrypt.compare(password, user.password);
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
          // ⚠ email 现在**可空**(新账号不收邮箱), 传给 Auth.js 时用空串兜底
          email: user.email ?? '',
          name: user.name ?? user.email ?? '',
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
