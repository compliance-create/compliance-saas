import Link from 'next/link';
import { Lock, Sparkles, ArrowRight, BookOpen, Scale } from 'lucide-react';
import { requireUser, hasActiveSubscription } from '@/lib/auth-helpers';
import { redirect } from 'next/navigation';

export const metadata = {
  title: '行业分析方法论 · 众泉咨询法商宝典',
  description: '基于 DCF + 自由现金流 + 折现率,把合规风险折算到营收和利润视角。',
};

export default async function AboutPage() {
  // 1. 必须登录
  let user;
  try {
    user = await requireUser();
  } catch {
    redirect('/login?from=/about');
  }

  // 2. 必须订阅 (ACTIVE)
  // ⚠ 2026-12-09 第三十八版: 原来用 hasModuleAccess(user.id, 'labour') 当「有订阅」的代理。
  //   当前四档都含 labour, 所以这行在当前档位下**恰好**等价 —— 但它语义含混:
  //   这个页面讲的是**方法论文字版**, 不是劳动用工模块。
  //   分档一旦变化(比如试用档收窄到不含 labour), 用模块 slug 当代理就会误伤。
  //   改成显式的「有有效订阅」判定 —— 页面本身不对应任何单一模块。
  const hasAccess = await hasActiveSubscription(user.id);
  if (!hasAccess) {
    redirect('/dashboard/billing?from=/about&reason=method');
  }

  return (
    <main className="min-h-screen bg-paper-50">
      <header className="border-b border-ink-200/60 bg-white">
        <div className="container-narrow flex items-center justify-between py-4">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />
            <span className="text-lg font-semibold">众泉咨询法商宝典</span>
          </Link>
          <Link href="/dashboard" className="text-sm text-brand-500 hover:text-brand-600">
            进入控制台
          </Link>
        </div>
      </header>

      <section className="container-narrow py-12">
        <h1 className="text-3xl font-bold text-ink-700">行业分析方法论 (文字版)</h1>
        <p className="mt-2 text-ink-600">
          完整方法论 14 部分, 基于《高阶商业策略》课程体系
        </p>

        <div className="mt-8 card p-6">
          <h2 className="text-xl font-semibold text-ink-700">方法论体系</h2>
          <p className="mt-3 text-ink-600 leading-relaxed">
            完整 14 部分, 涵盖 DCF 折现、自由现金流、风险量化、报告生成等核心方法论。
            已在控制台的高管摘要与量化报告中落地, 通过审核清单 + 量化引擎自动产出。
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/dashboard" className="btn-primary">
              进入控制台看方法论产物 <ArrowRight className="h-4 w-4" />
            </Link>
            <Link href="/method" className="btn-secondary">
              查看可视化框架
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
