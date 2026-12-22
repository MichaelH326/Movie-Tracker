// Offline shell: app files and the bundled catalog are cached (stale-while-revalidate), and poster and
// photo images are cached the first time they're shown, so an installed Kinora keeps working offline.
const CACHE = 'kinora-v2';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/main.js', 'js/store.js', 'js/api.js', 'js/match.js', 'js/seed.js', 'js/ui.js', 'js/covers.js', 'js/backup.js',
  'js/sync.js', 'js/merge.js', 'js/qr.js', 'js/importer.js', 'js/views/genres.js', 'js/views/sync.js',
  'js/views/home.js', 'js/views/browse.js', 'js/views/search.js', 'js/views/detail.js', 'js/views/library.js',
  'js/views/stats.js', 'js/views/settings.js', 'js/views/top.js', 'js/views/people.js', 'js/views/person.js',
  'data/snapshot.json',
];
const IMAGE_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org', 'static.tvmaze.com', 'image.tmdb.org'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== CACHE + '-img').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) {
    if (url.pathname.includes('/api/')) return; // a catalog server, if there is one, is always asked live
    // Stale-while-revalidate for app files.
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then((res) => { if (res.ok) c.put(e.request, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    }));
  } else if (IMAGE_HOSTS.includes(url.hostname)) {
    // Posters and photos rarely change: cache-first.
    e.respondWith(caches.open(CACHE + '-img').then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }));
  }
});
