import Link from 'next/link';
import { Scale, ArrowLeft } from 'lucide-react';
import { CasesClient } from './CaseSearchBox';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { TrackPageView } from '@/components/track/TrackPageView';

export const metadata = {
  title: '对方背景核查 · 众泉咨询法商宝典',
  description: '输入企业名/法人名, 一键跳转官方数据源, 核查对方资质和涉诉记录',
};

export default function CasesPage() {
  return (
    <main className="min-h-screen bg-paper-50">
      <header className="border-b border-brand-800 bg-brand-950 text-paper-50">
        <div className="container-narrow flex items-center justify-between py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />
            <span className="font-serif text-xl font-semibold tracking-wide">众泉咨询法商宝典</span>
          </Link>
          <Link href="/" className="flex items-center gap-1 text-sm text-paper-200 hover:text-accent-200">
            <ArrowLeft className="h-4 w-4" /> 返回首页
          </Link>
        </div>
      </header>

      <section className="border-b border-brand-200 bg-paper-100 py-12">
        <div className="container-narrow text-center">
          <div className="mb-3 text-sm tracking-widest text-accent-700">CASE LIBRARY</div>
          <h1 className="font-serif text-4xl font-bold tracking-tight text-brand-900 sm:text-5xl">
            对方背景核查
          </h1>
          <div className="divider-gold mx-auto" />
          <p className="mt-4 text-lg text-brand-700">
            输入企业名 / 法人姓名, 一键跳转 6 个官方数据源核查对方资质和涉诉记录
          </p>
        </div>
      </section>

      {/* 转化漏斗: 背景核查页浏览(2 条渠道链接指向这里, 没埋点就等于白投) */}
      <TrackPageView event="partner_check_view" />

      <section className="bg-paper-50 py-12">
        <div className="container-narrow max-w-4xl">
          <CasesClient />

          <div className="mt-10 rounded-sm border-l-4 border-accent-700 bg-paper-100 p-5">
            <h3 className="mb-2 font-serif text-lg font-semibold text-brand-900">
              为什么不做"自动爬取"?
            </h3>
            <ul className="space-y-1.5 text-sm text-brand-700">
              <li>· 裁判文书网有反爬机制(验证码 + IP 限制), 爬取可能违规</li>
              <li>· 第三方爬取数据无官方授权, 涉及合规风险</li>
              <li>· 官方数据源查询免费, 直接跳转最稳</li>
              <li>
                · 我们提供<span className="text-accent-700 font-medium">企业自查</span>模式,
                数据所有权归您, 不存储不缓存
              </li>
            </ul>
          </div>

          <div className="mt-8 rounded-sm border border-brand-200 bg-white p-5 text-sm text-brand-600">
            <div className="mb-2 font-medium text-brand-800">使用建议</div>
            <ol className="ml-5 list-decimal space-y-1 text-brand-700">
              <li>先查"国家企业信用信息公示系统"看对方是否存续、行政处罚</li>
              <li>再查"中国执行信息公开网"看对方是不是失信被执行人</li>
              <li>再查"裁判文书网"看历史诉讼, 重点关注和贵司业务相关的纠纷</li>
              <li>
                如有疑问, 用我方的 AI 合同审阅 → 把查询结果贴进"对方背景" → 让 AI 综合分析
              </li>
            </ol>
          </div>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
