import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import { listIndustries } from '@/lib/industries';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';
import { SiteFooter } from '@/components/layout/SiteFooter';

export const metadata: Metadata = {
  title: '行业合规解决方案 · 众泉咨询法商宝典',
  description:
    '餐饮门店、商贸零售、专业服务、科技互联网、建筑劳务、制造加工 6 个行业的小微企业合规方案：劳动用工 12 章 79 项审核点、AI 合同审核（出批注版 Word）、税务 5 章 20 项审核与财务模型。',
  keywords: [
    '行业合规',
    '小微企业合规',
    '劳动用工合规',
    '合同审核',
    '税务合规',
    '餐饮店劳动用工合规',
    '商贸零售合规',
  ],
};

export default function IndustriesIndexPage() {
  const industries = listIndustries();

  return (
    <main className="min-h-screen bg-paper-50">
      {/* 转化漏斗: 行业总览页浏览 */}
      <TrackPageView event="industry_index_view" />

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

      <section className="border-b border-ink-200/60 bg-paper-100 py-14">
        <div className="container-narrow text-center">
          <span className="badge-gold">行业合规方案</span>
          <h1 className="mt-4 font-serif text-3xl font-bold text-ink-700 sm:text-4xl">按行业看合规怎么做</h1>
          <div className="divider-gold mx-auto mt-4" />
          <p className="mx-auto mt-5 max-w-3xl text-ink-600">
            同样的法律问题，在不同行业里的答案完全不同。我们把用工、合同、税务的高频问题按行业拆开，
            对照清单逐条自查：劳动用工 12 章 79 项通用审核点，
            <strong className="font-semibold text-ink-700">6 个行业另有 54 项专属审核项</strong>
            （餐饮 8 / 商贸零售 9 / 专业服务 8 / 科技互联网 8 / 建筑劳务 10 / 制造加工 11），
            另有 AI 合同审核、税务 5 章 20 项审核，再把风险放到营收和利润的视角里看。
          </p>
        </div>
      </section>

      <section className="container-narrow py-12">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {industries.map((industry) => (
            <div key={industry.slug} className="card flex flex-col p-6">
              <div className="flex items-center gap-2">
                <h2 className="font-serif text-xl font-semibold text-ink-700">{industry.name}</h2>
                <span className="badge-gold">{industry.keyword}</span>
              </div>
              <p className="mt-2 text-xs text-ink-500">{industry.audience}</p>
              <p className="mt-4 flex-1 text-sm leading-relaxed text-ink-600">{industry.headline}</p>

              <ul className="mt-4 space-y-1.5 border-t border-ink-100 pt-4 text-xs text-ink-500">
                {industry.pains.map((pain) => (
                  <li key={pain.title}>· {pain.title}</li>
                ))}
              </ul>

              <TrackedLink
                event="cta_click"
                props={{ cta: `industry_index_${industry.slug}` }}
                href={`/industries/${industry.slug}`}
                className="btn-secondary mt-5"
              >
                查看{industry.name}方案
                <ArrowRight className="h-4 w-4" />
              </TrackedLink>
            </div>
          ))}
        </div>

        <div className="card mt-10 p-6 text-center">
          <h2 className="font-serif text-lg font-semibold text-ink-700">没找到自己的行业？</h2>
          <p className="mt-2 text-sm text-ink-600">
            平台按通用用工全生命周期、合同六大维度与 5
            章税务清单组织审核点，任何行业都可以直接用清单自查。拿不准属于哪一类，先看通用清单。
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <TrackedLink
              event="cta_click"
              props={{ cta: 'industry_index_trial' }}
              href="/register"
              className="btn-primary"
            >
              注册开始自查
            </TrackedLink>
            <Link href="/pricing" className="btn-secondary">
              查看档位差异
            </Link>
          </div>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
