// Offline shell: the app's files are cached, and poster and photo images are cached the first
// time they're shown, so an installed Kinora keeps working offline. Catalog pages you've seen are kept by the app itself
// (js/saved.js), and the 6 MB bundled catalog is cached only if it's ever used, so installing stays small on a phone.
const CACHE = 'kinora-v4';
// The build (scripts/build-site.mjs) points this at the bundled script, and fails if a module is missing from the list.
const SHELL = [
  './', 'css/app.css', 'manifest.webmanifest', 'fonts/archivo-latin.woff2', 'icons/icon.svg', 'icons/app-192.png', 'icons/apple-touch-icon.png',
  'js/boot.js', 'js/main.js', 'js/store.js', 'js/api.js', 'js/saved.js', 'js/host.js', 'js/native.js', 'js/phone.js', 'js/clip.js', 'js/views/clip.js', 'js/match.js', 'js/numbers.js', 'js/kinds.js', 'js/similar.js', 'js/seed.js', 'js/story.js', 'js/ui.js', 'js/covers.js', 'js/pull.js', 'js/motion.js', 'js/hold.js', 'js/install.js', 'js/backup.js', 'js/importer.js',
  'js/sync.js', 'js/account.js', 'js/drive.js', 'js/firebase-config.js', 'js/merge.js', 'js/move.js', 'js/qr.js', 'js/series.js', 'js/share.js', 'js/polls.js', 'js/views/sync.js', 'js/views/account.js', 'js/views/login.js',
  'js/views/home.js', 'js/views/browse.js', 'js/views/genres.js', 'js/views/search.js', 'js/views/detail.js', 'js/views/library.js',
  'js/views/stats.js', 'js/views/settings.js', 'js/views/top.js', 'js/views/people.js', 'js/views/person.js',
  'js/views/tonight.js', 'js/views/series.js', 'js/views/poll.js', 'js/views/year.js', 'js/views/shared.js',
  'js/views/start.js', 'js/views/checklists.js', 'js/views/puzzle.js', 'js/views/match.js', 'js/views/privacy.js', 'js/views/rate.js',
  'data/checklists.json', 'data/series.json',
];
const IMAGES = CACHE + '-pictures'; // '-img', the name before, can hold refusals (see picture)
const MAX_IMAGES = 400;
const IMAGE_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org', 'static.tvmaze.com', 'image.tmdb.org'];

/**
 * Only real files are kept. The host can answer "OK" with an empty file, or with the page of its browser check instead
 * of the file, and a cached copy of either would leave a blank page on every visit.
 */
async function isReal(res, page = false) {
  if (!res.ok) return false;
  const html = (res.headers.get('content-type') || '').includes('text/html');
  const text = await res.clone().text();
  return page ? text.includes('id="app"') : !html && text.length > 0;
}
const isPage = (path) => path === './';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map(async (path) => {
    // The visit that installs this has just downloaded most of these, so the browser's copy will do if it's a good one.
    // Each request saved counts: the free host allows a limited number a day.
    for (const cache of ['default', 'reload']) {
      const res = await fetch(path, { cache }).catch(() => null);
      if (res && await isReal(res, isPage(path))) return c.put(path, res);
    }
    // Kinora works without an icon, and the host has lost one before. Anything else is tried again on the next visit.
    if (!path.startsWith('icons/')) throw new Error(`${path} didn't arrive`);
  }))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== IMAGES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

/**
 * Opening Kinora asks the site first: that gives the newest version straight after an update, and passes the host's
 * browser check, without which the catalog doesn't answer. No connection, or a slow one: the cached page.
 */
async function openPage(e) {
  const c = await caches.open(CACHE);
  const net = fetch(e.request).then(async (res) => { if (await isReal(res, true)) await c.put('./', res.clone()); return res; });
  e.waitUntil(net.catch(() => {}));
  const cached = await c.match('./');
  if (!cached) return net;
  return Promise.race([net.catch(() => cached), new Promise((resolve) => setTimeout(resolve, 3000, cached))]);
}

/** Scripts and styles have their contents in their address, so the cached copy is right; other files are refreshed behind it. */
async function appFile(e, url) {
  const c = await caches.open(CACHE);
  const again = url.searchParams.has('retry'); // boot.js: the last copy was no good
  const hit = again ? null : await c.match(e.request, { ignoreSearch: true });
  if (hit && url.pathname.includes('/assets/')) return hit;
  const net = fetch(e.request).then(async (res) => { if (await isReal(res)) await c.put(url.origin + url.pathname, res.clone()); return res; });
  if (!hit) return net;
  e.waitUntil(net.catch(() => {}));
  return hit;
}

/**
 * Asked for so that the answer can be read. For an ordinary picture request it can't, and then a refusal (Wikimedia
 * sends one when there were many requests) looks like any other answer: it was kept as if it were the poster, and that
 * poster stayed missing on every visit. A host that doesn't allow reading is asked the ordinary way, and nothing is kept.
 */
const picture = (request) => fetch(request.url, { mode: 'cors', credentials: 'omit' }).catch(() => fetch(request));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) {
    if (url.pathname.includes('/api/')) return; // a catalog server, if there is one, is always asked live
    if (e.request.mode === 'navigate') {
      if (url.pathname === new URL('./', location.href).pathname) e.respondWith(openPage(e));
      return;
    }
    e.respondWith(appFile(e, url));
  } else if (IMAGE_HOSTS.includes(url.hostname)) {
    // Posters and photos rarely change: cache-first.
    e.respondWith(caches.open(IMAGES).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await picture(e.request);
      if (res.ok) {
        c.put(e.request, res.clone())
          .then(() => c.keys())
          .then((keys) => Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_IMAGES)).map((k) => c.delete(k)))) // oldest first
          .catch(() => {});
      }
      return res;
    }));
  }
});
