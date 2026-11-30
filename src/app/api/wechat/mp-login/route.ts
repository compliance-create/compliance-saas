import { NextResponse } from 'next/server';
import { z } from 'zod';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { code2Session } from '@/lib/wechat-mp';
import { calcExpiresAt, getPlan } from '@/lib/plans';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

const schema = z.object({
  code: z.string(),
  isMini: z.boolean().default(true),
});

// 微信小程序 / 公众号登录: 换 openid -> 找/建账号 -> 返回 token
export async function POST(req: Request) {
  // ⚠ 2026-11-19 低风险 #14: 微信登录是**匿名**接口, 而且每次调用都会真的打一次
  //   微信 code2Session(外部网络请求 + 微信侧接口配额 + 风控)。
  //   之前这里零限流 —— 拿任意 code 就能无限刷, 把微信通道刷到被风控。
  //   按 IP 加限流: 登录是低频操作, 20 次/分钟足够真人用, 挡得住脚本。
  const limited = await guardWrite(req, 'wechat', null, API_AI_WRITE_RULE);
  if (limited) return limited;

  const body = await req.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'invalid' }, { status: 400 });
  const { code, isMini } = parsed.data;

  let session: { openid: string; unionid?: string; session_key: string };
  try {
    session = await code2Session(code, isMini);
  } catch (e) {
    // 2026-10-25: 微信登录未配置时明确报错, 不再默默走 mock 建号
    console.error('wechat mp-login failed', e);
    return NextResponse.json(
      { error: 'wechat_not_configured', message: '微信登录通道未开通' },
      { status: 503 },
    );
  }
  if (!session.openid) return NextResponse.json({ error: 'wechat_failed' }, { status: 502 });

  // 找或建用户
  const where = isMini ? { miniOpenid: session.openid } : { wechatOpenid: session.openid };
  let user = await prisma.user.findFirst({ where });
  if (!user) {
    const openid = session.openid;
    user = await prisma.user.create({
      data: {
        email: `${openid}@wechat.placeholder`,
        name: '微信用户',
        ...(isMini ? { miniOpenid: openid } : { wechatOpenid: openid }),
        wechatUnionid: session.unionid,
        password: await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10),
        role: 'USER',
        subscriptions: {
          create: {
            planCode: 'TRIAL',
            status: 'ACTIVE',
            startedAt: new Date(),
            // 试用天数取自 plans.ts 的 TRIAL 档 (对外口径 3 天, env TRIAL_DAYS 可覆盖)。
            // 2026-11-19 · 报告 #15: 原来这里写死 7 天, 与 plans.ts 的口径对不上,
            // 对外承诺不一致 —— 现在不再出现任何硬编码天数。
            expiresAt: calcExpiresAt('TRIAL'),
            paidAmountCents: 0,
            // 模块列表同样取自 plans.ts 的 TRIAL 档, 不在这里另抄一份
            // (原来写死 ['labour','contract'], 少了 tax / finance)
            includedModulesJson: JSON.stringify(getPlan('TRIAL').modules),
          },
        },
      },
    });
  }
  // 返回一个简化的 token(实际生产用 JWT, 这里用伪 token, 前端带这个去走 NextAuth credentials 流程)
  return NextResponse.json({
    userId: user.id,
    openid: session.openid,
    token: `${user.id}.${crypto.randomBytes(8).toString('hex')}`,
  });
}
