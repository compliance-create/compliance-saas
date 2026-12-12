import { requireUser, getActiveSubscription } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { SubscribeButton } from '@/components/modules/SubscribeButton';
import { getPlan, listSaleablePlans, ACCESS_SLUG_LABELS } from '@/lib/plans';
import { PLAN_DISPLAY_NAMES } from '@/components/layout/plan-names';
import { getContactText } from '@/lib/site-config';
import { readPaymentCapability } from '@/lib/payment-capability';
import { paymentNotReadyNotice } from '@/lib/payment-notice';

export default async function BillingPage() {
  const user = await requireUser();
  const sub = await getActiveSubscription(user.id);
  const allSubs = await prisma.subscription.findMany({
    where: { userId: user.id },
    orderBy: { startedAt: 'desc' },
    take: 10,
  });

  // ⚠ 2026-12-12 第四十五版: 支付通道的真实状态。
  //   以前这个页面**一个字都不提**通道没开通 —— 用户看到「立即支付 ¥2,980」,
  //   点下去才吃一个 503「微信支付通道尚未开通」, 看起来像他自己操作有问题。
  //   现在在页面上方先说清楚, 别让人以为是自己点错了。
  //   ⚠ 判定口径与定价页/下单接口**同一个纯函数**
  //     (src/lib/payment-capability.ts), 不会出现「页面说能付、接口说不能付」。
  //   ⚠ 根 layout 是 force-dynamic, 每次请求都重读 env/证书 ——
  //     通道配好并重启后这一条会**自动**消失, 不需要改代码。
  const payReady = readPaymentCapability().capability === 'ready';

  const saleable = listSaleablePlans();
  // ⚠ 2026-12-09 第三十八版: 顶部文案从档位配置推导, 不再写死 3000 / 5000。
  const std = getPlan('ANNUAL_3000');
  const pro = getPlan('ANNUAL_5000');
  const yuan = (cents: number) => `¥${(cents / 100).toLocaleString()}`;

  return (
    <div className="p-6 md:p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">订阅与账单</h1>
        <p className="mt-1 text-sm text-slate-600">
          {yuan(std.amountCents)} {std.name}提供合规审核与要素式诉状;{yuan(pro.amountCents)}{' '}
          {pro.name}额外提供行业方法论量化与AI 案件分析
        </p>
      </div>

      {/* ⚠ 2026-12-12 第四十五版: 通道未就绪时, **先说清楚再让人点**。
          以前这个页面一个字都不提通道没开通, 用户点「立即支付」才吃 503 ——
          看起来像他自己操作有问题。页面提示条让用户知道「我们还没开通」,
          而不是「你点错了」。
          ⚠ 文案走 payment-notice.ts(单一事实源), 与定价页/下单接口同一句。 */}
      {!payReady && (
        <div
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
          data-payment-notice="not_ready"
        >
          <div className="font-medium">支付通道尚未开通</div>
          <p className="mt-1">{paymentNotReadyNotice()}</p>
        </div>
      )}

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
                {/* 升级提示
                    ⚠ 2026-12-09 第三十八版: 以前按 planCode 写死两句话,
                    而且只提「行业方法论量化」—— 分档重设计后, 试用档缺的是
                    合同/税务/财务模型/要素式诉状, 只提量化等于没提示重点。
                    现在**从档位配置推导**: 列出升到专业年包后**该档真的还没有**的能力。 */}
                {sub && sub.planCode !== 'ANNUAL_5000' && (
                  <div className="mt-2 text-xs text-brand-600">
                    升级专业年包可解锁:{' '}
                    {(() => {
                      const cur = getPlan(sub.planCode);
                      const gains = [
                        ...pro.access
                          .filter((s) => !cur.access.includes(s))
                          .map((s) => ACCESS_SLUG_LABELS[s] ?? s),
                        ...(cur.methodology ? [] : ['行业方法论量化']),
                        ...(cur.aiCaseAnalysis ? [] : ['AI 案件分析']),
                        ...(cur.prioritySupport ? [] : ['优先客服']),
                      ];
                      return gains.length ? gains.join('、') : '全部专业年包能力';
                    })()}
                  </div>
                )}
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
                  {/* ⚠ 2026-12-09 第三十八版: 以前印「{plan.modules.length} 个模块」——
                      那个数字虚高(清单里混着 Module 表的行和文书中心),
                      而且用户看不懂。这里直接列出该档**真的开放**的能力名。 */}
                  {plan.access.map((s) => ACCESS_SLUG_LABELS[s] ?? s).join(' + ')}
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