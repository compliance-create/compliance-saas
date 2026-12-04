import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, ShieldAlert } from 'lucide-react';
import { getCase, listCasesByModule, type CaseItem } from '@/lib/cases';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';
import { getPlan } from '@/lib/plans';
import { decodeRouteParam } from '@/lib/route-param';

const MODULE_LABELS: Record<CaseItem['module'], string> = {
  labour: '劳动用工',
  contract: '合同审核',
  tax: '税务合规',
  finance: '财务经营',
  legal: '法律文书',
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  // ⚠ Next 14 交给页面的动态段是被再编码过的, 必须解一次(见 src/lib/route-param.ts)
  const { slug: rawSlug } = await params;
  const slug = decodeRouteParam(rawSlug);
  const item = getCase(slug);
  if (!item) {
    return { title: '场景不存在 · 众泉咨询法商宝典' };
  }
  return {
    title: `${item.title} · 众泉咨询法商宝典`,
    description: `${MODULE_LABELS[item.module]} · ${item.industry}：${item.scene.slice(0, 60)}……（典型合规场景示例，非真实客户案例）`,
  };
}

export default async function CaseDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug: rawSlug } = await params;
  const slug = decodeRouteParam(rawSlug);
  const item = getCase(slug);
  if (!item) notFound();

  const related = listCasesByModule(item.module)
    .filter((c) => c.slug !== item.slug)
    .slice(0, 3);

  return (
    <main>
      {/* 转化漏斗: 案例页浏览(带 slug, 便于看哪个场景带来注册) */}
      <TrackPageView event="case_view" props={{ slug: item.slug }} />

      <header className="border-b border-slate-200 bg-white">
        <div className="container-narrow flex items-center justify-between py-4">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />
            <span className="text-lg font-semibold">众泉咨询法商宝典</span>
          </Link>
          <Link href="/login" className="text-sm text-slate-700 hover:text-brand-600">
            登录
          </Link>
        </div>
      </header>

      <section className="container-narrow pt-10 pb-16">
        <Link href="/cases" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-brand-600">
          <ArrowLeft className="h-4 w-4" /> 返回典型合规场景库
        </Link>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="badge-gold">典型合规场景示例 · 非真实客户案例</span>
          <span className="badge badge-low">{item.industry}</span>
          {item.tags.map((t) => (
            <span key={t} className="badge">
              {t}
            </span>
          ))}
        </div>

        <h1 className="mt-4 font-serif text-3xl font-bold leading-snug sm:text-4xl">{item.title}</h1>
        <p className="mt-2 text-sm text-slate-500">
          所属模块：{MODULE_LABELS[item.module]}
        </p>

        {/* ⚠️ 免责说明: 详情页同样必须显著, 不能只出现在列表页 */}
        <div className="card-gold mt-8 border-l-4 border-accent-400 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="badge-gold">重要说明</span>
          </div>
          <p className="mt-2 font-semibold text-ink-800">
            本页为典型合规场景示例，非真实客户案例；平台上线后逐步替换为真实案例。
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink-600">
            下面的内容用于说明「这类问题通常长什么样、平台能帮你处理到哪一步」，
            不是任何一家企业的真实经历，也不构成对处理结果的承诺。
          </p>
        </div>

        {/* 场景 */}
        <div className="mt-10">
          <h2 className="text-xl font-semibold">场景：发生了什么</h2>
          <div className="quote-legal mt-4">{item.scene}</div>
        </div>

        {/* 风险 */}
        <div className="mt-10">
          <h2 className="text-xl font-semibold">不处理会怎样</h2>
          <div className="card mt-4 border-l-4 border-risk-high p-6">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-risk-high" />
              <span className="badge-high">风险提示</span>
            </div>
            <p className="mt-3 leading-relaxed text-ink-700">{item.risk}</p>
          </div>
        </div>

        {/* 平台怎么帮你处理 —— 深色区块 */}
        <div className="section-dark mt-10 rounded-lg p-8">
          <div className="flex flex-wrap items-center gap-2">
            <span className="badge-gold">平台功能</span>
            <h2 className="text-xl font-semibold">平台怎么帮你处理</h2>
          </div>
          <ol className="mt-6 list-decimal space-y-4 pl-5 text-paper-100">
            {item.how.map((step) => (
              <li key={step} className="leading-relaxed">
                {step}
              </li>
            ))}
          </ol>
          <p className="mt-6 text-sm text-paper-200/80">
            以上每一步都对应平台内已上线的功能，注册后可在控制台里直接操作。
          </p>
        </div>

        {/* 你今天能做的动作 */}
        <div className="mt-10">
          <h2 className="text-xl font-semibold">你今天就能做的动作</h2>
          <ul className="mt-4 space-y-3">
            {item.actions.map((a) => (
              <li key={a} className="card flex items-start gap-3 p-4">
                <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-brand-600" />
                <span className="text-sm leading-relaxed text-ink-700">{a}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* 相关场景 */}
        {related.length > 0 && (
          <div className="mt-12">
            <h2 className="text-xl font-semibold">相关场景</h2>
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
              {related.map((r) => (
                <Link
                  key={r.slug}
                  href={`/cases/${r.slug}`}
                  className="card group p-5 transition hover:border-brand-300 hover:shadow-md"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="badge badge-low">{r.industry}</span>
                  </div>
                  <h3 className="mt-2 font-serif text-base font-semibold leading-snug text-ink-800 group-hover:text-brand-700">
                    {r.title}
                  </h3>
                  <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-600">
                    查看场景
                    <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* 底部 CTA */}
        <div className="card mt-14 p-8 text-center">
          <h2 className="text-2xl font-bold">先拿自己的情况跑一遍</h2>
          <p className="mx-auto mt-3 max-w-2xl text-slate-600">
            注册后在控制台里填入你的实际用工、合同与财务情况，平台会按审核清单给出风险项，
            并把合规问题折算成对现金流和利润的影响。
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <TrackedLink
              event="cta_click"
              props={{ cta: `case_${item.slug}_trial` }}
              href="/register"
              className="btn-primary"
            >
              免费试用 {getPlan('TRIAL').durationDays} 天 <ArrowRight className="h-4 w-4" />
            </TrackedLink>
            <Link href="/pricing" className="btn-secondary">
              查看套餐
            </Link>
          </div>
          <p className="mt-4 text-sm text-slate-500">
            典型场景示例不构成结果承诺，实际处理方式需要结合你的具体情况判断。
          </p>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
