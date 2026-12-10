// VERO service worker: makes the app open and the cashier keep working with no connection.
// Pages and their scripts are cached on install; data comes from the app's own saved copy.
const CACHE = 'vero-shell-v3';
const ROUTES = ['/', '/pos', '/products', '/orders', '/sales', '/customers', '/reservations', '/treasury', '/shift', '/devices', '/purchases', '/reports', '/shipping', '/settings', '/stocktake', '/login', '/movements', '/web-returns', '/loyalty/overview', '/loyalty/members', '/staff/performance', '/suppliers'];
const ASSET = /\/_next\/static\/[^"'\\\s)<>]+/g;

async function cacheWithAssets(cache, url, seen) {
  if (seen.has(url)) return;
  seen.add(url);
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) return;
  await cache.put(url, response.clone());
  // Pages list their scripts and styles; styles list their fonts. Follow both.
  const type = response.headers.get('content-type') || '';
  if (!type.includes('html') && !type.includes('css')) return;
  const text = await response.text();
  await Promise.all([...new Set(text.match(ASSET) || [])].map((asset) => cacheWithAssets(cache, asset, seen).catch(() => {})));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      const seen = new Set();
      await Promise.all(ROUTES.map((route) => cacheWithAssets(cache, route, seen).catch(() => {})));
      await cacheWithAssets(cache, '/icon.svg', seen).catch(() => {});
      await self.skipWaiting();
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(request, fallbackToAnyQuery) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = (await cache.match(request)) || (fallbackToAnyQuery && (await cache.match(request, { ignoreSearch: true })));
    return cached || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Only this app's own pages and files. The API is another origin and is never cached here.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Everything is asked from the server first, scripts included: a saved copy is only for when the
  // server cannot be reached. Answering scripts from the saved copy first would keep an old version alive.
  event.respondWith(networkFirst(request, request.mode === 'navigate'));
});
