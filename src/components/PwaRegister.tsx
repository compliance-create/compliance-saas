'use client';

import { useEffect } from 'react';

/**
 * PWA Service Worker 注册
 * - 仅在生产环境注册 (开发环境会一直 reload)
 * - 监听 controllerchange 自动 reload (新 SW 接管)
 */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof window === 'undefined') return;
    if (!('serviceWorker' in navigator)) return;

    const onLoad = () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          // 检查更新 (每小时一次)
          setInterval(() => reg.update(), 60 * 60 * 1000);
        })
        .catch(() => {
          // 静默失败, 不打扰用户
        });
    };

    // 监听新 SW 接管, 自动 reload 拿新内容
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    if (document.readyState === 'complete') {
      onLoad();
    } else {
      window.addEventListener('load', onLoad, { once: true });
    }
  }, []);

  return null;
}
