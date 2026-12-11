/**
 * ============================================================================
 *  sw.js — Service Worker SIP-BUMIL (PWA BNBA Ibu Hamil)
 *  UPT Puskesmas Pabuaran
 * ============================================================================
 *  Strategi:
 *   - Halaman (navigasi)       : Network-first → fallback cache index.html
 *   - Aset lokal (css/js/icon) : Stale-while-revalidate
 *   - CDN (Bootstrap & ikon)   : Cache-first
 *   - API Google Apps Script   : TIDAK di-cache (offline ditangani app.js
 *                                lewat antrean IndexedDB + sync batch)
 *
 *  ⚠️ Setiap kali file index.html / style.css / app.js diubah,
 *     NAIKKAN CACHE_VERSION agar pengguna menerima versi terbaru.
 * ============================================================================
 */

const CACHE_VERSION = 'v1.0.0';
const STATIC_CACHE  = `sip-bumil-static-${CACHE_VERSION}`;
const CDN_CACHE     = `sip-bumil-cdn-${CACHE_VERSION}`;

// Aset lokal (path relatif → aman untuk GitHub Pages /nama-repo/)
const LOCAL_ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

// Aset CDN (harus sama persis dengan URL di index.html)
const CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js',
  'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/fonts/bootstrap-icons.woff2?dd67030699838ea613ee6dbda90effa6',
  'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/fonts/bootstrap-icons.woff?dd67030699838ea613ee6dbda90effa6'
];

const CDN_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const API_HOSTS = ['script.google.com', 'script.googleusercontent.com'];

// ----------------------------------------------------------------------------
//  INSTALL — precache (per file, agar 1 file gagal tidak menggagalkan semua)
// ----------------------------------------------------------------------------
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const staticCache = await caches.open(STATIC_CACHE);
    const cdnCache = await caches.open(CDN_CACHE);

    const results = await Promise.allSettled([
      ...LOCAL_ASSETS.map((url) => cacheOne(staticCache, url, { cache: 'reload' })),
      ...CDN_ASSETS.map((url) => cacheOne(cdnCache, url, { mode: 'cors', credentials: 'omit' }))
    ]);

    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length) {
      console.warn('[SW] Sebagian aset gagal di-cache:', failed.map((f) => f.reason && f.reason.message));
    }
    // Tidak langsung skipWaiting: app menampilkan banner "Versi baru tersedia"
    // lalu mengirim pesan SKIP_WAITING saat pengguna menekan "Perbarui".
  })());
});

async function cacheOne(cache, url, init) {
  const res = await fetch(new Request(url, init));
  if (!res.ok && res.type !== 'opaque') throw new Error(`${url} → HTTP ${res.status}`);
  await cache.put(url, res);
}

// ----------------------------------------------------------------------------
//  ACTIVATE — hapus cache versi lama
// ----------------------------------------------------------------------------
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('sip-bumil-') && k !== STATIC_CACHE && k !== CDN_CACHE)
        .map((k) => caches.delete(k))
    );
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); } catch (e) { /* abaikan */ }
    }
    await self.clients.claim();
  })());
});

// ----------------------------------------------------------------------------
//  MESSAGE — kontrol dari halaman
// ----------------------------------------------------------------------------
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'GET_VERSION') {
    event.source && event.source.postMessage({ type: 'VERSION', version: CACHE_VERSION });
  } else if (data.type === 'CLEAR_CACHE') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('sip-bumil-')).map((k) => caches.delete(k))))
    );
  }
});

// ----------------------------------------------------------------------------
//  FETCH
// ----------------------------------------------------------------------------
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;                 // POST API → langsung ke jaringan

  const url = new URL(req.url);
  if (!url.protocol.startsWith('http')) return;     // chrome-extension:// dll
  if (API_HOSTS.includes(url.hostname)) return;     // API GAS → tidak di-cache

  // 1) Navigasi halaman
  if (req.mode === 'navigate') {
    event.respondWith(handleNavigation(event));
    return;
  }

  // 2) CDN
  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(req, CDN_CACHE));
    return;
  }

  // 3) Aset lokal (same-origin)
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(req, STATIC_CACHE));
  }
});

async function handleNavigation(event) {
  try {
    const preload = await event.preloadResponse;
    if (preload) return preload;
    const res = await fetch(event.request);
    if (res && res.ok) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put('./index.html', res.clone());
    }
    return res;
  } catch (err) {
    const cache = await caches.open(STATIC_CACHE);
    return (await cache.match('./index.html')) ||
      (await cache.match('./')) ||
      offlineFallback();
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req, { ignoreVary: true });
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
    return res;
  } catch (err) {
    // Font ikon sering diminta dengan query berbeda → coba cocokkan tanpa query
    const loose = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
    return loose || new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req, { ignoreSearch: true });
  const network = fetch(req)
    .then((res) => {
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => null);
  return cached || (await network) || new Response('', { status: 504, statusText: 'Offline' });
}

function offlineFallback() {
  const html = `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SIP-BUMIL — Offline</title>
<style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#fff5f8;color:#333;margin:0;text-align:center;padding:24px}
h1{color:#c2185b;font-size:1.4rem}button{background:#c2185b;color:#fff;border:0;border-radius:12px;padding:14px 24px;font-size:1rem}</style></head>
<body><div><h1>SIP-BUMIL sedang offline</h1>
<p>Aplikasi belum sempat tersimpan di perangkat ini.<br>Buka sekali saat ada internet, setelah itu bisa dipakai offline.</p>
<button onclick="location.reload()">Coba Lagi</button></div></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
