'use client';

// =====================================================
// 页面浏览埋点 (2026-11-14)
// =====================================================
// 用法(在服务端组件里直接放):
//   <TrackPageView event="landing_view" />
//   <TrackPageView event="module_view" props={{ slug: 'labour' }} />
//
// 为什么是独立组件而不是在每个页面里写 useEffect:
//   页面本身多是服务端组件, 加 'use client' 会把整页拖进客户端包;
//   一个小组件只带一个 useEffect, 代价最小。
//
// 只打一次: 同一个 event+props 组合在组件生命周期内只上报一次
// (React 严格模式会双调用 effect, 不加守卫会重复计数)。
// =====================================================
import { useEffect, useRef } from 'react';
import { track } from '@/lib/track-client';

export function TrackPageView({
  event,
  props,
}: {
  event: string;
  props?: Record<string, unknown>;
}) {
  const firedKey = useRef<string | null>(null);

  useEffect(() => {
    let key = event;
    try {
      key = event + '|' + JSON.stringify(props ?? {});
    } catch {
      /* props 里有循环引用就退化成只按 event 去重 */
    }
    if (firedKey.current === key) return;
    firedKey.current = key;
    track(event, props);
  }, [event, props]);

  return null;
}
