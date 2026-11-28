import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import {
  ArrowRight,
  BookOpen,
  FileSignature,
  FileText,
  GitBranch,
  Landmark,
  Scale,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';
import { listIndustries } from '@/lib/industries';
import { getPlan } from '@/lib/plans';
import { guideCounts, listGuideParts } from '@/lib/labour-guide';

export default async function HomePage() {
  const moduleCount = await prisma.module.count({ where: { enabled: true } });
  const itemCount = await prisma.checklistItem.count();
  const cmsCount = await prisma.cmsPage.count({ where: { published: true } });
  const legalCount = await prisma.legalTemplate.count({ where: { enabled: true } });
  const industries = listIndustries();

  // ⚠ 劳动用工实务库(展示层) —— 首页要把它当**主推位**。
  //   展示层文件缺失时**不能让首页整个挂掉**: 首页是最重要的页面,
  //   一个附属板块的数据缺失不应该让整站下线 → 降级成"不显示这一块"。
  let guide: ReturnType<typeof guideCounts> | null = null;
  let guideParts: ReturnType<typeof listGuideParts> = [];
  try {
    guide = guideCounts();
    guideParts = listGuideParts();
  } catch (e) {
    console.error('[home] 劳动用工实务库数据不可用, 首页该板块已降级隐藏:', e);
  }

  return (
    <main>
      {/* 转化漏斗: 落地页浏览(访客还没注册, 这是漏斗最上游) */}
      <TrackPageView event="landing_view" />
      {/* 顶部导航 */}
      <header className="border-b border-ink-200/60 bg-white">
        <div className="container-narrow flex items-center justify-between py-4">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />
            <span className="text-lg font-semibold">众泉咨询法商宝典</span>
          </Link>
          <nav className="hidden items-center gap-6 md:flex">
            <Link href="/pricing" className="text-sm text-ink-700 hover:text-brand-500">
              套餐
            </Link>
            <Link href="/industries" className="text-sm text-ink-700 hover:text-brand-500">
              行业方案
            </Link>
            <Link href="/cases" className="text-sm text-ink-700 hover:text-brand-500">
              典型场景
            </Link>
            <Link href="/labour-guide" className="text-sm text-ink-700 hover:text-brand-500">
              实务库
            </Link>
            <Link href="/method" className="text-sm text-ink-700 hover:text-brand-500">
              方法论
            </Link>
            <Link href="/login" className="text-sm text-ink-700 hover:text-brand-500">
              登录
            </Link>
            <Link href="/register" className="btn-primary">
              免费试用 {getPlan('TRIAL').durationDays} 天
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero - 黑底金字 (重要位置用黑金) */}
      <section className="section-dark relative overflow-hidden">
        <div className="absolute inset-0 bg-black-gold opacity-50" aria-hidden />
        <div className="container-narrow relative py-20 text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-accent-500/30 bg-ink-800/50 px-4 py-1.5 text-xs text-accent-300">
            <Sparkles className="h-3.5 w-3.5" />
            {moduleCount} 大模块 · {legalCount} 文书模板 · AI 量化引擎
          </div>
          <h1 className="mt-6 text-3xl font-bold tracking-tight sm:text-5xl">
            <span className="text-paper-50">把劳动 / 合同 / 税务风险</span>
            <br />
            <span className="text-gold">折算成营收和利润</span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-paper-200/90 sm:text-lg">
            基于「行业分析方法论」, 把你过去只有"违法了会罚多少"的合规视角, 升级为"合规缺失每年让我少赚多少"。
            一次审核, 拿到风险清单 + 高管摘要 + 量化现金流影响。
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
            <TrackedLink
              event="cta_click"
              props={{ cta: 'hero_trial' }}
              href="/register"
              className="btn-gold text-base"
            >
              免费试用 {getPlan('TRIAL').durationDays} 天 <ArrowRight className="h-4 w-4" />
            </TrackedLink>
            <TrackedLink
              event="cta_click"
              props={{ cta: 'hero_pricing' }}
              href="/pricing"
              className="btn-secondary text-base bg-transparent text-paper-50 border-paper-200/30 hover:bg-paper-50/10 hover:text-paper-50"
            >
              查看套餐
            </TrackedLink>
          </div>
          <p className="mt-4 text-sm text-paper-200/60">
            目标用户: 小微企业 / 个体工商户
          </p>
        </div>
      </section>

      {/* 数据 + 价值主张 - 数字用黑金渐变 + flex 同行布局 */}
      <section className="container-narrow py-16">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
          <Stat n={moduleCount} label="平台模块" hint="合规审核 + 财务模型" />
          <Stat n={itemCount} label="审核点" hint="含行业专属审核点" />
          <Stat n={cmsCount} label="方法论" hint="行业知识库" />
          <Stat n={`${getPlan('TRIAL').durationDays}天`} label="免费试用" hint="不绑卡" highlight />
        </div>
      </section>

      {/* 三大功能 - 可点击跳到对应模块 */}
      <section className="bg-paper-100/50 py-16">
        <div className="container-narrow">
          <div className="text-center">
            <h2 className="text-3xl font-bold text-ink-700 sm:text-4xl">
              一套平台, <span className="text-gold">三件事</span>
            </h2>
            <p className="mt-3 text-ink-600">为小微企业和个体工商户量身打造 · 点击了解详情</p>
          </div>

          {/* 三个板块: 法律合规(两个子板块 + 左侧竖列的实务库直入口) / 财务模型 / 行业方法论量化
              法律合规占 2 列 —— 左边一条竖列是「劳动用工实务库」直入口, 右边并排放两个子板块;
              财务模型与行业方法论量化在右侧一列上下叠放。 */}
          <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* ---------- 法律合规 ---------- */}
            <div className="card flex flex-col overflow-hidden lg:col-span-2 sm:flex-row">
              {guide && (
                // ⚠ 左侧竖列: 实务库的**站内直入口** —— 不用先登录, 点一下就进库。
                //   窄屏(手机)时自动摊平成一条横条, 宽屏才是竖列。
                <Link
                  href="/labour-guide"
                  className="group flex w-full shrink-0 flex-row items-center gap-4 border-b border-ink-200/60 bg-gradient-to-r from-brand-50 to-paper-100 p-5 hover:from-brand-100 sm:w-28 sm:flex-col sm:justify-center sm:gap-3 sm:border-b-0 sm:border-r sm:bg-gradient-to-b sm:text-center"
                >
                  <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-brand-500 text-white shadow-sm">
                    <BookOpen className="h-5 w-5" />
                  </span>
                  <span className="text-xs font-semibold leading-tight text-ink-700 group-hover:text-brand-600">
                    劳动用工<span className="hidden sm:inline">
                      <br />
                    </span>
                    实务库
                  </span>
                  {/* 统计数字只在竖列形态显示 —— 手机上这一行要留给「进入」按钮, 挤不下 */}
                  <span className="hidden text-[11px] leading-tight text-ink-500 sm:block">
                    {guide.chapters} 主题
                    <br />
                    {guide.charts} 流程图
                    <br />
                    {guide.tools} 表单
                  </span>
                  <span className="ml-auto inline-flex items-center gap-0.5 text-[11px] font-medium text-brand-600 sm:ml-0">
                    进入 <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </Link>
              )}

              <div className="flex flex-1 flex-col p-6">
                <div className="flex items-center gap-3">
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-sm">
                    <Scale className="h-5 w-5" />
                  </span>
                  <h3 className="text-lg font-semibold text-ink-700">法律合规</h3>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-ink-600">
                  劳动用工与合同两条线并行: 一边查"现在这样用工有没有问题", 一边查"这份合同条款有没有坑"。
                </p>

                {/* flex-1: 网格行高被右列(财务模型/方法论)撑开时, 两个子板块跟着长满, 不留空白 */}
                <div className="mt-5 grid flex-1 gap-3 sm:grid-cols-2">
                  <SubFeature
                    href="/dashboard/modules/labour"
                    icon={<Users className="h-4 w-4" />}
                    title="劳动用工合规"
                    desc="12 章 79 项通用审核点 + 6 个行业 54 项专属审核点, 按用工全生命周期覆盖, 自动生成高管摘要并量化对年化现金流的扣减。"
                  />
                  <SubFeature
                    href="/dashboard/modules/contract"
                    icon={<FileSignature className="h-4 w-4" />}
                    title="合同合规审核"
                    desc="14 大审核维度, 输出 A4 高管版摘要; 支持下载 docx (修订版 + 清洁版 + 审核报告), 同步法律依据。"
                  />
                </div>
              </div>
            </div>

            {/* ---------- 右列: 财务模型 + 行业方法论量化 ---------- */}
            <div className="flex flex-col gap-6">
              <FeatureCard
                href="/dashboard/finance"
                icon={<Landmark className="h-6 w-6" />}
                title="财务模型"
                desc="独立工具 · Excel 导入或手动录入数字, 自动算出毛利率、现金流、偿债能力与未来三年经营推演 —— 把合规风险折算成营收和利润的视角。"
                accent="from-ink-700 to-ink-900"
              />
              <FeatureCard
                href="/method"
                icon={<TrendingUp className="h-6 w-6" />}
                title="行业方法论量化"
                desc="把每一项风险折算为「占营收比」「占净利比」, 用老板听得懂的话呈现合规价值。"
                accent="from-ink-700 to-ink-900"
              />
            </div>
          </div>

          {/* 第四大功能: 法律文书 (新) */}
          <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-1">
            <FeatureCard
              href="/dashboard/legal"
              icon={<Scale className="h-6 w-6" />}
              title="法律文书 + 案件分析"
              desc={`${legalCount} 个要素式诉状模板 (7 大类: 民商/行政/刑事附带民事/知识产权/海事/环境资源/执行), AI 一键生成规范法律文书 + 案件分析 (参考案例 + 法条核验 + 策略)。`}
              accent="from-accent-500 to-accent-700"
              wide
            />
          </div>
        </div>
      </section>

      {/* ---------- 劳动用工实务库: 首页独立板块(运营钩子) ---------- */}
      {guide && (
        <section className="section-dark py-16">
          <div className="container-narrow">
            <div className="grid gap-10 lg:grid-cols-[minmax(0,28rem)_1fr]">
              {/* 左: 说明 + 总量 + 直入按钮
                  ⚠ lg:sticky + lg:self-start: 右边 9 大篇的目录比左列高很多,
                    做成吸顶后, 用户一路往下翻主题时, 「进入劳动用工实务库」的
                    按钮始终在视野里 —— 这是这个板块当运营钩子的关键。 */}
              <div className="lg:sticky lg:top-8 lg:self-start">
                <span className="badge-gold">劳动用工实务库</span>
                <h2 className="mt-4 text-3xl font-bold sm:text-4xl">
                  按用工全生命周期, <span className="whitespace-nowrap text-gold">直接查</span>
                </h2>
                <p className="mt-3 leading-relaxed text-paper-200/85">
                  每一章讲清「法律要求什么」「关键动作有哪些」「该留哪些表单」「哪些情形容易被认定违规」,
                  并附可直接查看的操作流程图与常见风险提示。全部内容依据现行法律法规整理。
                </p>

                <div className="mt-6 grid grid-cols-2 gap-3">
                  {[
                    { label: '实务主题', value: guide.chapters, icon: BookOpen },
                    { label: '操作流程图', value: guide.charts, icon: GitBranch },
                    { label: '常用表单', value: guide.tools, icon: FileText },
                    { label: '法律依据', value: guide.laws, icon: Scale },
                  ].map((s) => {
                    const Icon = s.icon;
                    return (
                      <div
                        key={s.label}
                        className="flex items-center gap-3 rounded-lg border border-paper-200/15 bg-ink-800/60 p-4"
                      >
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-400/15 text-accent-300">
                          <Icon className="h-5 w-5" />
                        </span>
                        <div>
                          <div className="text-xl font-bold text-paper-50">{s.value}</div>
                          <div className="text-xs text-paper-200/70">{s.label}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <Link href="/labour-guide" className="btn-gold">
                    进入劳动用工实务库 <ArrowRight className="h-4 w-4" />
                  </Link>
                  <TrackedLink
                    event="cta_click"
                    props={{ cta: 'home_labour_guide_trial' }}
                    href="/register"
                    className="btn-secondary text-base bg-transparent text-paper-50 border-paper-200/30 hover:bg-paper-50/10 hover:text-paper-50"
                  >
                    免费试用 {getPlan('TRIAL').durationDays} 天
                  </TrackedLink>
                </div>
                <p className="mt-3 text-xs text-paper-200/60">
                  无需注册即可浏览; 注册后可在控制台按你的实际用工情况逐项核对。
                </p>
              </div>

              {/* 右: 9 大篇 → 37 个主题(逐个可点, 直达主题页) */}
              <div className="grid gap-3 sm:grid-cols-2">
                {guideParts.map((part) => (
                  <div
                    key={part.partNo}
                    className="rounded-lg border border-paper-200/15 bg-ink-800/60 p-4"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-semibold text-paper-50">
                        第{part.partNo}篇 · {part.partName}
                      </h3>
                      <span className="shrink-0 text-xs text-paper-200/60">
                        {part.chapters.length} 个主题
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {part.chapters.map((c) => (
                        <li key={c.chapterId}>
                          <Link
                            href={`/labour-guide/${c.chapterId}`}
                            className="group flex items-center justify-between gap-2 text-sm text-paper-200/85 hover:text-accent-300"
                          >
                            <span className="truncate">{c.title}</span>
                            <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 按行业看看 —— 获客入口: 长尾词落到具体行业页 */}
      <section className="bg-paper-100/50 py-16">
        <div className="container-narrow">
          <div className="text-center">
            <h2 className="text-3xl font-bold text-ink-700 sm:text-4xl">
              按你的行业看, <span className="text-gold">坑在哪儿</span>
            </h2>
            <p className="mt-3 text-ink-600">
              每个行业的高频用工与合同雷区, 以及平台里能直接用上的模块
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {industries.map((ind) => (
              <Link
                key={ind.slug}
                href={`/industries/${ind.slug}`}
                className="card group p-5 transition-all hover:-translate-y-0.5 hover:shadow-lg"
              >
                <h3 className="font-semibold text-ink-700 group-hover:text-brand-600 transition-colors">
                  {ind.name}
                </h3>
                <p className="mt-1 text-xs text-ink-500">{ind.audience}</p>
                <p className="mt-3 text-sm leading-relaxed text-ink-700">{ind.headline}</p>
                <div className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-600">
                  看这个行业的合规清单 <ArrowRight className="h-3 w-3" />
                </div>
              </Link>
            ))}
          </div>

          <p className="mt-8 text-center text-sm text-ink-600">
            想知道具体怎么落到营收和利润上? 看
            <Link href="/cases" className="text-brand-600 hover:underline">
              典型合规场景
            </Link>
            , 或直接
            <TrackedLink
              event="cta_click"
              props={{ cta: 'home_industries_trial' }}
              href="/register"
              className="text-brand-600 hover:underline"
            >
              免费试用
            </TrackedLink>
          </p>
        </div>
      </section>

      {/* 后期扩展 */}
      <section className="container-narrow py-16">
        <div className="card p-8">
          <h3 className="text-xl font-semibold text-ink-700">平台如何持续扩展</h3>
          <p className="mt-2 text-ink-600">
            平台以「模块」为单位设计, 任何新方向都能灵活接入:
          </p>
          <ul className="mt-4 space-y-3 text-sm text-ink-700">
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-paper-50 text-xs">1</span>
              <span><strong>数据合规方向</strong> · 隐私合规 / 数据出境 / 个保法 / 网安法等</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-paper-50 text-xs">2</span>
              <span><strong>知识产权方向</strong> · 商标 / 专利 / 著作权 / 商业秘密</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-paper-50 text-xs">3</span>
              <span><strong>行业纵深</strong> · 餐饮 / 教培 / 物流 / 制造 各行业的合规清单</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-paper-50 text-xs">4</span>
              <span><strong>智能合同库</strong> · 行业常用合同模板 + AI 风险审查</span>
            </li>
          </ul>
          <p className="mt-5 text-sm text-ink-500">
            已订阅用户升级新模块免年费, 新用户可单独加购。
          </p>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}

// 数据卡片: 数字 + 文字水平对齐 (解决单字占行)
function Stat({
  n,
  label,
  hint,
  highlight = false,
}: {
  n: number | string;
  label: string;
  hint?: string;
  highlight?: boolean;
}) {
  return (
    <div className={`card p-5 ${highlight ? 'border-accent-400/60 bg-gradient-to-br from-paper-50 to-paper-100' : ''}`}>
      <div className="flex items-baseline gap-2">
        <div className={`text-3xl font-bold ${highlight ? 'text-gold' : 'text-ink-700'}`}>{n}</div>
        <div className="text-sm font-medium text-ink-700">{label}</div>
      </div>
      {hint && <div className="mt-1 text-xs text-ink-500">{hint}</div>}
    </div>
  );
}

// 法律合规板块下的子板块(劳动用工合规 / 合同合规审核)
// 与 FeatureCard 的区别: 子板块**没有独立图标底板**, 而是一张可点的小卡,
// 放在母卡内部 —— 视觉层级上「法律合规」是板块, 这两个是板块里的条目。
function SubFeature({
  href,
  icon,
  title,
  desc,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col rounded-md border border-ink-200/60 bg-paper-50/70 p-4 transition-all hover:-translate-y-0.5 hover:border-brand-300 hover:bg-white hover:shadow-md"
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-600">
          {icon}
        </span>
        <h4 className="text-sm font-semibold text-ink-700 transition-colors group-hover:text-brand-600">
          {title}
        </h4>
      </div>
      <p className="mt-2 flex-1 text-xs leading-relaxed text-ink-600">{desc}</p>
      <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-600">
        了解详情 <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

// 可点击的功能卡片
function FeatureCard({
  href,
  icon,
  title,
  desc,
  accent,
  wide = false,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  desc: string;
  accent: string;
  wide?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`card group p-6 transition-all hover:-translate-y-0.5 hover:shadow-lg ${wide ? 'md:col-span-1' : ''}`}
    >
      <div className="flex items-start gap-4">
        <div className={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-gradient-to-br ${accent} text-white shadow-sm`}>
          {icon}
        </div>
        <div className="flex-1">
          <h3 className="text-lg font-semibold text-ink-700 group-hover:text-brand-600 transition-colors">
            {title}
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-ink-600">{desc}</p>
          <div className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-600">
            了解详情 <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
          </div>
        </div>
      </div>
    </Link>
  );
}
