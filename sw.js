// Offline support: keeps the app and the text reader on the phone after the first visit.
const CACHE = 'bookscan-v1';
const SHELL = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/tesseract.min.js', 'vendor/worker.min.js', 'vendor/pdf-lib.min.js', 'vendor/lang/eng.traineddata.gz'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const own = u.origin === location.origin, lang = u.hostname === 'cdn.jsdelivr.net' && u.pathname.includes('@tesseract.js-data');
  if (!own && !lang) return;
  const code = /\.(html|js|webmanifest)$/.test(u.pathname) || u.pathname.endsWith('/');
  if (own && code && !u.pathname.includes('/vendor/')) {
    // app code: network first so updates arrive, cache when offline
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  } else {
    // engine files and language data: cache first (large, never change)
    e.respondWith(caches.match(e.request).then(m => m || fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })));
  }
});
