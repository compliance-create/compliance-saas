import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { calcExpiresAt, getPlan } from '@/lib/plans';
import { verifyCaptcha } from '@/lib/captcha';
import { checkRateLimit, getClientIp, REGISTER_RULE } from '@/lib/rate-limit';
import { parseSourceCookie, parseVisitorCookie, trackEvent } from '@/lib/track-server';
import { registerSchema } from '@/lib/register-schema';
import {
  isValidAccountType,
  validateIdentifierForAccountType,
  type AccountType,
} from '@/lib/account-identifier';

/**
 * 注册成功与「该账号已存在」返回**完全相同**的响应 (状态码 + 响应体)。
 *
 * 2026-11-19 · 报告 #12: 原来命中已注册邮箱时直接回 409「该邮箱已注册」,
 * 等于把"这个邮箱有没有注册过"当面告诉了任何一个来访者 ——
 * 拿它撞库、枚举注册名单都够了。
 *
 * 2026-12-08 · 第三十六版: 标识从邮箱变成「手机号 / 居民身份证号 / 统一社会信用代码」,
 * 但**不泄露的口径不变**: 两个分支的**状态码与响应体必须一模一样**, 差一个字段
 * (哪怕只是有没有 userId)都能被拿来区分"账号存在"和"账号不存在":
 *   - 用户要分清怎么办? 走登录页 —— 那边"账号不存在"和"密码错误"本来就是同一句提示
 *     (见 src/lib/auth.ts), 口径一致;
 *   - 所以这里连 userId 都不返回: 带了 id 就会让两个分支的响应体不一样。
 */
const REGISTER_ACCEPTED = {
  ok: true,
  message: '注册请求已受理。若该账号已开通, 请直接登录。',
} as const;

/**
 * 耗时对齐用的常量 bcrypt hash (固定口令哈希出来的密文, 没有任何账号用它)
 * 成功分支要跑一次 bcrypt.hash(cost=10, 约 50~100ms), 而"账号已存在"分支
 * 直接返回就会快一大截 —— 响应时间差一样能把账号是否存在漏出去,
 * 所以已存在分支补一次同量级的哈希运算。
 */
const TIMING_EQUALIZER_HASH = '$2a$10$DvhH6l8z1H0zZaAvKWK0AeJAGN1R8HFW6/U9yRTb7UG9zDPPbuVmK';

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

  // 2. 参数校验 (含口令强度 + 标识格式 + 年龄闸门)
  //    ⚠ 规则全在 src/lib/register-schema.ts (单一事实源, 可被单测直接载入):
  //      · 口令强度 → password-policy.ts
  //      · 标识分档 → account-identifier.ts
  //      · "空串 = 没填" → register-schema.ts 自己的 optionalText
  const body = await req.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const {
    accountType,
    identifier,
    password,
    name,
    companyName,
    industryCode,
    captchaId,
    captchaAnswer,
  } = parsed.data;

  // 3. 图形验证码 (一次性消费: 无论对错这条记录都没了, 防重放)
  const captchaOk = await verifyCaptcha(captchaId, captchaAnswer);
  if (!captchaOk) {
    return NextResponse.json(
      { error: 'captcha_invalid', message: '验证码错误或已过期, 请重新输入。' },
      { status: 400 },
    );
  }

  // 4. 标识归一 + 按档位判定它属于哪一列
  //    ⚠ 归一化规则必须与登录端(auth.ts 的 findUserByIdentifier)**完全一致**,
  //      否则用户注册时填的号登不进去。
  const accountTypeVal = accountType as AccountType;
  if (!isValidAccountType(accountTypeVal)) {
    return NextResponse.json(
      { error: 'invalid_account_type', message: '账号类型不合法' },
      { status: 400 },
    );
  }
  const idv = validateIdentifierForAccountType(accountTypeVal, identifier);
  if (!idv.ok) {
    return NextResponse.json(
      { error: 'invalid_identifier', message: idv.message },
      { status: 400 },
    );
  }

  // 5. 标识查重 —— **不泄露账号是否存在** (2026-11-19, 报告 #12)
  //    命中已注册标识时: 不建号、不重复发试用订阅、不打 signup_completed 埋点
  //    (打了就等于在埋点表里留一个"这个号已存在"的标记, 一样能枚举),
  //    只返回与成功分支**完全一致**的响应, 外部观察者区分不了两种情况。
  //
  //    ⚠⚠⚠ 查重条件怎么写(这里踩过一个坑):
  //      ① 只能查**这一档这一列**(手机号档查 phone、身份证档查 idCard、信用代码档查
  //         unifiedCreditCode)—— 三个列各有独立唯一索引, 查错列等于没查。
  //      ② **绝不能**在 OR 里塞 `{ email: null }`:
  //         Prisma 里 `null` 是"这一列 IS NULL"的过滤条件, 不是"忽略这个字段" ——
  //         塞进去会匹配上**所有没有邮箱的用户**(新账号全都命中), 于是所有人都登不进去。
  //      ③ 同一个字符串如果被当成**另一种标识**用过了(比如手机号已经是别人的身份证号),
  //         也要挡住 —— 否则会出现"一个号既是 A 的手机号又是 B 的身份证号"的串号。
  const identifierClauses: Record<string, string>[] = [];
  if (idv.kind === 'phone') {
    identifierClauses.push({ phone: idv.value });
    identifierClauses.push({ idCard: idv.value });
    identifierClauses.push({ unifiedCreditCode: idv.value });
  } else if (idv.kind === 'idCard') {
    identifierClauses.push({ idCard: idv.value });
    identifierClauses.push({ phone: idv.value });
    identifierClauses.push({ unifiedCreditCode: idv.value });
  } else {
    identifierClauses.push({ unifiedCreditCode: idv.value });
    identifierClauses.push({ phone: idv.value });
    identifierClauses.push({ idCard: idv.value });
  }
  const existing = await prisma.user.findFirst({
    where: { OR: identifierClauses },
  });
  if (existing) {
    // 耗时对齐: 补一次同量级的 bcrypt 运算, 免得响应快慢把账号是否存在漏出去
    await bcrypt.compare(password, TIMING_EQUALIZER_HASH);
    return NextResponse.json(REGISTER_ACCEPTED);
  }

  // 6. 建号
  //    ⚠ email 现在**可空**: 新账号不收邮箱(见 schema.prisma 的说明)。
  //      存量账号的 email 全部保留 —— 改可空是放宽, 不动老数据。
  const hash = await bcrypt.hash(password, 10);
  // 试用: 自动创建一个试用订阅
  // 天数与开放范围一律取自 plans.ts 的 TRIAL 档 (单一数据源):
  //   - 天数: calcExpiresAt('TRIAL') → 对外口径 7 天 (env TRIAL_DAYS 可覆盖)
  //   - 开放范围: getPlan('TRIAL').access → 与付费开通走的同一份定义
  // ⚠ 2026-12-09 第三十八版: 字段名 modules → access (语义从「Module 表的行」
  //   扩到「按档位开关的功能 slug」, 含文书中心 legal)。
  //   试用档现在只开 labour (劳动审核 + 实务库问答), 见 plans.ts 的分档表。
  const trialPlan = getPlan('TRIAL');
  const expiresAt = calcExpiresAt('TRIAL');
  const user = await prisma.user.create({
    data: {
      // 标识写进**它自己那一列**, 其余留空 —— 一个账号只带自己那一档的标识
      ...(idv.kind === 'phone' ? { phone: idv.value } : {}),
      ...(idv.kind === 'idCard' ? { idCard: idv.value } : {}),
      ...(idv.kind === 'unifiedCreditCode' ? { unifiedCreditCode: idv.value } : {}),
      accountType: accountTypeVal,
      name: name ?? null,
      password: hash,
      companyName: companyName ?? null,
      industryCode,
      role: 'USER',
      subscriptions: {
        create: {
          planCode: 'TRIAL',
          status: 'ACTIVE',
          startedAt: new Date(),
          expiresAt,
          paidAmountCents: 0,
          includedModulesJson: JSON.stringify(trialPlan.access),
        },
      },
    },
  });

  // 转化漏斗: 注册成功(带来源归因 —— 这是"哪个渠道带来注册"的关键数据)
  // ⚠ props 里**绝不能**放标识本身(手机号/身份证号/信用代码都是个人信息)。
  //   只放档位与行业这种非个人的维度。
  // ⚠⚠⚠ 键名用 `userType` 而不是 `accountType`:
  //   埋点的 PII 名单里含 `account`(防「银行账号」漏网), 键名分词后
  //   `accountType` → `account_type` 会**命中名单被整键丢弃** ——
  //   维度就静默没了, 报表上还不看得出来。`userType` 不命中。
  //   (守卫 tests/unit/account-identifier.test.cjs 会查这一条)
  const src = parseSourceCookie(req);
  await trackEvent({
    event: 'signup_completed',
    userId: user.id,
    visitorId: parseVisitorCookie(req),
    path: '/register',
    source: src.source,
    medium: src.medium,
    campaign: src.campaign,
    props: { industry: industryCode, userType: accountTypeVal },
  });

  return NextResponse.json(REGISTER_ACCEPTED);
}
