// 最小 service worker：只满足 PWA 安装条件，不做缓存（避免陈旧页面）。
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  // 全部直连网络；离线时交给浏览器自身处理。
  e.respondWith(fetch(e.request).catch(() => new Response('离线，且资源未缓存', { status: 503 })))
})
