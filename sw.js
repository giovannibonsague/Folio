/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Keeps the app itself available without a connection. Your documents are handled by js/offline.js.
const CACHE = 'folio-v32';
const PAGES = ['welcome', 'index', 'files', 'history', 'account', 'ai', 'highlights', 'review', 'notes', 'documents', 'login', 'reset', 'pricing', 'privacy', 'terms'].map(p => p + '.html');
const LOCAL = ['./', ...PAGES, 'manifest.webmanifest', 'icons/icon-192.png', 'favicon.ico', 'icons/favicon.svg', 'icons/apple-touch-icon.png',
  ...['styles', 'site', 'ai', 'tools', 'viewer', 'app', 'documents', 'pricing', 'reset'].map(n => `css/${n}.css`),
  ...['shared', 'cloud', 'session', 'app', 'ai-config', 'files', 'extras', 'more', 'plan', 'picker', 'reader', 'tools', 'epub', 'offline', 'study', 'ai-text', 'ai', 'vui', 'mac', 'account', 'ui', 'dashboard', 'notes', 'documents', 'login', 'reset', 'pricing'].map(n => `js/${n}.js`)];
const REMOTE = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
];
const LIBRARIES = new Set(['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com']);

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE)
  .then(cache => Promise.allSettled([...LOCAL, ...REMOTE].map(url => cache.add(url))))
  .then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(names => Promise.all(names.filter(n => n.startsWith('folio-') && n !== CACHE).map(n => caches.delete(n))))
  .then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const request = e.request, url = new URL(request.url);
  if (request.method !== 'GET') return;
  const mine = url.origin === location.origin;
  if (mine && url.pathname.startsWith('/api/')) return; // account data is never cached here
  if (!mine && !LIBRARIES.has(url.hostname)) return;
  const save = response => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(c => c.put(request, copy)); }
    return response;
  };
  if (mine) {
    // Newest version first, so updates show up straight away.
    e.respondWith(fetch(request).then(save).catch(async () => (await caches.match(request, { ignoreSearch: true })) || Response.error()));
  } else {
    e.respondWith(caches.match(request).then(hit => {
      const fresh = fetch(request).then(save);
      if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
      return fresh;
    }));
  }
});
