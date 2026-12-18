const CACHE_NAME = 'voney-static-v2';
const STATIC_ASSETS = [
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/favicon.ico',
];

function isStaticAssetRequest(request, url) {
  if (url.origin !== self.location.origin) return false;
  if (request.mode === 'navigate') return false;
  if (request.headers.get('RSC') || url.searchParams.has('_rsc')) return false;
  if ((request.headers.get('Accept') || '').includes('text/html')) return false;

  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/favicon.ico' ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.ico') ||
    url.pathname.endsWith('.webp') ||
    url.pathname.endsWith('.woff2')
  );
}

// Install: Cache strictly static non-authenticated assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

// Activate: Clean up old cache versions (including legacy voney-pwa-v1 HTML caches)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return Promise.resolve(false);
        })
      )
    )
  );
  self.clients.claim();
});

// Purge caches when user signs out
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_USER_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
    );
  }
});

// Fetch: Cache-first ONLY for same-origin static assets; never cache SSR HTML, RSC, or API payloads
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET' || !url.protocol.startsWith('http')) {
    return;
  }

  if (!isStaticAssetRequest(request, url)) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        const contentType = response?.headers?.get('Content-Type') || '';
        if (response && response.status === 200 && !contentType.includes('text/html')) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    })
  );
});
