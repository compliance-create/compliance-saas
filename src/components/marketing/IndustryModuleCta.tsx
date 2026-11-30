'use client';
// =====================================================
// 行业落地页的 CTA (2026-11-27 · 第十四版)
// =====================================================
// 它跟普通链接只差一件事: **点击时把行业写进 cookie**。
//
// ⚠⚠⚠ 为什么非写不可:
//   落地页的 CTA 指向 `/dashboard/modules/labour?industry=<slug>`。
//   用户**未登录**点它 → requireUser() 里 `redirect('/login')` →
//   原始 URL 连同 `?industry=` **整个丢掉** → 登录后落回 /dashboard,
//   用户再从侧边栏进模块, URL 里已经没有行业了 → 79 项通用清单,
//   「6 个行业点进去完全一样」。
//
//   cookie 不依赖登录状态、不依赖跳转链路 —— 过了登录页、注册页、付费墙都丢不了。
//   服务端(模块页)与客户端(表单预填)读的是**同一个** cookie 名
//   (`INDUSTRY_COOKIE_NAME`), 口径不会两边不一致。
//
// ⚠ 为什么放在 client 组件里而不是 server component:
//   server component 不能带事件处理器; 而且要在**点击瞬间**写 cookie,
//   写 cookie 只能在浏览器里做。TrackedLink 本身就是 client 组件, 这里只是包一层。
// =====================================================
import { TrackedLink } from '@/components/track/TrackedLink';
import { writeIndustryCookie } from '@/lib/industry-cookie';

type Props = {
  /** 当前落地页的行业 slug(catering / retail / service / tech / construction / manufacturing) */
  industrySlug: string;
  event: string;
  props?: Record<string, unknown>;
  href: string;
  className?: string;
  children: React.ReactNode;
};

export function IndustryModuleCta({
  industrySlug,
  event,
  props,
  href,
  className,
  children,
}: Props) {
  return (
    <TrackedLink
      event={event}
      props={props}
      href={href}
      className={className}
      onClick={() => {
        try {
          writeIndustryCookie(industrySlug);
        } catch {
          /* 写不进去也不影响跳转 —— 主链路还有 ?industry= 兜底 */
        }
      }}
    >
      {children}
    </TrackedLink>
  );
}
