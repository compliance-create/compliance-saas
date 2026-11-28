import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, BookOpen, FileText, GitBranch, Scale, ShieldAlert } from 'lucide-react';

import { guideCounts, listGuideParts } from '@/lib/labour-guide';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';
import { AskLabourGuide } from '@/components/marketing/AskLabourGuide';
import { getPlan } from '@/lib/plans';

export const metadata: Metadata = {
  title: '劳动用工实务库 · 众泉咨询法商宝典',
  description:
    '按用工全生命周期整理的劳动用工实务知识库：招聘入职、劳动合同、规章制度、工时休假、薪酬支付、社会保险、解除终止、灵活用工。每个主题给出法律要求、关键动作、常用表单与风险提示，流程图可在线查看。',
};

export default function LabourGuideIndexPage() {
  const parts = listGuideParts();
  const counts = guideCounts();

  return (
    <main>
      <TrackPageView event="labour_guide_view" props={{ page: 'index' }} />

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

      <section className="container-narrow pt-12 pb-8">
        <div className="flex flex-wrap items-center gap-3">
          <span className="badge-gold">劳动用工实务库</span>
          <span className="text-sm text-slate-500">
            {counts.chapters} 个主题 · {counts.charts} 张流程图 · {counts.tools} 套表单 ·{' '}
            {counts.laws} 条法律依据
          </span>
        </div>
        <h1 className="mt-4 text-3xl font-bold sm:text-4xl">劳动用工实务库</h1>
        <p className="mt-3 max-w-3xl text-slate-600">
          按用工全生命周期组织：每一章讲清「法律要求什么」「关键动作有哪些」「该留哪些表单」
          「哪些情形容易被认定违规」，并附可直接查看的操作流程图与常见风险提示。
          全部内容依据现行法律法规整理。
        </p>

        <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            { label: '实务主题', value: counts.chapters, icon: BookOpen },
            { label: '操作流程图', value: counts.charts, icon: GitBranch },
            { label: '常用表单', value: counts.tools, icon: FileText },
            { label: '法律依据', value: counts.laws, icon: Scale },
          ].map((s) => {
            const Icon = s.icon;
            return (
              <div key={s.label} className="card flex items-center gap-3 p-4">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-brand-50 text-brand-600">
                  <Icon className="h-5 w-5" />
                </span>
                <div>
                  <div className="text-xl font-bold text-ink-800">{s.value}</div>
                  <div className="text-xs text-slate-500">{s.label}</div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 按篇分组 */}
      <section className="container-narrow pb-16">
        {parts.map((part) => (
          <div key={part.partNo} className="mt-12 first:mt-4">
            <div className="flex items-center gap-3 border-b border-ink-200/60 pb-3">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-brand-50 text-brand-600">
                <BookOpen className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-xl font-semibold">
                  第{part.partNo}篇 · {part.partName}
                </h2>
                <p className="text-sm text-slate-500">{part.chapters.length} 个主题</p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
              {part.chapters.map((c) => (
                <Link
                  key={c.chapterId}
                  href={`/labour-guide/${c.chapterId}`}
                  className="card group flex flex-col p-6 transition hover:border-brand-300 hover:shadow-md"
                >
                  <h3 className="font-serif text-lg font-semibold leading-snug text-ink-800 group-hover:text-brand-700">
                    {c.title}
                  </h3>
                  <p className="mt-2 line-clamp-3 flex-1 text-sm leading-relaxed text-slate-600">
                    {c.summary}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    {c.chartCount > 0 && <span>{c.chartCount} 张流程图</span>}
                    {c.toolCount > 0 && <span>{c.toolCount} 套表单</span>}
                    {c.riskCount > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        {c.riskCount} 条风险提示
                      </span>
                    )}
                  </div>
                  <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600">
                    查看这个主题
                    <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                  </span>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </section>

      {/* 问一句 */}
      <section className="container-narrow pb-16">
        <div className="mb-8 max-w-3xl">
          <h2 className="text-2xl font-bold">问一句：把用工上的具体问题交给我们</h2>
          <p className="mt-3 leading-relaxed text-slate-600">
            把你正在纠结的用工问题直接写下来，回答只依据本站实务库整理出来的内容，
            并标注对应的法条依据与实务条目。仅供一般性参考，不构成针对个案的法律意见。
          </p>
        </div>
        <AskLabourGuide />
      </section>

      {/* 底部 CTA */}
      <section className="border-t border-ink-200/60 bg-white py-14">
        <div className="container-narrow text-center">
          <h2 className="text-2xl font-bold">把这一库用在自己公司的用工上</h2>
          <p className="mx-auto mt-3 max-w-2xl text-slate-600">
            实务库讲的是通用规则；注册后可以在控制台里按你自己的实际用工情况逐项核对，
            输出风险项并折算成对现金流的影响。
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <TrackedLink
              event="cta_click"
              props={{ cta: 'labour_guide_trial' }}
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
            本库内容为通用实务指引，不替代针对具体情形的法律意见。
          </p>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
