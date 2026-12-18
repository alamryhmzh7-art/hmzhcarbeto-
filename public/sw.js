/**
 * Hamza Crypto Pro - Service Worker
 * Specialized for always-fresh platform shell updates & API bypass.
 */

const CACHE_NAME = 'hamza-crypto-v4';
const ASSETS_TO_CACHE = [
  '/manifest.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never cache API endpoints — always fetch live server/exchange state
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Network-first for HTML navigation so PWAs always run the latest platform UI
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((resp) => {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => {});
          return resp;
        })
        .catch(() => caches.match('/index.html'))
    );
  }
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CHECK_STATUS' && event.ports?.[0]) {
    event.ports[0].postMessage({ status: 'active', version: CACHE_NAME, timestamp: Date.now() });
  }
});
