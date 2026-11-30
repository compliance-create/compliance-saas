import { getPlan } from '@/lib/plans';
import { TrackPageView } from '@/components/track/TrackPageView';
import RegisterForm from './register-form';

/**
 * 注册页(服务端组件)
 *
 * ⚠ 为什么要拆成「RSC 薄壳 + 客户端表单」(2026-11-19 · 报告 #15 口径统一):
 *   试用天数要显示**实际生效**的天数, 唯一数据源是 src/lib/plans.ts
 *   (读 env TRIAL_DAYS, 默认 3)。客户端组件里非 NEXT_PUBLIC_ 的
 *   process.env 不会被打进包 —— 在客户端直接取会拿到默认值, 与服务端渲染
 *   出来的天数不一致 → hydration mismatch。
 *   所以这里在服务端读出真实天数, 当 props 传给客户端表单。
 *
 * ⚠ 埋点组件放在**页面文件**里, 不放在表单子组件里:
 *   渠道落地页守卫(channel-landing-guard.test.cjs)是按「页面文件里有没有
 *   <TrackPageView event=...>」来判定投放落地页有没有获客级埋点的 ——
 *   埋点标记属于「页面」, 表单只是页面的一部分。
 */
export default function RegisterPage() {
  return (
    <>
      {/* 转化漏斗: 打开注册页 */}
      <TrackPageView event="signup_view" />
      <RegisterForm trialDays={getPlan('TRIAL').durationDays} />
    </>
  );
}
