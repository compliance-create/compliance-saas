import { NextResponse } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { calcExpiresAt, getPlan } from '@/lib/plans';
import { checkPasswordStrength } from '@/lib/password-policy';
import { verifyCaptcha } from '@/lib/captcha';
import { checkRateLimit, getClientIp, REGISTER_RULE } from '@/lib/rate-limit';
import { parseSourceCookie, parseVisitorCookie, trackEvent } from '@/lib/track-server';

/**
 * 注册成功与「该邮箱已注册」返回**完全相同**的响应 (状态码 + 响应体)。
 *
 * 2026-11-19 · 报告 #12: 原来命中已注册邮箱时直接回 409「该邮箱已注册」,
 * 等于把"这个邮箱有没有注册过"当面告诉了任何一个来访者 ——
 * 拿它撞库、枚举注册名单都够了。
 *
 * 口径:
 *   - 两个分支的**状态码与响应体必须一模一样**, 差一个字段(哪怕只是有没有 userId)
 *     都能被拿来区分"邮箱已存在"和"邮箱不存在";
 *   - 用户要分清怎么办? 走登录页 —— 那边"账号不存在"和"密码错误"本来就是同一句提示
 *     (见 src/lib/auth.ts), 口径一致;
 *   - 所以这里连 userId 都不返回: 带了 id 就会让两个分支的响应体不一样。
 */
const REGISTER_ACCEPTED = {
  ok: true,
  message: '注册请求已受理。若该邮箱已开通账号, 请直接登录。',
} as const;

/**
 * 耗时对齐用的常量 bcrypt hash (固定口令哈希出来的密文, 没有任何账号用它)
 * 成功分支要跑一次 bcrypt.hash(cost=10, 约 50~100ms), 而"邮箱已存在"分支
 * 直接返回就会快一大截 —— 响应时间差一样能把邮箱是否存在漏出去,
 * 所以已存在分支补一次同量级的哈希运算。
 */
const TIMING_EQUALIZER_HASH = '$2a$10$DvhH6l8z1H0zZaAvKWK0AeJAGN1R8HFW6/U9yRTb7UG9zDPPbuVmK';

const schema = z
  .object({
    email: z.string().email('请输入有效邮箱'),
    // 口令强度规则集中在 src/lib/password-policy.ts (单一数据源)。
    // 这里只校验"是不是字符串", 具体强度交给策略模块统一判 ——
    // 两处各写一套规则, 迟早对不上 (前端放行、后端拒, 用户两头挨骂)。
    password: z.string({ required_error: '请输入密码', invalid_type_error: '请输入密码' }),
    name: z.string().min(1).optional(),
    companyName: z.string().min(1).optional(),
    industryCode: z.string().default('general'),
    // 图形验证码 (2026-11-08, 问题 #5): 注册必须有真人验证
    // ⚠ 2026-11-13 修: 只写 .min(1, '请输入验证码') 不够 ——
    //   字段**缺失**(undefined)时 zod 报的是 required_error, 用的是默认英文
    //   "Required"(2026-11-13 线上实测: 响应体里是 {"captchaId":["Required"]})。
    //   中文站点出现英文报错, 必须把 required/invalid_type 也覆盖掉。
    captchaId: z
      .string({ required_error: '请输入验证码', invalid_type_error: '请输入验证码' })
      .min(1, '请输入验证码'),
    captchaAnswer: z
      .string({ required_error: '请输入验证码', invalid_type_error: '请输入验证码' })
      .min(1, '请输入验证码'),
  })
  .superRefine((val, ctx) => {
    // 服务端强制校验 (2026-11-19, 报告 #19): 前端可以只做提示, 这里必须有。
    // 放在邮箱查重**之前**: 口令相关的结论不能依赖"邮箱存不存在",
    // 否则就成了另一个枚举口子。
    const r = checkPasswordStrength(val.password);
    if (!r.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message: r.message,
      });
    }
  });

export async function POST(req: Request) {
  // 1. IP 频率限制: 同一 IP 1 小时内最多注册 5 次
  //    限流计数要写数据库; 数据库异常时**不能静默放行**(那等于限流失效),
  //    也不能抛 500 —— 明确返回 503, 让前端提示"稍后再试"。
  const ip = getClientIp(req);
  try {
    const limited = await checkRateLimit(`register:${ip}`, REGISTER_RULE);
    if (!limited.ok) {
      return NextResponse.json(
        { error: 'rate_limited', message: limited.message },
        { status: 429 },
      );
    }
  } catch (e) {
    console.error('register rate limit check failed', e);
    return NextResponse.json(
      { error: 'service_unavailable', message: '注册服务暂时不可用, 请稍后再试。' },
      { status: 503 },
    );
  }

  // 2. 参数校验 (含口令强度)
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { email, password, name, companyName, industryCode, captchaId, captchaAnswer } =
    parsed.data;

  // 3. 图形验证码 (一次性消费: 无论对错这条记录都没了, 防重放)
  const captchaOk = await verifyCaptcha(captchaId, captchaAnswer);
  if (!captchaOk) {
    return NextResponse.json(
      { error: 'captcha_invalid', message: '验证码错误或已过期, 请重新输入。' },
      { status: 400 },
    );
  }

  // 4. 邮箱查重 —— **不泄露账号是否存在** (2026-11-19, 报告 #12)
  //    命中已注册邮箱时: 不建号、不重复发试用订阅、不打 signup_completed 埋点
  //    (打了就等于在埋点表里留一个"这邮箱已存在"的标记, 一样能枚举),
  //    只返回与成功分支**完全一致**的响应, 外部观察者区分不了两种情况。
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    // 耗时对齐: 补一次同量级的 bcrypt 运算, 免得响应快慢把邮箱是否存在漏出去
    await bcrypt.compare(password, TIMING_EQUALIZER_HASH);
    return NextResponse.json(REGISTER_ACCEPTED);
  }

  const hash = await bcrypt.hash(password, 10);
  // 试用: 自动创建一个试用订阅
  // 天数与模块列表一律取自 plans.ts 的 TRIAL 档 (单一数据源):
  //   - 天数: calcExpiresAt('TRIAL') → 对外口径 3 天 (env TRIAL_DAYS 可覆盖)
  //   - 模块: getPlan('TRIAL').modules → 与付费开通走的同一份定义
  //     (以前这里手写 ['labour','contract','tax'], 少了 finance, 试用用户能不能用财务模型全看运气)
  const trialPlan = getPlan('TRIAL');
  const expiresAt = calcExpiresAt('TRIAL');
  const user = await prisma.user.create({
    data: {
      email,
      name: name ?? email.split('@')[0],
      password: hash,
      companyName,
      industryCode,
      role: 'USER',
      subscriptions: {
        create: {
          planCode: 'TRIAL',
          status: 'ACTIVE',
          startedAt: new Date(),
          expiresAt,
          paidAmountCents: 0,
          includedModulesJson: JSON.stringify(trialPlan.modules),
        },
      },
    },
  });

  // 转化漏斗: 注册成功(带来源归因 —— 这是"哪个渠道带来注册"的关键数据)
  const src = parseSourceCookie(req);
  await trackEvent({
    event: 'signup_completed',
    userId: user.id,
    visitorId: parseVisitorCookie(req),
    path: '/register',
    source: src.source,
    medium: src.medium,
    campaign: src.campaign,
    props: { industry: industryCode },
  });

  return NextResponse.json(REGISTER_ACCEPTED);
}
