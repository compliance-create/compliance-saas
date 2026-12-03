import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardCheck,
  Download,
  FileText,
  GitBranch,
  Scale,
  ShieldAlert,
} from 'lucide-react';

import { chartUrl, getGuideChapter, listGuideChapters } from '@/lib/labour-guide';
import { lawView } from '@/lib/law-registry';
import { summariseBookChapter } from '@/lib/data/unified-taxonomy';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';
import { AskLabourGuide } from '@/components/marketing/AskLabourGuide';
import { getPlan } from '@/lib/plans';

type Params = Promise<{ chapterId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { chapterId } = await params;
  const d = getGuideChapter(chapterId);
  if (!d) return { title: '主题不存在 · 众泉咨询法商宝典' };
  return {
    title: `${d.chapter.title} · 劳动用工实务库`,
    description: d.chapter.summary.slice(0, 80) + '……',
  };
}

export default async function LabourGuideChapterPage({ params }: { params: Params }) {
  const { chapterId } = await params;
  const d = getGuideChapter(chapterId);
  if (!d) notFound();

  const all = listGuideChapters();
  const idx = all.findIndex((c) => c.chapterId === chapterId);
  const prev = idx > 0 ? all[idx - 1] : null;
  const next = idx >= 0 && idx < all.length - 1 ? all[idx + 1] : null;

  return (
    <main>
      <TrackPageView event="labour_guide_view" props={{ page: 'chapter', chapterId }} />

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
        <Link
          href="/labour-guide"
          className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-brand-600"
        >
          <ArrowLeft className="h-4 w-4" /> 返回劳动用工实务库
        </Link>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="badge-gold">
            第{d.chapter.partNo}篇 · {d.chapter.partName}
          </span>
          <span className="badge">第{d.chapter.chapterNo}章</span>
        </div>

        <h1 className="mt-4 font-serif text-3xl font-bold leading-snug sm:text-4xl">
          {d.chapter.title}
        </h1>
        <p className="mt-4 max-w-3xl leading-relaxed text-slate-700">{d.chapter.summary}</p>

        {/* 关键动作 */}
        {d.chapter.keyActions.length > 0 && (
          <div className="mt-10">
            <h2 className="text-xl font-semibold">关键动作</h2>
            <ul className="mt-4 space-y-3">
              {d.chapter.keyActions.map((a) => (
                <li key={a} className="card flex items-start gap-3 p-4">
                  <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-brand-600" />
                  <span className="text-sm leading-relaxed text-ink-700">{a}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* 流程图 */}
        {d.charts.length > 0 && (
          <div className="mt-12">
            <div className="flex items-center gap-2">
              <GitBranch className="h-5 w-5 text-brand-600" />
              <h2 className="text-xl font-semibold">操作流程图</h2>
            </div>
            {d.charts.map((c) => (
              <figure key={c.id} className="card mt-4 overflow-hidden">
                <figcaption className="border-b border-ink-200/60 px-6 py-4">
                  <h3 className="font-serif text-base font-semibold text-ink-800">{c.title}</h3>
                  {c.subtitle && <p className="mt-1 text-sm text-slate-600">{c.subtitle}</p>}
                </figcaption>
                {/* ⚠ 图来自自绘版式(charts-redrawn), 经 API 路由提供; 不使用出版物中的图 */}
                <div className="overflow-x-auto bg-white px-4 py-6">
                  <img
                    src={chartUrl(c)}
                    alt={c.title}
                    width={900}
                    className="mx-auto h-auto max-w-full"
                    loading="lazy"
                  />
                </div>
                {(c.sourceNote || c.legalBasis.length > 0) && (
                  <div className="border-t border-ink-200/60 bg-slate-50 px-6 py-3">
                    {c.sourceNote && <p className="text-xs text-slate-500">{c.sourceNote}</p>}
                    {c.legalBasis.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {c.legalBasis.map((lb) => (
                          <span key={lb} className="badge badge-low">
                            {lb}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </figure>
            ))}
          </div>
        )}

        {/* 常用表单 */}
        {d.tools.length > 0 && (
          <div className="mt-12">
            <div className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-brand-600" />
              <h2 className="text-xl font-semibold">常用表单</h2>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              每份表单都可以直接下载 Word 模板 —— 打印出来就能填, 要素与填写指引已经排在表里。
            </p>
            <div className="mt-4 space-y-4">
              {d.tools.map((t) => (
                <div key={t.id} className="card p-6">
                  {/* ⚠ 2026-12-03: 表单可直接下载成 Word 模板。
                      模板由展示层数据**运行时生成**(src/lib/labour-guide-forms.ts),
                      不在仓库里放二进制 —— 改一次展示层, 55 份模板同步更新。 */}
                  <div className="flex items-start justify-between gap-4">
                    <h3 className="font-serif text-base font-semibold text-ink-800">{t.name}</h3>
                    <a
                      href={`/api/labour-guide/tool/${t.id}/docx`}
                      download
                      className="btn-secondary flex-shrink-0 whitespace-nowrap text-sm"
                      data-tool-id={t.id}
                    >
                      <Download className="h-4 w-4" />
                      下载 Word 模板
                    </a>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-slate-700">{t.purpose}</p>
                  <div className="mt-3">
                    <p className="text-xs font-medium text-slate-500">使用方式</p>
                    <p className="mt-1 text-sm leading-relaxed text-slate-700">{t.usage}</p>
                  </div>

                  {t.fields.length > 0 && (
                    <div className="mt-4">
                      <p className="text-xs font-medium text-slate-500">必备要素</p>
                      <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {t.fields.map((f) => (
                          <li key={f.label} className="rounded-md bg-slate-50 px-3 py-2">
                            <span className="text-sm font-medium text-ink-800">{f.label}</span>
                            {f.hint && (
                              <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
                                {f.hint}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {t.redFlags.length > 0 && (
                    <div className="mt-4 rounded-md border-l-4 border-risk-high bg-red-50/40 px-4 py-3">
                      <p className="text-xs font-medium text-risk-high">常见问题</p>
                      <ul className="mt-2 space-y-1">
                        {t.redFlags.map((r) => (
                          <li key={r} className="text-sm leading-relaxed text-ink-700">
                            · {r}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {t.legalBasis.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {t.legalBasis.map((lb) => (
                        <span key={lb} className="badge badge-low">
                          {lb}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 风险提示 */}
        {d.risks.length > 0 && (
          <div className="mt-12">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-risk-high" />
              <h2 className="text-xl font-semibold">常见风险提示</h2>
            </div>
            <div className="mt-4 space-y-4">
              {d.risks.map((r) => (
                <div key={r.id} className="card border-l-4 border-risk-high p-6">
                  <h3 className="font-semibold text-ink-800">{r.topic}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-700">{r.issue}</p>
                  <div className="mt-3 rounded-md bg-brand-50/60 px-4 py-3">
                    <p className="text-xs font-medium text-brand-700">建议动作</p>
                    <p className="mt-1 text-sm leading-relaxed text-ink-700">{r.action}</p>
                  </div>
                  {r.legalBasis.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {r.legalBasis.map((lb) => (
                        <span key={lb} className="badge badge-low">
                          {lb}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 法律依据 */}
        {d.laws.length > 0 && (
          <div className="mt-12">
            <div className="flex items-center gap-2">
              <Scale className="h-5 w-5 text-brand-600" />
              <h2 className="text-xl font-semibold">法律依据</h2>
            </div>
            <div className="mt-4 space-y-3">
              {d.laws.map((l) => {
                // ⚠ 效力层级 / 适用范围来自统一法条表(src/lib/law-registry.ts):
                //   地方性法规必须标出"仅××地区适用", 否则全国客户会误以为通用。
                const meta = lawView(l.name);
                return (
                  <div key={l.id} className="quote-legal">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-semibold text-ink-800">{l.name}</span>
                      {l.articles.map((a) => (
                        <span key={a} className="badge badge-low">
                          {a}
                        </span>
                      ))}
                      {meta.badge && (
                        <span className="badge badge-neutral">{meta.badge}</span>
                      )}
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-ink-700">{l.point}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 对应合规审核 —— 实务库与「劳动用工合规」清单的横向引用 */}
        {(() => {
          // ⚠ 只给**章级**对应(章名 + 项数), 不列具体审核项:
          //   实务库是免登录公开页, 清单是付费层 —— 逐条审核项标题属于付费内容,
          //   把它印在公开页上等于把清单白送出去。
          const cross = summariseBookChapter(chapterId);
          if (!cross.siteChapters.length) return null;
          return (
            <div className="mt-12">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="h-5 w-5 text-brand-600" />
                <h2 className="text-xl font-semibold">对应合规审核</h2>
              </div>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
                本主题的内容，在「劳动用工合规」清单里对应下面这些章节 ——
                登录后可以按你公司的实际情况逐条核对，输出风险项并折算成对现金流的影响。
              </p>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {cross.siteChapters.map((c) => (
                  <div key={c.chapter} className="card p-4">
                    <p className="font-serif text-base font-semibold text-ink-800">
                      {c.chapterTitle}
                    </p>
                    <p className="mt-1 text-sm text-slate-600">
                      本主题可支撑 {c.itemCount} 项审核点
                    </p>
                  </div>
                ))}
              </div>
              <div className="mt-4">
                <TrackedLink
                  event="cta_click"
                  props={{ cta: `labour_guide_${chapterId}_checklist` }}
                  href="/register"
                  className="btn-secondary"
                >
                  登录后逐条核对 <ArrowRight className="h-4 w-4" />
                </TrackedLink>
              </div>
            </div>
          );
        })()}

        {/* 就这一章提问 */}
        <div className="mt-14">
          <AskLabourGuide
            chapterId={chapterId}
            title="就这一章提问"
            hint="回答会优先围绕本章内容作答，并标注对应的法条依据。仅供一般性参考，不构成针对个案的法律意见。"
          />
        </div>

        {/* 上下章 */}
        {(prev || next) && (
          <div className="mt-14 grid grid-cols-1 gap-4 border-t border-ink-200/60 pt-8 md:grid-cols-2">
            {prev ? (
              <Link
                href={`/labour-guide/${prev.chapterId}`}
                className="card group p-5 transition hover:border-brand-300"
              >
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <ArrowLeft className="h-3.5 w-3.5" /> 上一主题
                </span>
                <p className="mt-2 font-serif text-base font-semibold text-ink-800 group-hover:text-brand-700">
                  {prev.title}
                </p>
              </Link>
            ) : (
              <span />
            )}
            {next && (
              <Link
                href={`/labour-guide/${next.chapterId}`}
                className="card group p-5 text-right transition hover:border-brand-300"
              >
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  下一主题 <ArrowRight className="h-3.5 w-3.5" />
                </span>
                <p className="mt-2 font-serif text-base font-semibold text-ink-800 group-hover:text-brand-700">
                  {next.title}
                </p>
              </Link>
            )}
          </div>
        )}

        {/* 底部 CTA */}
        <div className="card mt-14 p-8 text-center">
          <h2 className="text-2xl font-bold">按你公司的实际情况再核一遍</h2>
          <p className="mx-auto mt-3 max-w-2xl text-slate-600">
            实务库讲的是通用规则；注册后可以在控制台里按你自己的实际用工情况逐项核对，
            输出风险项并折算成对现金流的影响。
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <TrackedLink
              event="cta_click"
              props={{ cta: `labour_guide_${chapterId}_trial` }}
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
            本页内容为通用实务指引，不替代针对具体情形的法律意见。
          </p>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
