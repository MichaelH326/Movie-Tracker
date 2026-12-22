// Offline shell: the app's files are cached (stale-while-revalidate), and poster and photo images are cached the first
// time they're shown, so an installed Kinora keeps working offline. Catalog pages you've seen are kept by the app itself
// (js/saved.js), and the 6 MB bundled catalog is cached only if it's ever used, so installing stays small on a phone.
const CACHE = 'kinora-v3';
// The build (scripts/build-site.mjs) points this at the bundled script, and fails if a module is missing from the list.
const SHELL = [
  './', 'css/app.css', 'manifest.webmanifest', 'fonts/archivo-latin.woff2', 'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'js/boot.js', 'js/main.js', 'js/store.js', 'js/api.js', 'js/saved.js', 'js/match.js', 'js/seed.js', 'js/ui.js', 'js/covers.js', 'js/backup.js', 'js/importer.js',
  'js/sync.js', 'js/merge.js', 'js/move.js', 'js/qr.js', 'js/views/sync.js',
  'js/views/home.js', 'js/views/browse.js', 'js/views/genres.js', 'js/views/search.js', 'js/views/detail.js', 'js/views/library.js',
  'js/views/stats.js', 'js/views/settings.js', 'js/views/top.js', 'js/views/people.js', 'js/views/person.js',
];
const MAX_IMAGES = 400;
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
      if (res.ok || res.type === 'opaque') {
        c.put(e.request, res.clone())
          .then(() => c.keys())
          .then((keys) => Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_IMAGES)).map((k) => c.delete(k)))) // oldest first
          .catch(() => {});
      }
      return res;
    }));
  }
});
