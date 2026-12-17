// AgriPOS Unified — Store-Grade Offline App-Shell Service Worker
// Strategy:
//  - Never cache Supabase API / Auth / Realtime traffic (handled by FIFO Offline Queue)
//  - Network-First with fast cache fallback for HTML navigations (instant offline boot & fresh deploys)
//  - Cache-First for immutable hashed Next.js static assets & PWA icons

const CACHE_NAME = 'agripos-shell-v1';
const APP_SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isBypassRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith('/api/')) return true;
  if (url.pathname === '/sw.js') return true;
  return false;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (isBypassRequest(request, url)) return;

  // 1. Navigation requests: Network-first (4s timeout for Zombie Wi-Fi) -> Cache fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 4000);
          const networkRes = await fetch(request, { signal: controller.signal });
          clearTimeout(timer);
          if (networkRes && networkRes.ok) {
            cache.put('/', networkRes.clone()).catch(() => undefined);
          }
          return networkRes;
        } catch {
          const cached = (await cache.match(request)) || (await cache.match('/'));
          if (cached) return cached;
          return new Response(
            '<!doctype html><html><body style="font-family:sans-serif;padding:2rem;text-align:center"><h2>AgriPOS is Offline</h2><p>Please reconnect briefly once so your device can cache the POS counter.</p></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        }
      })()
    );
    return;
  }

  // 2. Next.js immutable static chunks & PWA assets: Cache-first + background cache fill
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname === '/icon.svg' ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const networkRes = await fetch(request);
          if (networkRes && networkRes.ok) {
            cache.put(request, networkRes.clone()).catch(() => undefined);
          }
          return networkRes;
        } catch {
          return new Response('', { status: 504 });
        }
      })()
    );
  }
});
