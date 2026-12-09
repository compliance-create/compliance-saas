// 服务端鉴权辅助
import { redirect } from 'next/navigation';
import { auth } from './auth';
import { prisma } from './prisma';
import { getPlan, planAllowsAccess } from './plans';
import { trackEvent } from './track-server';
import type { User } from '@prisma/client';

export async function requireUser(): Promise<User> {
  const session = await auth();
  if (!session?.user?.id) {
    redirect('/login');
  }
  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  if (!user) redirect('/login');
  return user;
}

export async function requireAdmin(): Promise<User> {
  const user = await requireUser();
  if (user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN') {
    redirect('/');
  }
  return user;
}

export async function getActiveSubscription(userId: string) {
  return prisma.subscription.findFirst({
    where: {
      userId,
      status: 'ACTIVE',
      expiresAt: { gt: new Date() },
    },
    orderBy: { expiresAt: 'desc' },
  });
}

/**
 * 该账号能否访问某个功能模块 (按档位判定)
 *
 * ⚠⚠ 2026-12-09 第三十八版: 这里原来**完全不看 moduleSlug** ——
 *   「管理员 → true; 否则有 ACTIVE 订阅 → 直接 return true」。
 *   也就是说**分档开放根本不存在**: 399 元用户和 4980 元用户拿到的是同一份权限,
 *   改 plans.ts 的 modules 列表完全不起作用。
 *   现在改成按档位真判定: 该订阅所属 plan 的 access 清单里有没有这个 slug。
 *
 * 判定依据是 **planCode → getPlan(code).access**, 不是订阅行里的
 * includedModulesJson —— 存量行的 json 不全(有的缺 finance、有的缺 legal),
 * 拿它当依据会给出错误结果。includedModulesJson 现在只是**报表口径**的快照。
 */
export async function hasModuleAccess(userId: string, moduleSlug: string) {
  // 1. 管理员 / 超级管理员直接有全模块访问权
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN') return true;

  // 2. 必须有未过期的有效订阅
  const sub = await getActiveSubscription(userId);
  if (!sub) return false;

  // 3. 按档位判定该功能是否开放 (纯函数, 守卫可编译后真跑)
  const plan = getPlan(sub.planCode);
  return planAllowsAccess(plan, moduleSlug);
}

/**
 * 行业方法论量化服务权限 (2026-10-09 起)
 *
 * 档位差异:
 *   TRIAL / TRIAL_99 / ANNUAL_3000 → 无量化
 *   ANNUAL_5000                    → 含量化
 *
 * 量化服务 = 风险折算成营收 / 利润占比 (MethodViz / revenueImpactPct / profitImpactPct)
 */
export async function hasMethodologyAccess(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN') return true;

  const sub = await getActiveSubscription(userId);
  if (!sub) return false;
  const plan = getPlan(sub.planCode);
  return plan.methodology;
}

/** AI 案件分析权限 (仅 ANNUAL_5000) */
export async function hasAiCaseAnalysisAccess(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN') return true;

  const sub = await getActiveSubscription(userId);
  if (!sub) return false;
  const plan = getPlan(sub.planCode);
  return plan.aiCaseAnalysis;
}

// =====================================================
// API 权限门统一返回体 (2026-11-08)
// =====================================================
// 背景: 之前全站只有 /api/legal/case-analysis 一个接口带权限门,
// 其余 9 个 /api/ai/* 接口**全都只调 requireUser()** —— 它只验证
//「有会话、用户行存在」, 不验证「有没有订阅」。
// 后果: 任何注册过的账号(哪怕从未付费、或订阅早已过期)都能无限调用
// AI 审阅 / 聊天 / 条款解读 / 报告摘要, 直接白烧 LLM 额度。
// (2026-10-15 修 case-analysis 时只补了那一个接口, 没做全站收口)
//
// 现在统一用下面两个 helper, 各路由只需两行:
//   const denied = await checkPaidAccess(user.id, 'contract');
//   if (denied) return NextResponse.json(denied.body, { status: denied.status });
// =====================================================

export type AccessDenied = {
  status: number;
  body: { error: string; message: string };
};

const SUBSCRIPTION_REQUIRED = {
  error: 'subscription_required',
  message:
    '该功能需要有效订阅(试用已到期或尚未开通)。请前往「订阅管理」升级后继续使用。',
} as const;

/**
 * 校验「有有效订阅或管理员」, 不通过则返回可直接抛给前端的门禁结果
 *
 * @param moduleSlug 指定则按**档位**判定该功能是否开放(见 hasModuleAccess);
 *                   省略则只看有没有有效订阅 —— 用于**通用** AI 能力
 *                   (AI 问答 / 审核点解读 / 报告摘要), 这类能力不按模块分档,
 *                   只按日配额区分(见 ai-quota-limits.ts)。
 *
 * ⚠ 2026-12-09 第三十八版: 「要素式诉状」类接口**必须**传 'legal' ——
 *   以前这三个接口不传 slug(理由是「Module 表里没有 legal 这条记录」),
 *   结果等于「有订阅就能出诉状」。分档开放后那套理由不成立了:
 *   access 清单里 legal 是独立一项, 试用/399 档不含它。
 */
export async function checkPaidAccess(
  userId: string,
  moduleSlug?: string,
): Promise<AccessDenied | null> {
  const allowed = moduleSlug
    ? await hasModuleAccess(userId, moduleSlug)
    : await hasActiveSubscription(userId);
  if (allowed) return null;
  // 转化漏斗: 撞到付费门禁 —— 这是「有需求但没钱/没订」的人,
  // 是付费意图漏斗里最关键的一个信号(比 upgrade_clicked 更靠前)。
  // trackEvent 内部吞异常, 不会因为埋点把门禁响应搞挂。
  await trackEvent({
    event: 'paywall_hit',
    userId,
    slug: moduleSlug ?? null,
    props: { module: moduleSlug ?? 'general' },
  });
  return { status: 403, body: { ...SUBSCRIPTION_REQUIRED } };
}

/** 专业年包专属功能(AI 案件分析)的门禁 */
export async function checkAiCaseAnalysisAccess(userId: string): Promise<AccessDenied | null> {
  if (await hasAiCaseAnalysisAccess(userId)) return null;
  return {
    status: 403,
    body: {
      error: 'upgrade_required',
      message: 'AI 案件分析为专业年包专属功能, 当前套餐暂未包含。',
    },
  };
}

/** 是否拥有任意有效订阅 (管理员恒为 true) */
export async function hasActiveSubscription(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN') return true;
  return (await getActiveSubscription(userId)) !== null;
}
