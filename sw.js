// Service worker : l'app s'ouvre même hors connexion, et les affiches déjà vues restent en cache.
const V = 'generique-v5';
const SHELL = ['./', './index.html', './styles.css', './app.js', './lib.js', './config.js', './manifest.webmanifest', './icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== 'generique-img').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname === 'image.tmdb.org') { // affiches : cache d'abord
    e.respondWith(caches.open('generique-img').then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok || r.type === 'opaque') c.put(e.request, r.clone());
      return r;
    }));
    return;
  }
  if (u.origin === location.origin) { // fichiers de l'app : réseau d'abord, cache si hors ligne
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok) { const cl = r.clone(); caches.open(V).then(c => c.put(e.request, cl)); }
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
  }
});

// Notifications « nouvel épisode »
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Générique', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Générique', { body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag, data: { url: d.url || './#a-voir' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#a-voir', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) if (c.url.startsWith(self.registration.scope)) { c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
