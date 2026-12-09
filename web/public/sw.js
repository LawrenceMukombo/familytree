const CACHE_NAME = 'kinweave-shell-v3';
const MEDIA_CACHE = 'kinweave-media-v1';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/assets/app.js',
  '/assets/app.css',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== MEDIA_CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never cache mutating requests; IndexedDB sync queue handles offline edits
  if (request.method !== 'GET') return;

  // API requests: network-first, serve cached offline media blobs when disconnected
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname.startsWith('/api/auth/')) return;
    if (url.pathname.includes('/media/') && url.pathname.endsWith('/content')) {
      event.respondWith(
        fetch(request)
          .then((resp) => {
            if (resp.ok) {
              const copy = resp.clone();
              caches.open(MEDIA_CACHE).then((c) => c.put(request, copy));
            }
            return resp;
          })
          .catch(() => caches.match(request))
      );
      return;
    }
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            JSON.stringify({
              success: false,
              message: 'You are currently offline. Showing locally saved family data.',
              code: 'OFFLINE',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          )
      )
    );
    return;
  }

  // App shell & static assets: network-first so updates appear immediately when online,
  // with full offline cache fallback when disconnected
  event.respondWith(
    fetch(request)
      .then((resp) => {
        if (resp.ok && url.origin === self.location.origin) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, copy));
        }
        return resp;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('/index.html')))
  );
});
