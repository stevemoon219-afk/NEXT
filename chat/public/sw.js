/**
 * NEXT Chat — Service Worker
 *
 * Strategy:
 *  • API calls (/chat, /stt, /upload, etc.) → network only, never cached
 *  • index.html → network-first (always fresh so new asset hashes load)
 *  • /assets/* → cache-first (content-addressed — hash changes each build)
 *  • Everything else → network-first with cache fallback
 *
 * Bump CACHE_VERSION after any deploy to evict stale assets on all clients.
 */

const CACHE_VERSION = 'next-chat-v4';

const API_PREFIXES = [
  '/chat', '/stt', '/upload', '/memory',
  '/schedule', '/news', '/research', '/screenshot', '/shutdown', '/ws',
  '/health', '/api',
];

function isApiCall(url) {
  const path = new URL(url).pathname;
  return API_PREFIXES.some(p => path.startsWith(p));
}

// ── Install ───────────────────────────────────────────────────────────────────
self.addEventListener('install', () => self.skipWaiting());

// ── Activate — delete all old caches ─────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// ── Fetch ─────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;

  // Never intercept non-GET or API calls
  if (request.method !== 'GET' || isApiCall(request.url)) return;

  const url = new URL(request.url);

  // index.html — always network-first so new deploys load immediately
  if (request.mode === 'navigate' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(request)
        .then(res => {
          const clone = res.clone();
          caches.open(CACHE_VERSION).then(c => c.put(request, clone));
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Hashed assets (/assets/index-XXXX.js etc.) — cache-first, safe forever
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(res => {
          if (res.ok) caches.open(CACHE_VERSION).then(c => c.put(request, res.clone()));
          return res;
        });
      })
    );
    return;
  }

  // Everything else (manifest, icons, sw.js) — network-first
  event.respondWith(
    fetch(request)
      .then(res => {
        if (res.ok) caches.open(CACHE_VERSION).then(c => c.put(request, res.clone()));
        return res;
      })
      .catch(() => caches.match(request))
  );
});
