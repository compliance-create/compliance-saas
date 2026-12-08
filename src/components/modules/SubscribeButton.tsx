'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { track } from '@/lib/track-client';
import { PaymentQrCode } from './PaymentQrCode';
import { getContactText } from '@/lib/site-config';

export function SubscribeButton({
  amountCents,
  planCode = 'ANNUAL_3000',
  durationDays,
  label,
}: {
  amountCents: number;
  planCode?: string;
  durationDays?: number;
  label?: string;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<{
    orderNo: string;
    qrCode?: string;
    prepayId: string;
    amountCents?: number;
    creditCents?: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
  const [pollTip, setPollTip] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ------------------------------------------------------------
  // 支付后轮询订单状态 (2026-11-17)
  // ------------------------------------------------------------
  // 为什么要有: 用户扫码付完钱, 微信回调到服务器有几秒延迟, 回调到了订阅才变 ACTIVE。
  //   前端不查的话, 用户看到的一直是"待支付" → 以为没付上 → 重复下单或找客服退款。
  // 每 3 秒问一次, 一变 ACTIVE 就刷新页面。
  useEffect(() => {
    if (!info || paid) return;
    if (info.prepayId?.startsWith('mock_')) return; // mock 分支自己会激活

    let cancelled = false;
    let tries = 0;
    const MAX_TRIES = 40; // 约 2 分钟

    const tick = async () => {
      if (cancelled) return;
      tries += 1;
      try {
        const res = await fetch(
          `/api/billing/status?orderNo=${encodeURIComponent(info.orderNo)}`,
          { cache: 'no-store' },
        );
        if (res.ok) {
          const j = await res.json();
          const hit = (j.subs || []).find((s: { orderNo?: string | null }) => s.orderNo === info.orderNo);
          if (hit && hit.status === 'ACTIVE') {
            setPaid(true);
            router.refresh();
            return;
          }
        }
      } catch {
        /* 网络抖动忽略, 下一轮再试 */
      }
      if (tries >= MAX_TRIES) {
        // ⚠ 2026-12-08 第三十七版: 联系方式不再写死, 统一走 site-config
        setPollTip(
          `还没收到支付完成通知。如果确认已付款, 请稍后刷新页面; 或${getContactText().bothLabel}核实。`,
        );
        return;
      }
      timerRef.current = setTimeout(tick, 3000);
    };
    timerRef.current = setTimeout(tick, 3000);

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [info, paid, router]);

  async function startPay() {
    // 转化漏斗: 点了"立即支付"(服务端另有 checkout_started)
    try {
      track('upgrade_clicked', { plan: planCode, amountCents });
    } catch {
      /* 埋点失败不影响支付 */
    }
    setLoading(true);
    setError(null);
    setPaid(false);
    setPollTip(null);
    const res = await fetch('/api/billing/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planCode }),
    });
    const j = await res.json();
    setLoading(false);
    if (j.error) {
      // 2026-10-25: 后端会返回可读的中文 message(如支付通道未开通), 优先展示它,
      // 否则用户只能看到 "payment_not_configured" 这种机器错误码。
      setError(j.message || j.error);
      return;
    }
    // 免费套餐直接激活
    if (j.free) {
      router.refresh();
      alert(j.message || '已激活');
      return;
    }
    setInfo(j);
    // mock 模式: 自动确认支付 (仅本地开发, 生产 mock 已强制关闭)
    // ⚠ 这里原本调的是 PUT /api/wechat/pay/notify —— 那个免鉴权后门已于
    //   2026-10-25 删除。改走 POST 的 mock 回调分支, 且该分支只在
    //   NODE_ENV != production 且 ALLOW_MOCK_INTEGRATIONS=1 时才会生效,
    //   生产环境 POST 走的是真实验签+解密路径, 构造的报文会被拒。
    if (j.prepayId?.startsWith('mock_')) {
      setTimeout(async () => {
        await fetch('/api/wechat/pay/notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            out_trade_no: j.orderNo,
            transaction_id: `mock_tx_${j.orderNo}`,
            amount: { total: j.amountCents, payer_total: j.amountCents },
            attach: '',
            success: true,
          }),
        });
        router.refresh();
        setInfo(null);
        alert('支付成功! 订阅已激活');
      }, 1500);
    }
  }

  if (info) {
    const isMock = !!info.prepayId?.startsWith('mock_');
    return (
      <div className="text-sm">
        <div className="text-slate-700">订单已创建: {info.orderNo}</div>
        {(info.creditCents ?? 0) > 0 && (
          <div className="mt-1 text-xs text-brand-600">
            体验包抵扣 ¥{((info.creditCents ?? 0) / 100).toLocaleString()} · 实付 ¥
            {((info.amountCents ?? amountCents) / 100).toLocaleString()}
          </div>
        )}

        {isMock ? (
          <div className="mt-1 text-xs text-slate-500">🧪 mock 模式: 1.5 秒后自动激活...</div>
        ) : paid ? (
          <div className="mt-2 text-xs text-brand-600">✓ 已收到支付, 订阅已开通</div>
        ) : (
          <>
            <div className="mt-1 text-xs text-slate-500">请使用微信扫描下方二维码完成支付</div>
            {/* ⚠ 之前这里只把 code_url 原文打出来, 用户**没法扫** —— 等于收不到钱 */}
            {info.qrCode && (
              <div className="mt-2 inline-block">
                <PaymentQrCode text={info.qrCode} size={220} />
              </div>
            )}
            <div className="mt-2 text-[11px] text-slate-400">
              支付完成后本页会自动更新; 也可以手动
              <button
                type="button"
                className="ml-1 underline"
                onClick={() => router.refresh()}
              >
                刷新页面
              </button>
            </div>
            {pollTip && <div className="mt-1 text-[11px] text-risk-high">{pollTip}</div>}
          </>
        )}
      </div>
    );
  }

  // 默认 label: ¥xxx / 30 天 或 ¥xxx / 年
  const defaultLabel = durationDays
    ? `立即支付 ¥${(amountCents / 100).toLocaleString()} / ${durationDays === 365 ? '年' : durationDays + '天'}`
    : `立即支付 ¥${(amountCents / 100).toLocaleString()}`;

  return (
    <div className="flex flex-col items-end gap-1">
      <button onClick={startPay} className="btn-primary" disabled={loading}>
        {loading ? '创建订单...' : label ?? defaultLabel}
      </button>
      {error && <div className="text-xs text-risk-high">{error}</div>}
    </div>
  );
}
