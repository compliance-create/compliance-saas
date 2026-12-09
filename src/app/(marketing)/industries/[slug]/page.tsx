import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { getIndustry, type IndustryModuleSlug } from '@/lib/industries';
import { getPlan } from '@/lib/plans';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';
import { IndustryModuleCta } from '@/components/marketing/IndustryModuleCta';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { decodeRouteParam } from '@/lib/route-param';

/**
 * 模块 slug → 站内真实路由
 *
 * ⚠ legal 没有走 /dashboard/modules/legal:
 *   Module 表里只有 labour / contract / tax / finance 四条记录
 *   (src/lib/modules/registry.ts), 指向 /dashboard/modules/legal 会在鉴权后 404。
 *   法律能力的真实入口是 /dashboard/legal (要素式诉状 + 案件分析 + 文书起草)。
 */
const MODULE_HREF: Record<IndustryModuleSlug, string> = {
  labour: '/dashboard/modules/labour',
  contract: '/dashboard/modules/contract',
  tax: '/dashboard/modules/tax',
  finance: '/dashboard/modules/finance',
  legal: '/dashboard/legal',
};

/**
 * 模块 slug → 站内真实路由(**带行业上下文**)
 *
 * ⚠ 2026-11-27: labour 模块要带 ?industry=<slug>。
 *   行业落地页 → 模块页 → 审核清单, 这一条链上必须把行业传下去,
 *   否则用户在表单里又得手动选一次行业, 审核清单还是那 79 项通用项 ——
 *   正是这次要修的「6 个行业点进去一模一样」。
 *   模块页的 NewAuditForm 会读这个参数预填「所属行业」。
 */
function moduleHref(slug: IndustryModuleSlug, industrySlug: string): string {
  if (slug === 'labour') {
    return `/dashboard/modules/labour?industry=${encodeURIComponent(industrySlug)}`;
  }
  return MODULE_HREF[slug];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  // ⚠ Next 14 交给页面的动态段是被再编码过的, 必须解一次(见 src/lib/route-param.ts)
  const { slug: rawSlug } = await params;
  const slug = decodeRouteParam(rawSlug);
  const industry = getIndustry(slug);
  if (!industry) notFound();

  return {
    title: `${industry.name}合规怎么做 - ${industry.keyword}解决方案 · 众泉咨询法商宝典`,
    description: `${industry.headline} 面向${industry.audience}：劳动用工 12 章 79 项审核点、AI 合同审核（上传 docx/pdf 出批注版 Word）、税务 5 章 20 项审核与财务模型，逐条对照自查${industry.name}的用工、合同与税务风险。`,
    keywords: [
      industry.keyword,
      `${industry.name}合规`,
      `${industry.name}用工`,
      '小微企业合规',
      '劳动用工合规',
    ],
  };
}

export default async function IndustryDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug: rawSlug } = await params;
  const slug = decodeRouteParam(rawSlug);
  const industry = getIndustry(slug);
  if (!industry) notFound();

  // 试用天数取套餐配置的唯一数据源 (env TRIAL_DAYS, 默认 7 天), 不写死天数
  const trialDays = getPlan('TRIAL').durationDays;

  return (
    <main className="min-h-screen bg-paper-50">
      {/* 转化漏斗: 行业落地页浏览 */}
      <TrackPageView event="industry_view" props={{ slug: industry.slug }} />

      <header className="border-b border-ink-200/60 bg-white">
        <div className="container-narrow flex items-center justify-between py-4">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />
            <span className="text-lg font-semibold">众泉咨询法商宝典</span>
          </Link>
          <Link href="/login" className="text-sm text-ink-700 hover:text-brand-600">
            登录
          </Link>
        </div>
      </header>

      {/* Hero: 行业名 + audience + headline */}
      <section className="bg-brand-dark py-14 text-paper-50">
        <div className="container-narrow">
          <Link href="/industries" className="inline-flex items-center gap-1 text-sm text-paper-200 hover:text-accent-200">
            <ArrowLeft className="h-4 w-4" /> 返回行业总览
          </Link>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <h1 className="font-serif text-3xl font-bold text-paper-50 sm:text-4xl">
              {industry.name}合规
            </h1>
            <span className="badge-gold">{industry.keyword}</span>
          </div>
          <p className="mt-3 text-sm text-paper-200">{industry.audience}</p>
          <p className="mt-5 max-w-3xl text-lg leading-relaxed text-paper-100">{industry.headline}</p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <TrackedLink
              event="cta_click"
              props={{ cta: `industry_${industry.slug}_hero` }}
              href="/register"
              className="btn-gold"
            >
              免费试用 {trialDays} 天
            </TrackedLink>
            <a href="#pains" className="text-sm text-paper-100 underline underline-offset-4 hover:text-accent-200">
              先看常见问题
            </a>
          </div>
        </div>
      </section>

      {/* 痛点列表 */}
      <section id="pains" className="container-narrow py-12">
        <h2 className="font-serif text-2xl font-semibold text-ink-700">{industry.name}最常踩的坑</h2>
        <div className="divider-gold mt-3" />
        <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2">
          {industry.pains.map((pain) => (
            <div key={pain.title} className="card p-6">
              <div className="flex items-start gap-3">
                <span className="badge-high shrink-0">高频</span>
                <h3 className="font-semibold text-ink-700">{pain.title}</h3>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-ink-600">{pain.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 该行业对应模块 */}
      <section className="section-dark py-12">
        <div className="container-narrow">
          <h2 className="font-serif text-2xl font-semibold text-paper-50">
            {industry.name}对应可用的合规模块
          </h2>
          <p className="mt-2 text-sm text-paper-200">
            按本行业的高频问题排序。点进去就是该模块的审核清单或工具，注册后可直接使用。
          </p>
          <div className="mt-8 space-y-5">
            {industry.modules.map((module) => (
              <div
                key={module.slug}
                className="flex flex-col gap-4 rounded-lg border border-ink-200/60 bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex-1">
                  <h3 className="font-semibold text-ink-700">{module.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-600">{module.desc}</p>
                  {/* ⚠ 2026-11-27: 如实说明这个行业会多出哪些专属审核项。
                      数字来自 industries.ts 的 labourIndustryItemCount,
                      有守卫测试盯着它与 src/lib/data/labour-industry-items.ts 一致 ——
                      不写「数字对不上」的话, 宁可这里不写。 */}
                  {module.slug === 'labour' && industry.labourIndustryItemCount ? (
                    <p className="mt-2 text-sm leading-relaxed text-ink-600">
                      通用清单一条不少, 另加【{industry.name}】专属审核项{' '}
                      <strong className="font-semibold text-ink-700">
                        {industry.labourIndustryItemCount}
                      </strong>{' '}
                      项(合计 {79 + industry.labourIndustryItemCount} 项)。
                    </p>
                  ) : null}
                </div>
                {/* ⚠ 用 IndustryModuleCta 而不是普通 TrackedLink:
                    点击时把行业写进 cookie —— 未登录跳转会把 ?industry= 丢掉,
                    cookie 才能保证「哪个行业点进来的」不丢(见 src/lib/industry-cookie.ts)。 */}
                <IndustryModuleCta
                  industrySlug={industry.slug}
                  event="cta_click"
                  props={{ cta: `industry_${industry.slug}_${module.slug}` }}
                  href={moduleHref(module.slug, industry.slug)}
                  className="btn-primary shrink-0"
                >
                  开始{module.title}
                  <ArrowRight className="h-4 w-4" />
                </IndustryModuleCta>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="container-narrow py-12">
        <h2 className="font-serif text-2xl font-semibold text-ink-700">{industry.name}常见问题</h2>
        <div className="divider-gold mt-3" />
        <div className="mt-8 space-y-6">
          {industry.faqs.map((faq) => (
            <div key={faq.q}>
              <h3 className="font-semibold text-ink-700">Q：{faq.q}</h3>
              <div className="quote-legal mt-2">{faq.a}</div>
            </div>
          ))}
        </div>
        <p className="mt-6 text-xs text-ink-500">
          以上为一般性说明，不构成针对具体案件的法律意见；涉及个案判断时，请结合审核结果与当地律师意见。
        </p>
      </section>

      {/* 底部 CTA */}
      <section className="border-t border-ink-200/60 bg-paper-100 py-14">
        <div className="container-narrow text-center">
          <h2 className="font-serif text-2xl font-semibold text-ink-700">
            把{industry.name}的用工、合同、税务一次过一遍
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-ink-600">
            注册即可使用劳动用工 12 章 79 项审核点、AI
            合同审核、税务 5 章 20 项审核与财务模型，按清单逐条自查，再决定要不要改。
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <TrackedLink
              event="cta_click"
              props={{ cta: `industry_${industry.slug}_trial` }}
              href="/register"
              className="btn-primary"
            >
              免费试用 {trialDays} 天
            </TrackedLink>
            <TrackedLink
              event="cta_click"
              props={{ cta: `industry_${industry.slug}_pricing` }}
              href="/pricing"
              className="btn-secondary"
            >
              查看档位差异
            </TrackedLink>
          </div>
          <p className="mt-4 text-xs text-ink-500">
            免费试用为注册后自动开通，到期可按需升级年包。
          </p>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
