'use client';

// =====================================================
// 带点击埋点的链接 (2026-11-14)
// =====================================================
// 用法:
//   <TrackedLink event="cta_click" props={{ cta: 'hero_trial' }} href="/register">
//     免费试用
//   </TrackedLink>
//
// 为什么不用 onClick 直接写在服务端组件里:
//   服务端组件不能带事件处理器, 必须由客户端组件包一层。
// =====================================================
import Link from 'next/link';
import { track } from '@/lib/track-client';

type Props = {
  event: string;
  props?: Record<string, unknown>;
  href: string;
  className?: string;
  children: React.ReactNode;
  target?: string;
  rel?: string;
  onClick?: () => void;
};

export function TrackedLink({
  event,
  props,
  href,
  className,
  children,
  ...rest
}: Props) {
  return (
    <Link
      href={href}
      className={className}
      onClick={() => {
        try {
          track(event, props);
        } catch {
          /* 埋点失败不影响跳转 */
        }
        rest.onClick?.();
      }}
      {...rest}
    >
      {children}
    </Link>
  );
}
