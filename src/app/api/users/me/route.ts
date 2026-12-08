// =====================================================
// GET / PATCH /api/users/me
// =====================================================
// ⚠ 2026-11-19 安全整改(高风险 #3):
//   隐私政策承诺的「查阅权 / 更正权 / 删除权」原本**一个接口都没有**,
//   设置页的保存按钮也只是一段 setTimeout 假动作(自述「真正落库需要扩展 /api/users/me」)。
//   这里补上更正权: 个人资料与行业假设真正落库。
// =====================================================
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { guardWrite } from '@/lib/api-guard';
import { isValidIndustryCodeInput, normalizeIndustryCode } from '@/lib/industry-codes';

/**
 * 行业代码 —— 白名单在 src/lib/industry-codes.ts(单一数据源, 与落地页/审核表单同一套)
 *
 * ⚠ 之前这里是写死的 5 个(general/manufacturing/construction/tech/food),
 *   和落地页的 6 个行业对不上(food ≠ catering, 而且 retail/service 两个行业根本没有)。
 * ⚠ 这里用 refine 而不是 z.enum: 存量数据里有 'food',
 *   要能通过校验、再由 normalizeIndustryCode 转成 'catering';
 *   但**不能**因为 normalize 会兜底, 就让任意乱写的东西都悄悄变成 general 存进去。
 */
const industryCodeSchema = z
  .string()
  .trim()
  .refine(isValidIndustryCodeInput, '行业代码不合法')
  .optional();

const patchSchema = z
  .object({
    name: z.string().trim().max(60).optional(),
    companyName: z.string().trim().max(120).optional(),
    industryCode: industryCodeSchema,
    assumption: z
      .object({
        revenueCents: z.number().int().min(0).max(100_000_000_000).optional(),
        grossMargin: z.number().min(0).max(1).optional(),
        headcount: z.number().int().min(0).max(100_000).optional(),
        avgSalaryCents: z.number().int().min(0).max(100_000_000).optional(),
      })
      .optional(),
  })
  .strict();

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const assumption = await prisma.industryAssumption.findFirst({
    where: { userId: user.id },
  });
  return NextResponse.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      // ⚠ 2026-12-08 · 第三十六版: 登录标识字段也要返回给本人(查阅权/更正权)
      idCard: user.idCard,
      unifiedCreditCode: user.unifiedCreditCode,
      accountType: user.accountType,
      companyName: user.companyName,
      industryCode: user.industryCode,
      createdAt: user.createdAt,
    },
    assumption: assumption
      ? {
          revenueCents: assumption.revenueCents,
          grossMargin: assumption.grossMargin,
          headcount: assumption.headcount,
          avgSalaryCents: assumption.avgSalaryCents,
          industryCode: assumption.industryCode,
        }
      : null,
  });
}

export async function PATCH(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'user', user.id);
  if (limited) return limited;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_fields', detail: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const { name, companyName, industryCode: rawIndustryCode, assumption } = parsed.data;
  // ⚠ 存量 'food' 在这里归一化成 'catering' —— 写进库的就是规范值, 库里不再留旧名。
  const industryCode =
    rawIndustryCode !== undefined ? normalizeIndustryCode(rawIndustryCode) : undefined;

  // 个人资料
  const userData: Record<string, unknown> = {};
  if (name !== undefined) userData.name = name;
  if (companyName !== undefined) userData.companyName = companyName;
  if (industryCode !== undefined) userData.industryCode = industryCode;
  if (Object.keys(userData).length > 0) {
    await prisma.user.update({ where: { id: user.id }, data: userData });
  }

  // 行业假设(量化引擎的输入) —— 与审核创建时同一套 id 约定
  if (assumption && Object.keys(assumption).length > 0) {
    const existing = await prisma.industryAssumption.findFirst({
      where: { userId: user.id },
    });
    const merged = {
      industryCode: industryCode ?? existing?.industryCode ?? 'general',
      revenueCents: assumption.revenueCents ?? existing?.revenueCents ?? 50_000_000,
      grossMargin: assumption.grossMargin ?? existing?.grossMargin ?? 0.4,
      headcount: assumption.headcount ?? existing?.headcount ?? 10,
      avgSalaryCents: assumption.avgSalaryCents ?? existing?.avgSalaryCents ?? 800_000,
    };
    if (existing) {
      await prisma.industryAssumption.update({ where: { id: existing.id }, data: merged });
    } else {
      await prisma.industryAssumption.create({
        data: { id: `${user.id}-assumption`, userId: user.id, ...merged },
      });
    }
  }

  const updated = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      idCard: true,
      unifiedCreditCode: true,
      accountType: true,
      companyName: true,
      industryCode: true,
    },
  });
  const updatedAssumption = await prisma.industryAssumption.findFirst({
    where: { userId: user.id },
  });

  return NextResponse.json({
    ok: true,
    user: updated,
    assumption: updatedAssumption
      ? {
          revenueCents: updatedAssumption.revenueCents,
          grossMargin: updatedAssumption.grossMargin,
          headcount: updatedAssumption.headcount,
          avgSalaryCents: updatedAssumption.avgSalaryCents,
          industryCode: updatedAssumption.industryCode,
        }
      : null,
  });
}
