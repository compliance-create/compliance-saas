// 众泉咨询法商宝典 - Service Worker
// 缓存策略:
//   1. 静态资源 (logo, manifest, icons): cache-first
//   2. HTML 页面: network-first, 离线 fallback 到 /offline.html
//   3. API GET 报告/合同/案例: stale-while-revalidate (优先用旧缓存, 后台更新)
//   4. POST/PUT/DELETE: 永远走网络, 不缓存

const CACHE_VERSION = 'zqfsb-v1';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const PRECACHE_URLS = [
  '/',
  '/offline.html',
  '/manifest.json',
  '/logo.svg',
  '/icon-192.svg',
  '/icon-512.svg',
];

// =====================
// install: 预缓存关键资源
// =====================
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

// =====================
// activate: 清理旧缓存
// =====================
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => !k.startsWith(CACHE_VERSION))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// =====================
// fetch: 分发策略
// =====================
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // 同源才处理
  if (url.origin !== self.location.origin) return;

  // 写操作永远走网络
  if (request.method !== 'GET') return;

  // 静态资源 cache-first
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.ico') ||
    url.pathname === '/manifest.json'
  ) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // API GET (报告/合同/案例): stale-while-revalidate
  if (
    url.pathname.startsWith('/api/reports/') ||
    url.pathname.startsWith('/api/contract-review/') ||
    url.pathname.startsWith('/api/ai/contract-review/')
  ) {
    event.respondWith(staleWhileRevalidate(request, RUNTIME_CACHE));
    return;
  }

  // HTML 页面: network-first, 失败 fallback
  if (request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(networkFirstWithOffline(request));
    return;
  }
});

// =====================
// 策略实现
// =====================

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (e) {
    return cached || Response.error();
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const fetchPromise = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || fetchPromise;
}

async function networkFirstWithOffline(request) {
  try {
    const response = await fetch(request);
    return response;
  } catch (e) {
    const cached = await caches.match(request);
    if (cached) return cached;
    const offline = await caches.match('/offline.html');
    if (offline) return offline;
    return new Response('你已离线, 请检查网络连接', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}
