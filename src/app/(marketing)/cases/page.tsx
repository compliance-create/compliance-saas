import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, FileSignature, Receipt, Scale, TrendingUp, Users, type LucideIcon } from 'lucide-react';
import { listCases, listCasesByModule, type CaseItem } from '@/lib/cases';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';
import { getPlan } from '@/lib/plans';

const ALL_CASES = listCases();

export const metadata: Metadata = {
  title: '典型合规场景库 · 众泉咨询法商宝典',
  description:
    '小微企业最常见的合规场景：加班费、社保基数、违法解除、采购合同、个体户税负、应收账款。每个场景讲清风险点、平台怎么帮你处理、以及你今天就能做的自查动作。（本页为典型场景示例，非真实客户案例）',
};

// 模块分组(静态分组, 不做客户端筛选器, 保持服务端组件)
const MODULES: { key: CaseItem['module']; label: string; hint: string; icon: LucideIcon }[] = [
  { key: 'labour', label: '劳动用工', hint: '79 项审核点 · 高管摘要与现金流量化', icon: Users },
  { key: 'contract', label: '合同审核', hint: '上传 docx／pdf，输出批注版 Word', icon: FileSignature },
  { key: 'tax', label: '税务合规', hint: '20 项检查 · 申报口径与发票品目', icon: Receipt },
  { key: 'finance', label: '财务经营', hint: '经营看板 + 三年推演', icon: TrendingUp },
  { key: 'legal', label: '法律文书', hint: '13 套模板 · 要素式诉状 · AI 案件分析', icon: Scale },
];

export default function CasesIndexPage() {
  return (
    <main>
      {/* 转化漏斗: 案例页浏览 */}
      <TrackPageView event="case_view" props={{ module: 'all' }} />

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
          <span className="badge-gold">典型合规场景示例 · 非真实客户案例</span>
          <span className="text-sm text-slate-500">共 {ALL_CASES.length} 个场景 · 覆盖 5 个模块</span>
        </div>
        <h1 className="mt-4 text-3xl font-bold sm:text-4xl">典型合规场景库</h1>
        <p className="mt-3 max-w-3xl text-slate-600">
          每个场景讲三件事：这个场景里最常见的风险情形是什么、平台能帮你处理到哪一步、你今天回去就能做的自查动作。
        </p>

        {/* ⚠️ 醒目免责说明 —— 不是脚注, 必须在页面顶部一眼看到 */}
        <div className="card-gold mt-8 border-l-4 border-accent-400 p-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="badge-gold">重要说明</span>
            <span className="text-sm font-medium text-accent-800">请先看这一条</span>
          </div>
          <p className="mt-3 text-base font-bold text-ink-800">
            本页为典型合规场景示例，非真实客户案例；平台上线后逐步替换为真实案例。
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink-600">
            平台目前尚未积累真实付费客户案例，因此这里给出的是「这类问题通常会发生什么」以及
            「平台能帮你做到哪一步」，帮助你在签合同、发工资、报税之前先把自查做完。
            页面中的每一个处理步骤都对应平台内已上线的功能，可自行到控制台核对；
            内容不构成对任何具体案件结果的承诺，也不替代执业律师出具的正式法律意见。
          </p>
        </div>
      </section>

      {/* 按模块静态分组 */}
      <section className="container-narrow pb-16">
        {MODULES.map((m) => {
          const items = listCasesByModule(m.key);
          if (items.length === 0) return null;
          const Icon = m.icon;
          return (
            <div key={m.key} className="mt-12 first:mt-4">
              <div className="flex items-center gap-3 border-b border-ink-200/60 pb-3">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-brand-50 text-brand-600">
                  <Icon className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-xl font-semibold">{m.label}</h2>
                  <p className="text-sm text-slate-500">{m.hint}</p>
                </div>
                <span className="ml-auto text-sm text-slate-400">{items.length} 个场景</span>
              </div>

              <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
                {items.map((c) => (
                  <Link
                    key={c.slug}
                    href={`/cases/${c.slug}`}
                    className="card group flex flex-col p-6 transition hover:border-brand-300 hover:shadow-md"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="badge badge-low">{c.industry}</span>
                      {c.tags.map((t) => (
                        <span key={t} className="badge">
                          {t}
                        </span>
                      ))}
                    </div>
                    <h3 className="mt-3 font-serif text-lg font-semibold leading-snug text-ink-800 group-hover:text-brand-700">
                      {c.title}
                    </h3>
                    <p className="mt-2 line-clamp-4 flex-1 text-sm leading-relaxed text-slate-600">
                      {c.scene}
                    </p>
                    <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600">
                      查看这个场景
                      <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </section>

      {/* 底部转化 CTA */}
      <section className="border-t border-ink-200/60 bg-white py-14">
        <div className="container-narrow text-center">
          <h2 className="text-2xl font-bold">看完场景，先拿自己的情况做一遍</h2>
          <p className="mx-auto mt-3 max-w-2xl text-slate-600">
            注册后可以直接在控制台里跑劳动、合同、税务、财务四个模块的审核与推演，结果按你填的实际情况出。
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <TrackedLink
              event="cta_click"
              props={{ cta: 'cases_trial' }}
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
            典型场景示例不构成结果承诺，实际处理方式需要结合你的合同、用工与财务情况判断。
          </p>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
