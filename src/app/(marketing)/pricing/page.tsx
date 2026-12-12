import Link from 'next/link';
import { Check, Minus, Sparkles } from 'lucide-react';
import {
  getPlan,
  listPlans,
  planAllowsAccess,
  PLAN_DISPLAY_ORDER,
  ACCESS_SLUG_LABELS,
  type Plan,
} from '@/lib/plans';
import { planFeatures } from '@/lib/pricing-features';
import { AI_DAILY_QUOTA, AI_QUOTA_WEIGHTS } from '@/lib/ai-quota-limits';
import { SITE_CONFIG } from '@/lib/site-config';
import { readPaymentCapability } from '@/lib/payment-capability';
import { paymentNotReadyNotice } from '@/lib/payment-notice';
import { TrackPageView } from '@/components/track/TrackPageView';
import { TrackedLink } from '@/components/track/TrackedLink';

export default function PricingPage() {
  const all = listPlans();
  const byCode = Object.fromEntries(all.map((p) => [p.code, p])) as Record<string, Plan>;
  const ordered = PLAN_DISPLAY_ORDER.map((c) => byCode[c]).filter(Boolean);

  // ⚠ 2026-12-09 第三十八版: 顶部阶梯文案**从档位配置推导**, 不再写死 399 / 3000 / 5000。
  //   以前这一行是硬编码的价格串 —— 改价必须改两处, 忘一处就是对外承诺与实际不符。
  const priceLine = ordered
    .map((p) =>
      p.amountCents === 0
        ? `${p.durationDays} 天免费试用`
        : `¥${(p.amountCents / 100).toLocaleString()} ${p.durationDays === 365 ? '全年' : `${p.durationDays} 天`}`,
    )
    .join(' → ');

  // 每一档开放什么, 也从 access 清单推导(单一事实源)
  const scopeLine = ordered
    .map((p) => `${p.name}:${p.access.map((s) => ACCESS_SLUG_LABELS[s] ?? s).join(' + ')}`)
    .join(' → ');

  const std = getPlan('ANNUAL_3000');
  const pro = getPlan('ANNUAL_5000');

  // ⚠ 2026-12-08 第三十七版: 支付通道的真实状态。
  //   以前这一行写死打勾, 与实际配置不符(通道根本没开通)。
  //   现在读真实配置 —— 判定逻辑的单一事实源在 src/lib/payment-capability.ts,
  //   下单接口用的是同一个纯函数, 不会出现「页面说能付、接口说不能付」。
  //   ⚠ 根 layout 是 force-dynamic, 所以每次请求都会重新读 env/证书,
  //     通道配好并重启后这一行会**自动**变成打勾, 不需要改代码。
  const payReady = readPaymentCapability().capability === 'ready';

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
        <p className="mt-3 text-center text-slate-600">{priceLine}</p>
        <p className="mt-2 text-center text-sm text-slate-500">{scopeLine}</p>

        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {ordered.map((plan) => (
            <PlanCard key={plan.code} plan={plan} />
          ))}
        </div>

        {/* 档位差异对照表 */}
        <div className="mt-16">
          <h2 className="text-center text-xl font-semibold">档位差异对照</h2>
          <p className="mt-2 text-center text-sm text-slate-500">
            核心差异:{std.name}(¥{(std.amountCents / 100).toLocaleString()})提供全模块合规审核与要素式诉状;
            {pro.name}(¥{(pro.amountCents / 100).toLocaleString()})额外提供行业方法论量化(把风险折算成营收和利润)、AI 案件分析与优先客服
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
                {/* ⚠ 2026-12-09 第三十八版: 每行的打勾/横杠**一律由 access 清单推导**
                    (planAllowsAccess), 不再写死 —— 以前「合规审核清单」那一行是
                    `test={(p) => p.code !== 'TRIAL' || true}`, 恒真, 恒绿。
                    现在 data-feature / data-plan / data-state 三个属性把
                    「哪一行 / 哪一档 / 什么状态」印在渲染产物上,
                    守卫 tests/unit/plan-tiering.test.cjs 直接对着 HTML 判定,
                    页面与实际权限分叉即报红。 */}
                <Row
                  feature="labour"
                  label="劳动用工合规审核(劳动79项通用+54项行业专属)"
                  plans={ordered}
                  test={bySlug('labour')}
                />
                <Row
                  feature="contract"
                  label="合同合规审核(风险标注 + 修改建议 + 批注版下载)"
                  plans={ordered}
                  test={bySlug('contract')}
                />
                <Row
                  feature="tax"
                  label="税务合规审核(风险识别与量化)"
                  plans={ordered}
                  test={bySlug('tax')}
                />
                <Row
                  feature="finance"
                  label="财务模型(Excel 导入 → 经营状况看板 + 三年推演)"
                  plans={ordered}
                  test={bySlug('finance')}
                />
                <Row
                  feature="legal"
                  label="要素式诉状(按最高人民法院标准范例填空, 出 Word / PDF 成稿)"
                  plans={ordered}
                  test={bySlug('legal')}
                />
                <Row
                  feature="labour"
                  label="自动生成 docx 底稿 / 高管摘要"
                  plans={ordered}
                  test={bySlug('labour')}
                />
                {/* ⚠ 2026-12-01: 「要素式诉状」与「文书起草」是两个东西:
                    · 要素式诉状 = **已上线**(7 大类 63 套模板 → 填空 →
                      /api/legal/yaosu/standard 按最高人民法院《要素式诉状》标准范例
                      出 docx + pdf), 按档位开放(见上表)。
                    · 文书起草 = **未上线**(/dashboard/legal/draft 还是「即将上线」占位页)。
                    所以「文书起草」单独一行, 如实标「即将上线」, 不打勾。 */}
                <Row
                  label="文书起草(自由描述生成合同 / 函件 / 协议等任意类型文书)"
                  plans={ordered}
                  test={() => 'soon'}
                />
                <ValueRow
                  label="AI 每日额度"
                  plans={ordered}
                  value={(p) => `${AI_DAILY_QUOTA[p.code]} 点`}
                />
                <Row
                  feature="contract"
                  label="AI 合同审阅(上传 docx/pdf, 出批注版 Word)"
                  plans={ordered}
                  test={bySlug('contract')}
                />
                <Row
                  feature="methodology"
                  label="行业方法论量化(风险 → 营收/利润占比)"
                  plans={ordered}
                  test={(p) => p.methodology}
                  highlight
                />
                <Row
                  feature="aiCaseAnalysis"
                  label="AI 案件分析(参考案例 + 策略建议)"
                  plans={ordered}
                  test={(p) => p.aiCaseAnalysis}
                  highlight
                />
                <Row
                  feature="prioritySupport"
                  label="优先客服(7×24 响应)"
                  plans={ordered}
                  test={(p) => p.prioritySupport}
                  highlight
                />
                {/* ⚠ 2026-10-25: 去掉「电子发票」—— 该功能代码里完全没实现
                    (src 下 *invoice* 零匹配), 写了就是虚假宣传。

                    ⚠ 2026-12-08 第三十七版: 「微信支付」这一行以前写死
                    `test={() => true}` —— 给所有档位打勾, 但通道其实**没开通**,
                    用户点进去必然撞 503「支付通道尚未开通」。
                    那是**对外承诺与事实不符**(虚假宣传风险), 必须改。
                    现在按**真实配置**渲染: 通了打勾, 没通标「即将上线」。
                    于是通道一开通, 这一行自动变成真的 —— 注释里承诺了三年
                    那句话从今天起才真的成立, 而不是靠人记得回来改代码。 */}
                <Row
                  label={payReady ? '微信支付' : '微信支付(即将上线)'}
                  plans={ordered}
                  test={() => (payReady ? true : 'soon')}
                />
                {!payReady && (
                  <tr className="border-b-slate-100">
                    <td className="py-3 px-4 text-xs text-slate-400" colSpan={ordered.length}>
                      {/* ⚠ 2026-12-12 第四十五版: 文案改走 payment-notice.ts ——
                          以前这里写死「在线支付通道尚未开通, 当前可先免费试用; 需要立即开通请联系客服微信 X。」,
                          而下单接口写的是「微信支付通道尚未开通, 暂时无法在线付款。请...了解开通进展。」——
                          两处口径不一样, 用户看到哪种说法取决于他落在哪个页面。
                          现在三处(定价页/账单页/下单接口)共用同一句。 */}
                      {paymentNotReadyNotice()}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* ⚠ 2026-12-01: 「AI 每日额度」是**点数**不是次数 —— 一次合同审阅
              要扣 3 点, 一次问答只扣 1 点。不解释清楚, 用户会以为
              「60 点 = 60 次合同审阅」。权重直接取事实源, 不写死。 */}
          <p className="mt-4 text-center text-xs text-slate-400">
            AI 额度按功能计点: 问答 / 审核点解读 / 报告摘要各 {AI_QUOTA_WEIGHTS.chat} 点,
            法律文书生成 {AI_QUOTA_WEIGHTS['legal-generate']} 点,
            合同审阅与案件分析各 {AI_QUOTA_WEIGHTS['contract-review']} 点;
            额度按账号计, 每日 0 点自动重置。
          </p>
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

/** 某一行的打勾与否, 由该档位的 access 清单决定 */
function bySlug(slug: string) {
  return (p: Plan) => planAllowsAccess(p, slug);
}

function PlanCard({ plan }: { plan: Plan }) {
  const period = plan.durationDays === 365 ? '/ 年' : ` / ${plan.durationDays} 天`;
  const price = plan.amountCents === 0 ? '¥0' : `¥${(plan.amountCents / 100).toLocaleString()}`;
  // ⚠ 2026-12-01: 权益清单挪到 src/lib/pricing-features.ts —— 页面与守卫共用同一份,
  //   守卫才能「编译后真跑」直接检查印出去的字。原来的写法:
  //   · 「全模块无限次审核」是**假话**(AI 按日限配额), 已改成只讲范围 + 单列配额;
  //   · 「要素式诉状 + 文书起草」捆在一起打勾, 但文书起草没上线, 已拆开。
  const features = planFeatures(plan.code);

  const cta = plan.code === 'TRIAL' ? '立即注册' : '立即订阅';
  // ⚠ 2026-12-08 第三十七版: 付费档以前指到 `/login` —— 用户点「立即订阅」
  //   落到登录页, 登录完回到**仪表盘**, 还得自己再找一遍「订阅与账单」。
  //   断链。现在带 callbackUrl 直达账单页: 登录后直接落在付款按钮上。
  //   (login-form.tsx 已经支持读 callbackUrl, 这里只是把它用起来)
  const href =
    plan.code === 'TRIAL'
      ? '/register'
      : `/login?callbackUrl=${encodeURIComponent('/dashboard/billing')}`;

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

/**
 * 对照表的一行。
 *
 * test 返回三种状态:
 *   true        → 有这个权益(打勾)
 *   false       → 没有(横杠)
 *   'soon'      → **还没上线**(标「即将上线」)
 *
 * ⚠ 'soon' 是 2026-12-01 加的第三态: 未上线的功能不能打勾(虚假宣传),
 *   也不该用横杠装作"没这回事"(用户在 dashboard 里能看见「即将上线」徽标),
 *   如实标出来最省事。
 *
 * ⚠ 2026-12-09 第三十八版: 渲染产物上带三个属性 ——
 *   data-feature(这一行说的是哪个能力) / data-plan(这一格属于哪一档) /
 *   data-state(这一格是 on / off / soon)。
 *   守卫直接读渲染出来的 HTML 来判定「页面印的对勾」与「实际权限」是否一致,
 *   不去 grep 源码字符串 —— 页面改了没改, 一眼就能看出来。
 */
function Row({
  label,
  plans,
  test,
  highlight,
  feature,
}: {
  label: string;
  plans: Plan[];
  test: (p: Plan) => boolean | 'soon';
  highlight?: boolean;
  feature?: string;
}) {
  return (
    <tr className="border-b border-slate-100" data-feature={feature}>
      <td className={`py-3 px-4 ${highlight ? 'font-medium text-slate-700' : 'text-slate-600'}`}>
        {label}
      </td>
      {plans.map((p) => {
        const state = test(p);
        const stateAttr = state === 'soon' ? 'soon' : state ? 'on' : 'off';
        return (
          <td
            key={p.code}
            data-plan={p.code}
            data-state={stateAttr}
            className="py-3 px-4 text-center"
          >
            {state === 'soon' ? (
              <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                即将上线
              </span>
            ) : state ? (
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

/** 对照表的一行, 单元格是**文字**而不是勾叉(如「AI 每日额度」) */
function ValueRow({
  label,
  plans,
  value,
}: {
  label: string;
  plans: Plan[];
  value: (p: Plan) => string;
}) {
  return (
    <tr className="border-b border-slate-100">
      <td className="py-3 px-4 font-medium text-slate-700">{label}</td>
      {plans.map((p) => (
        <td key={p.code} className="py-3 px-4 text-center text-slate-700">
          {value(p)}
        </td>
      ))}
    </tr>
  );
}
