import { requireUser, getActiveSubscription } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { SubscribeButton } from '@/components/modules/SubscribeButton';
import { getPlan, listSaleablePlans } from '@/lib/plans';
import { PLAN_DISPLAY_NAMES } from '@/components/layout/plan-names';
import { getContactText } from '@/lib/site-config';

export default async function BillingPage() {
  const user = await requireUser();
  const sub = await getActiveSubscription(user.id);
  const allSubs = await prisma.subscription.findMany({
    where: { userId: user.id },
    orderBy: { startedAt: 'desc' },
    take: 10,
  });

  const saleable = listSaleablePlans();

  return (
    <div className="p-6 md:p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">订阅与账单</h1>
        <p className="mt-1 text-sm text-slate-600">
          ¥3000 标准年包提供合规审核与要素式诉状;¥5000 专业年包额外提供行业方法论量化与AI 案件分析
        </p>
      </div>

      {/* 当前订阅状态 */}
      <div className="card p-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <div className="text-sm text-slate-500">当前订阅</div>
            {sub ? (
              <>
                <div className="mt-1 text-xl font-semibold">
                  {PLAN_DISPLAY_NAMES[sub.planCode] ?? sub.planCode} · {sub.status}
                </div>
                <div className="text-sm text-slate-500">
                  到期时间: {sub.expiresAt.toISOString().slice(0, 10)}
                  {sub.paidAmountCents != null && sub.paidAmountCents > 0 && (
                    <span className="ml-2">
                      付款: ¥{(sub.paidAmountCents / 100).toLocaleString()}
                    </span>
                  )}
                  {sub.creditCents > 0 && (
                    <span className="ml-2 text-brand-600">
                      体验包抵扣: ¥{(sub.creditCents / 100).toLocaleString()}
                    </span>
                  )}
                </div>
                {/* 升级提示 */}
                {sub.planCode === 'TRIAL' || sub.planCode === 'TRIAL_99' ? (
                  <div className="mt-2 text-xs text-brand-600">
                    当前套餐不含行业方法论量化,升级专业年包可解锁「风险 → 营收 / 利润」量化
                  </div>
                ) : sub.planCode === 'ANNUAL_3000' ? (
                  <div className="mt-2 text-xs text-brand-600">
                    当前标准年包不含行业方法论量化,升级专业年包可解锁
                  </div>
                ) : null}
              </>
            ) : (
              <div className="mt-1 text-xl font-semibold text-slate-700">未订阅</div>
            )}
          </div>
          {sub && sub.planCode !== 'ANNUAL_5000' && (
            <SubscribeButton
              amountCents={getPlan('ANNUAL_5000').amountCents}
              planCode="ANNUAL_5000"
              durationDays={getPlan('ANNUAL_5000').durationDays}
              label={`升级专业年包 ¥${(getPlan('ANNUAL_5000').amountCents / 100).toLocaleString()}`}
            />
          )}
        </div>
      </div>

      {/* 可购买套餐 */}
      <div className="card p-6">
        <h2 className="text-lg font-semibold">选择套餐</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {saleable.map((plan) => {
            const isCurrent = sub?.planCode === plan.code;
            return (
              <div
                key={plan.code}
                className={`rounded-lg border p-4 ${
                  isCurrent
                    ? 'border-slate-200 bg-slate-50 opacity-60'
                    : plan.code === 'ANNUAL_5000'
                      ? 'border-brand-300 bg-brand-50/30'
                      : 'border-slate-200'
                }`}
              >
                <div className="flex items-baseline justify-between">
                  <div className="font-medium">{plan.name}</div>
                  <div className="text-2xl font-bold">
                    ¥{(plan.amountCents / 100).toLocaleString()}
                  </div>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {plan.durationDays === 365 ? '全年' : `${plan.durationDays} 天`} ·{' '}
                  {plan.modules.length} 个模块
                </div>
                <div className="mt-2 text-xs text-slate-600">{plan.tagline}</div>
                <ul className="mt-3 space-y-1 text-xs text-slate-500">
                  <li>· 行业方法论量化: {plan.methodology ? '✓ 含' : '✗ 不含'}</li>
                  <li>· AI 案件分析: {plan.aiCaseAnalysis ? '✓ 含' : '✗ 不含'}</li>
                </ul>
                {!isCurrent && (
                  <div className="mt-3">
                    <SubscribeButton
                      amountCents={plan.amountCents}
                      planCode={plan.code}
                      durationDays={plan.durationDays}
                      label={`订阅 ${plan.name}`}
                    />
                  </div>
                )}
                {isCurrent && (
                  <div className="mt-3 text-xs text-slate-500">✓ 当前套餐</div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 历史记录 */}
      <div className="card p-6">
        <h2 className="text-lg font-semibold">历史记录</h2>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr className="border-b border-slate-200">
              <th className="py-2">订单号</th>
              <th className="py-2">套餐</th>
              <th className="py-2">状态</th>
              <th className="py-2">金额</th>
              <th className="py-2">开始</th>
              <th className="py-2">到期</th>
            </tr>
          </thead>
          <tbody>
            {allSubs.map((s) => (
              <tr key={s.id} className="border-b border-slate-100">
                <td className="py-2 font-mono text-xs">{s.wechatOrderNo ?? '—'}</td>
                <td className="py-2">{PLAN_DISPLAY_NAMES[s.planCode] ?? s.planCode}</td>
                <td className="py-2">
                  <span
                    className={
                      s.status === 'ACTIVE'
                        ? 'badge-low'
                        : s.status === 'PENDING'
                          ? 'badge-mid'
                          : 'badge-high'
                    }
                  >
                    {s.status}
                  </span>
                </td>
                <td className="py-2">¥{((s.paidAmountCents ?? 0) / 100).toLocaleString()}</td>
                <td className="py-2 text-xs">{s.startedAt.toISOString().slice(0, 10)}</td>
                <td className="py-2 text-xs">{s.expiresAt.toISOString().slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {allSubs.length === 0 && (
          <p className="mt-4 text-sm text-slate-500">还没有账单记录</p>
        )}
      </div>

      <p className="text-xs text-slate-400">
        {/* ⚠ 2026-12-08 第三十七版: 联系方式不再写死, 统一走 site-config */}
        付款后本页会自动刷新, 稍等几秒即可看到订阅状态。支付遇到问题请联系{getContactText().bothLabel}。
      </p>

      {/* 退款说明 (2026-12-08 第三十七版) */}
      {/* ⚠ 为什么以前没有这一段:
          退款只能人工去微信商户平台操作, 但**用户根本不知道**这件事的存在 ——
          账单页一个字都没提。用户发现付了钱用不了, 只能自己猜要不要找客服。
          现在把退款路径写出来, 符合《服务条款》「订阅与付费」一节的口径(非法定情形外不予退款),
          也让「付款了没开通」这类异常有明确的下一步。
          ⚠ 引用条款时用**小节标题**而不是「第X条」: 那是本站协议自己的编号,
            不是法条条号, 也不跟站内「条号一律用阿拉伯数字」的体例打架。 */}
      <div className="card p-6 bg-slate-50 border-dashed">
        <div className="text-sm font-medium text-slate-700">付款后没开通怎么办?</div>
        <ul className="mt-2 space-y-1 text-xs text-slate-500">
          <li>· 支付完成后系统会自动开通, 通常几秒内本页就会刷新。</li>
          <li>· 若已扣款但状态仍是「待支付」, 请先刷新本页; 我们每 10 分钟自动与支付渠道核对一次。</li>
          <li>· 仍未开通或需要退款, 请联系{getContactText().bothLabel}, 我们会核实后处理。</li>
          <li>· 依据《服务条款》「订阅与付费」一节, 已支付的费用在法定情形外不予退款。</li>
        </ul>
      </div>
    </div>
  );
}