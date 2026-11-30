import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireUser, hasModuleAccess } from '@/lib/auth-helpers';
import { trackEvent } from '@/lib/track-server';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';
import { isValidIndustryCodeInput, normalizeIndustryCode } from '@/lib/industry-codes';

const startSchema = z.object({
  moduleSlug: z.string(),
  revenueCents: z.number().int().nonnegative(),
  grossMargin: z.number().min(0).max(1),
  headcount: z.number().int().nonnegative(),
  avgSalaryCents: z.number().int().nonnegative(),
  // ⚠ 2026-11-27: 行业代码要校验 + 归一化。
  //   run.industryCode 决定这次审核加载**哪些行业专属审核项** ——
  //   存进去一个错值, 用户看到的清单就会跟所选行业对不上。
  //   存量旧名 'food' 允许通过校验, 落库前统一转成 'catering'。
  industryCode: z
    .string()
    .trim()
    .default('general')
    .refine(isValidIndustryCodeInput, '行业代码不合法'),
  companySnapshot: z.record(z.string(), z.unknown()).optional(),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'audit', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  const body = await req.json();
  const parsed = startSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const access = await hasModuleAccess(user.id, parsed.data.moduleSlug);
  if (!access) return NextResponse.json({ error: 'no_subscription' }, { status: 402 });
  const module = await prisma.module.findUnique({ where: { slug: parsed.data.moduleSlug } });
  if (!module) return NextResponse.json({ error: 'module_not_found' }, { status: 404 });

  // ⚠ 落库前归一化: 'food' → 'catering'。库里只留规范值。
  const industryCode = normalizeIndustryCode(parsed.data.industryCode);

  const run = await prisma.auditRun.create({
    data: {
      userId: user.id,
      moduleId: module.id,
      companySnapshot: JSON.stringify(parsed.data.companySnapshot ?? {}),
      revenueCents: parsed.data.revenueCents,
      grossMargin: parsed.data.grossMargin,
      headcount: parsed.data.headcount,
      industryCode,
      status: 'IN_PROGRESS',
    },
  });

  // 保存行业假设(供后续报告使用)
  await prisma.industryAssumption.upsert({
    where: { id: `${user.id}-assumption` }, // 简化: 每个用户一个
    update: {
      industryCode,
      revenueCents: parsed.data.revenueCents,
      grossMargin: parsed.data.grossMargin,
      headcount: parsed.data.headcount,
      avgSalaryCents: parsed.data.avgSalaryCents,
    },
    create: {
      id: `${user.id}-assumption`,
      userId: user.id,
      industryCode,
      revenueCents: parsed.data.revenueCents,
      grossMargin: parsed.data.grossMargin,
      headcount: parsed.data.headcount,
      avgSalaryCents: parsed.data.avgSalaryCents,
    },
  });

  // 转化漏斗: 开始一次审核
  await trackEvent({
    event: 'audit_started',
    userId: user.id,
    slug: parsed.data.moduleSlug,
    props: { industry: industryCode },
  });

  return NextResponse.json({ runId: run.id });
}
