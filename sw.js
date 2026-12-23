// Minimal offline shell: always try the newest app page first, fall back to the saved copy when offline.
// FPL data, news and AI calls go to the worker and are never touched here.
const PREFIX = 'fpl-intel-';
const ROOT = new URL(self.registration.scope).pathname;
const CACHE = PREFIX + 'v2';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./']))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || /^(fpl|gemini|news|share)\//.test(url.pathname.slice(ROOT.length))) return;
  const page = e.request.mode === 'navigate';
  // Pages skip the browser's 10-minute copy, so a new version shows the next time the app is opened.
  const req = page ? fetch(e.request.url, { cache: 'no-cache' }) : fetch(e.request);
  e.respondWith(req.then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(page ? './' : e.request, copy))); }
    return r;
  }).catch(async () => (await caches.match(page ? './' : e.request)) || Response.error()));
});
