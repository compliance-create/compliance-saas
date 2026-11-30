import Link from 'next/link';
import { Check, Minus, Sparkles } from 'lucide-react';
import { getPlan, listPlans, PLAN_DISPLAY_ORDER, type Plan } from '@/lib/plans';
import { SITE_CONFIG } from '@/lib/site-config';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';

export default function PricingPage() {
  const all = listPlans();
  const byCode = Object.fromEntries(all.map((p) => [p.code, p])) as Record<string, Plan>;
  const ordered = PLAN_DISPLAY_ORDER.map((c) => byCode[c]).filter(Boolean);

  return (
    <main>
      {/* 转化漏斗: 查看定价 */}
      <TrackPageView event="pricing_view" />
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

      <section className="container-narrow py-16">
        <h1 className="text-center text-3xl font-bold">简单透明的定价</h1>
        <p className="mt-3 text-center text-slate-600">
          {getPlan('TRIAL').durationDays} 天免费试用 → 399 元深度体验 → 3000 元全年合规 → 5000 元全年量化决策
        </p>

        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {ordered.map((plan) => (
            <PlanCard key={plan.code} plan={plan} />
          ))}
        </div>

        {/* 档位差异对照表 */}
        <div className="mt-16">
          <h2 className="text-center text-xl font-semibold">档位差异对照</h2>
          <p className="mt-2 text-center text-sm text-slate-500">
            核心差异:¥3000 档提供合规审核与文书起草;¥5000 档额外提供行业方法论量化(把风险折算成营收和利润)
          </p>

          <div className="mt-8 overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-300">
                  <th className="py-3 px-4 text-left font-medium text-slate-600">功能</th>
                  {ordered.map((p) => (
                    <th key={p.code} className="py-3 px-4 text-center font-medium text-slate-700">
                      {p.name}
                      <div className="text-xs font-normal text-slate-500">
                        ¥{(p.amountCents / 100).toLocaleString()}
                        {p.durationDays === 365 ? '/年' : ` / ${p.durationDays}天`}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <Row
                  label="合规审核清单(劳动79项通用+54项行业专属 + 合同100+项 + 税务20项)"
                  plans={ordered}
                  test={(p) => p.code !== 'TRIAL' || true}
                />
                <Row
                  label="自动生成 docx 底稿 / 高管摘要"
                  plans={ordered}
                  test={() => true}
                />
                <Row
                  label="要素式诉状 + 文书起草"
                  plans={ordered}
                  test={() => true}
                />
                <Row
                  label="AI 合同审阅(上传 docx/pdf, 出批注版 Word)"
                  plans={ordered}
                  test={() => true}
                />
                <Row
                  label="财务模型(Excel 导入 或 手动录入数字 → 经营状况看板 + 三年推演)"
                  plans={ordered}
                  test={() => true}
                />
                <Row
                  label="行业方法论量化(风险 → 营收/利润占比)"
                  plans={ordered}
                  test={(p) => p.methodology}
                  highlight
                />
                <Row
                  label="AI 案件分析(参考案例 + 策略建议)"
                  plans={ordered}
                  test={(p) => p.aiCaseAnalysis}
                  highlight
                />
                <Row
                  label="优先客服(7×24 响应)"
                  plans={ordered}
                  test={(p) => p.prioritySupport}
                  highlight
                />
                {/* 2026-10-25: 去掉「电子发票」—— 该功能代码里完全没实现
                    (src 下 *invoice* 零匹配), 写了就是虚假宣传。
                    微信支付本身待商户认证后即可用, 届时本行自动变成真的。 */}
                <Row label="微信支付" plans={ordered} test={() => true} />
              </tbody>
            </table>
          </div>
        </div>

        <p className="mt-10 text-center text-sm text-slate-500">
          所有套餐均含: 基于《行业分析方法论》的审核框架 + 完整法律依据库
        </p>
        <p className="mt-2 text-center text-sm text-slate-400">
          需要企业定制方案?
          <span className="text-brand-600 font-medium">
            客服微信 {SITE_CONFIG.wechat}
          </span>
          {SITE_CONFIG.phone && (
            <>
              <span className="mx-1 text-slate-300">|</span>
              <a href={`tel:${SITE_CONFIG.phone}`} className="hover:text-brand-700">
                电话 {SITE_CONFIG.phone}
              </a>
            </>
          )}
        </p>
      </section>
    </main>
  );
}

function PlanCard({ plan }: { plan: Plan }) {
  const period = plan.durationDays === 365 ? '/ 年' : ` / ${plan.durationDays} 天`;
  const price = plan.amountCents === 0 ? '¥0' : `¥${(plan.amountCents / 100).toLocaleString()}`;
  const features =
    plan.code === 'TRIAL'
      ? ['全模块审核功能', 'docx 底稿 + 高管摘要', '要素式诉状 + 文书起草', 'AI 合同审阅(出批注版 Word)']
      : plan.code === 'TRIAL_99'
        ? [
            '全模块无限次审核',
            'docx 底稿 + 高管摘要',
            '要素式诉状 + 文书起草',
            'AI 合同审阅(出批注版 Word)',
            '到期可抵扣升级年包',
          ]
        : plan.code === 'ANNUAL_3000'
          ? [
              '全模块无限次审核',
              'docx 底稿 + 高管摘要',
              '要素式诉状 + 文书起草',
              'AI 合同审阅(出批注版 Word)',
              '持续更新的审核清单',
              '7×12 客服支持',
            ]
          : [
              '¥3000 档全部功能',
              '行业方法论量化服务',
              '风险 → 营收 / 利润占比',
              'AI 案件分析 + 参考案例',
              '优先客服 7×24 响应',
              '企业定制方案支持',
            ];

  const cta = plan.code === 'TRIAL' ? '立即注册' : '立即订阅';
  const href = plan.code === 'TRIAL' ? '/register' : '/login';

  return (
    <div
      className={`card p-6 flex flex-col ${
        plan.highlight ? 'border-2 border-brand-500 ring-2 ring-brand-100' : ''
      }`}
    >
      <div className="flex items-center gap-2">
        <div className="text-sm font-medium text-slate-500">{plan.name}</div>
        {plan.highlight && (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-brand-500 px-2 py-0.5 text-[10px] font-medium text-white">
            <Sparkles className="h-2.5 w-2.5" />
            主推
          </span>
        )}
        {plan.code === 'ANNUAL_5000' && (
          <span className="rounded-full bg-ink-700 px-2 py-0.5 text-[10px] font-medium text-white">
            全功能
          </span>
        )}
      </div>
      <div className="mt-2 flex items-baseline gap-1">
        <span className="text-3xl font-bold">{price}</span>
        <span className="text-slate-500 text-sm">{period}</span>
      </div>
      <p className="mt-2 text-xs text-slate-500">{plan.tagline}</p>
      <ul className="mt-5 space-y-2 text-sm flex-1">
        {features.map((f) => (
          <li key={f} className="flex items-start gap-2">
            <Check className="h-4 w-4 flex-shrink-0 text-brand-600 mt-0.5" />
            <span>{f}</span>
          </li>
        ))}
        {!plan.methodology && plan.code !== 'TRIAL' && plan.code !== 'TRIAL_99' && (
          <li className="flex items-start gap-2 text-slate-400">
            <Minus className="h-4 w-4 flex-shrink-0 mt-0.5" />
            <span>不含行业方法论量化(升级专业年包解锁)</span>
          </li>
        )}
      </ul>
      <TrackedLink
        event="cta_click"
        props={{ cta: 'pricing_plan', plan: plan.code }}
        href={href}
        className={`mt-6 block text-center ${
          plan.code === 'TRIAL_99' || plan.code === 'ANNUAL_5000'
            ? 'btn-primary'
            : 'btn-secondary'
        }`}
      >
        {cta}
      </TrackedLink>
    </div>
  );
}

function Row({
  label,
  plans,
  test,
  highlight,
}: {
  label: string;
  plans: Plan[];
  test: (p: Plan) => boolean;
  highlight?: boolean;
}) {
  return (
    <tr className="border-b border-slate-100">
      <td className={`py-3 px-4 ${highlight ? 'font-medium text-slate-700' : 'text-slate-600'}`}>
        {label}
      </td>
      {plans.map((p) => {
        const ok = test(p);
        return (
          <td key={p.code} className="py-3 px-4 text-center">
            {ok ? (
              <Check className="h-4 w-4 mx-auto text-brand-600" />
            ) : (
              <Minus className="h-4 w-4 mx-auto text-slate-300" />
            )}
          </td>
        );
      })}
    </tr>
  );
}