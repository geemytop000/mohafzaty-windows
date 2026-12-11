/* محفظتي برو — تخزين مؤقت لفتح البرنامج بدون إنترنت */
const V = 'wl-v2.4.49-windows-recorded-notice';
const SHELL = ['./', 'index.html', 'windows-reception-notices.js?v=1', 'wallet-provider-brands.js?v=mobile-20261204', 'connect-ledger.js?v=receipt-balance-1', 'connect-bell-view.js?v=chrome2', 'connect-qrcode.js', 'wallet-reconcile.js?v=official-155', 'wallet-shell.css?v=icons1', 'wallet-accent.js?v=2', 'wallet-update-notice.js?v=1', 'wallet-update-notice.css?v=1', 'wallet-accent.css?v=2', 'wallet-chrome.css?v=3', 'wallet-parity.css?v=1', '../assets/fonts/plex/font.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'favicon.svg', '../favicon.ico'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(V).then(function (c) { return Promise.all(SHELL.map(function (u) { return c.add(u.startsWith('wallet-update-notice.js') ? new Request(u, {cache: 'reload'}) : u).catch(function () {}); })); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const sameOrigin = u.origin === self.location.origin;
  // A release decision must use a fresh manifest rather than an offline cached response.
  if (sameOrigin && u.pathname === new URL('latest.json', self.registration.scope).pathname) return;
  const staticCdn = /(^|\.)gstatic\.com$|(^|\.)cdnjs\.cloudflare\.com$|(^|\.)fonts\.googleapis\.com$/.test(u.hostname);
  if (sameOrigin) {
    /* الشبكة أولًا (عشان التحديثات توصل)، والنسخة المحفوظة لو مفيش إنترنت */
    const updater = u.pathname === new URL('wallet-update-notice.js', self.registration.scope).pathname;
    e.respondWith(fetch(r, updater ? {cache: 'no-cache'} : undefined).then(function (res) { const cp = res.clone(); if (res.ok) caches.open(V).then(function (c) { c.put(r, cp); }); return res; }).catch(function () { return caches.match(r).then(function (m) { return m || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()); }); }));
  } else if (staticCdn) {
    e.respondWith(caches.match(r).then(function (m) { const net = fetch(r).then(function (res) { const cp = res.clone(); caches.open(V).then(function (c) { c.put(r, cp); }); return res; }).catch(function () { return m; }); return m || net; }));
  }
  /* باقي الطلبات (Firebase Auth / Firestore) بتعدي مباشرة من غير تدخل */
});

