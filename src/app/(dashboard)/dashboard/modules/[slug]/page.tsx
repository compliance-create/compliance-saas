import { notFound, redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { Sparkles, Calculator } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireUser, hasModuleAccess } from '@/lib/auth-helpers';
import { NewAuditForm } from '@/components/modules/NewAuditForm';
import { TaxCalculator } from '@/components/modules/TaxCalculator';
import { TrackPageView } from '@/components/track/TrackPageView';
import { getIndustryLabel, resolveIndustryCode } from '@/lib/industry-codes';
import { INDUSTRY_COOKIE_NAME } from '@/lib/industry-cookie';
import { industryItemWhere, partitionBySection, sortAuditItems } from '@/lib/industry-scope';
import { decodeRouteParam } from '@/lib/route-param';

export default async function ModuleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // ⚠ Next 14 交给页面的动态段是被再编码过的, 必须解一次(见 src/lib/route-param.ts)
  const { slug: rawSlug } = await params;
  const slug = decodeRouteParam(rawSlug);
  // 财务模型是**独立工具**(录入/导入 → 看板), 不是审核清单形态的合规模块。
  // 它在侧边栏是一级入口, 这个地址保留成跳转, 老链接不失效。
  if (slug === 'finance') redirect('/dashboard/finance');
  const user = await requireUser();
  const access = await hasModuleAccess(user.id, slug);
  if (!access) redirect('/dashboard/billing');

  const module = await prisma.module.findUnique({ where: { slug } });
  if (!module) notFound();

  // ⚠ 2026-11-27 行业风险类型化:
  //   行业落地页带 ?industry=catering 进来时, 这里就用该行业加载清单;
  //   没有这个参数时回落到用户资料里的行业。
  //   统计口径必须和「用户点开始审核后真正会看到的那份清单」一致 ——
  //   否则模块页写「133 项」、审核页只有 87 项, 用户会觉得被骗。
  //
  // ⚠⚠⚠ 2026-11-27 第十四版: 回落顺序改为 **query → cookie → 用户资料**。
  //   原因: 未登录跳转(`requireUser()` 里 `redirect('/login')`)**会把 query 整个丢掉** →
  //   用户登录后从侧边栏进模块, URL 里没有 ?industry= → 统计又退回 79 项通用清单,
  //   「6 个行业点进去完全一样」。cookie 记的是「最近看过的行业」, 跨登录跳转不丢。
  //   ⚠ 口径统一走 resolveIndustryCode(纯函数, 有守卫), 别在这儿自己写回落链。
  const sp = await searchParams;
  const rawIndustry = typeof sp.industry === 'string' ? sp.industry : undefined;
  const cookieIndustry = (await cookies()).get(INDUSTRY_COOKIE_NAME)?.value;
  const industryCode = resolveIndustryCode({
    query: rawIndustry,
    cookie: cookieIndustry,
    profile: user.industryCode,
  });

  const [items, recentReports] = await Promise.all([
    prisma.checklistItem.findMany({
      where: { moduleId: module.id, ...industryItemWhere(industryCode) },
      orderBy: [{ chapter: 'asc' }, { orderIndex: 'asc' }],
    }),
    prisma.report.findMany({
      where: { userId: user.id, moduleId: module.id },
      orderBy: { generatedAt: 'desc' },
      take: 5,
    }),
  ]);
  const { industry: industryItems, general: generalItems } = partitionBySection(sortAuditItems(items));
  const high = items.filter((i) => i.riskLevel === 'HIGH').length;
  const mid = items.filter((i) => i.riskLevel === 'MID').length;
  const low = items.filter((i) => i.riskLevel === 'LOW').length;
  const industryLabel = getIndustryLabel(industryCode);

  return (
    <div className="p-6 md:p-8 space-y-6">
      {/* 转化漏斗: 进入模块 */}
      <TrackPageView event="module_view" props={{ slug }} />
      <div className="flex items-start justify-between gap-4">
        <div>
          <Link href="/dashboard/modules" className="text-sm text-slate-500 hover:text-slate-700">
            ← 返回模块列表
          </Link>
          <h1 className="mt-2 text-2xl font-semibold">{module.name}</h1>
          <p className="mt-1 text-sm text-slate-600">{module.description}</p>
        </div>
      </div>

      {/* ⚠ 统计口径: 有行业专属项时拆成「通用 + 本行业」两个数字,
          别合成一个总数 —— 用户要能一眼看出这个模块给自己多算了什么。 */}
      {industryItems.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="通用审核点" value={generalItems.length} />
          <Stat label={`${industryLabel}专属`} value={industryItems.length} tone="accent" />
          <Stat label="高风险" value={high} tone="high" />
          <Stat label="中风险" value={mid} tone="mid" />
          <Stat label="低风险" value={low} tone="low" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <Stat label="总审核点" value={items.length} />
          <Stat label="高风险" value={high} tone="high" />
          <Stat label="中风险" value={mid} tone="mid" />
          <Stat label="低风险" value={low} tone="low" />
        </div>
      )}

      {industryItems.length > 0 && (
        <p className="-mt-2 text-xs text-slate-500">
          清单已按【{industryLabel}】行业加载: 通用 {generalItems.length} 项一条不少,
          另加本行业专属 {industryItems.length} 项(在审核页与报告里分区呈现)。
        </p>
      )}

      <NewAuditForm moduleSlug={slug} />

      {slug === 'contract' && (
        <>
          <div className="card p-6 bg-gradient-to-br from-violet-50 via-white to-fuchsia-50">
            <div className="flex items-start gap-4">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold">AI 智能审阅合同</h2>
                <p className="mt-1 text-sm text-slate-600">
                  把合同粘贴进来, AI 帮你识别风险点、缺失条款、给整改建议 (5-30 秒出结果)。
                </p>
                <div className="mt-3 flex gap-2">
                  <Link href="/ai/contract-review" className="btn-primary">
                    <Sparkles className="h-4 w-4" />
                    单份审阅
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {slug === 'tax' && (
        <>
          <div className="card p-6 bg-gradient-to-br from-amber-50 via-white to-rose-50">
            <div className="flex items-start gap-4">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-amber-500 to-rose-500 text-white">
                <Calculator className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold">税务计算器 (3 个)</h2>
                <p className="mt-1 text-sm text-slate-600">
                  小规模起征点判定(月 10 万/季 30 万) / 小型微利企业 5% 实际税率 / 印花税 5 类合同秒算。
                  政策依据: 《增值税法》+ 财政部 税务总局公告2026年第10号 + 《企业所得税法》+ 财政部 税务总局公告2023年第12号 + 《印花税法》。
                </p>
              </div>
            </div>
          </div>
          <TaxCalculator />
        </>
      )}

      {recentReports.length > 0 && (
        <div className="card p-6">
          <h2 className="text-lg font-semibold">历史报告</h2>
          <div className="mt-3 divide-y divide-slate-100">
            {recentReports.map((r) => (
              <Link
                key={r.id}
                href={`/dashboard/report/${r.id}`}
                className="flex items-center justify-between py-3 hover:bg-slate-50 -mx-2 px-2 rounded"
              >
                <div className="text-sm">{r.generatedAt.toLocaleString('zh-CN')}</div>
                <div
                  className={
                    r.rating === 'RED'
                      ? 'text-risk-high font-semibold'
                      : r.rating === 'YELLOW'
                        ? 'text-amber-600 font-semibold'
                        : 'text-emerald-600 font-semibold'
                  }
                >
                  {r.rating} · 损失 ¥{(r.totalImpactCents / 100).toLocaleString()}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: 'high' | 'mid' | 'low' | 'accent';
}) {
  const toneClass =
    tone === 'high'
      ? 'text-risk-high'
      : tone === 'mid'
        ? 'text-amber-600'
        : tone === 'low'
          ? 'text-emerald-600'
          : tone === 'accent'
            ? 'text-brand-700'
            : '';
  return (
    <div className="card p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${toneClass}`}>{value}</div>
    </div>
  );
}
