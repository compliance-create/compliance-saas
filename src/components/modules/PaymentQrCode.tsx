'use client';
// =====================================================
// 支付二维码 (2026-11-17)
// =====================================================
// 为什么必须有这个:
//   PC 扫码支付(NATIVE)返回的是 code_url **字符串**, 必须变成二维码**图片**
//   用户才能扫。之前页面只把 code_url 原文打出来 —— 用户没法扫, 等于收不到钱。
//
// 为什么用 SVG 而不是 <img>:
//   - 不用 canvas、不用图片库、不引入新依赖
//   - 任意分辨率不糊, 微信里长按识别清晰
//   - 直接是 DOM, 能被无障碍工具读到
//
// 编码器在 src/lib/qr.ts(零依赖纯函数, 有单测 + 黄金向量)。
// =====================================================
import { useMemo } from 'react';
import { encodeQr } from '@/lib/qr';
import { getContactText } from '@/lib/site-config';

export function PaymentQrCode({
  text,
  size = 220,
  className,
}: {
  text: string;
  size?: number;
  className?: string;
}) {
  const result = useMemo(() => {
    try {
      const m = encodeQr(text);
      // 静区(quiet zone): 标准要求四周留 4 个模块的空白, 否则有些扫码器识别不了
      const quiet = 4;
      const dim = m.size + quiet * 2;
      // 把所有深色模块拼成一条 path(比每个模块一个 <rect> 省一半节点)
      const parts: string[] = [];
      for (let r = 0; r < m.size; r++) {
        for (let c = 0; c < m.size; c++) {
          if (!m.modules[r][c]) continue;
          const x = c + quiet;
          const y = r + quiet;
          parts.push(`M${x} ${y}h1v1h-1z`);
        }
      }
      return { dim, path: parts.join(''), version: (m.size - 17) / 4 };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [text]);

  if ('error' in result) {
    return (
      <div className="text-xs text-risk-high">
        {/* ⚠ 2026-12-08 第三十七版: 联系方式不再写死, 统一走 site-config */}
        二维码生成失败({result.error})。请改用手动方式购买: {getContactText().bothLabel}
      </div>
    );
  }

  return (
    <div className={className}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${result.dim} ${result.dim}`}
        role="img"
        aria-label="微信支付二维码, 请使用微信扫描"
        shapeRendering="crispEdges"
        style={{ background: '#fff', borderRadius: 8 }}
      >
        <rect width={result.dim} height={result.dim} fill="#ffffff" />
        <path d={result.path} fill="#000000" />
      </svg>
      <div className="mt-1 text-center text-[11px] text-slate-500">
        请使用微信「扫一扫」扫描支付(版本 {result.version})
      </div>
    </div>
  );
}
