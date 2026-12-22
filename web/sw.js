// Offline shell: app files and the bundled catalog are cached (stale-while-revalidate), and poster and
// photo images are cached the first time they're shown, so an installed Kinora keeps working offline.
const CACHE = 'kinora-v2';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/main.js', 'js/store.js', 'js/api.js', 'js/match.js', 'js/seed.js', 'js/ui.js', 'js/covers.js', 'js/backup.js',
  'js/views/home.js', 'js/views/browse.js', 'js/views/search.js', 'js/views/detail.js', 'js/views/library.js',
  'js/views/stats.js', 'js/views/settings.js', 'js/views/top.js', 'js/views/people.js', 'js/views/person.js',
  'js/views/genres.js', 'js/importer.js',
  'data/snapshot.json',
];
const IMAGE_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org', 'static.tvmaze.com', 'image.tmdb.org'];

// The host (InfinityFree) answers any request without its cookie, which lasts six hours, with a small "checking your
// browser" page: status 200, whatever file was asked for. Saved in place of the app's files, that page leaves
// returning visitors with a blank screen or an endless reload, so it must never be cached.
async function isHostCheck(res) {
  if (!(res.headers.get('content-type') || '').includes('text/html')) return false;
  return (await res.clone().text()).includes('slowAES');
}
async function save(cache, request, res) {
  if (res.ok && !(await isHostCheck(res.clone()))) await cache.put(request, res);
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const files = await Promise.all(SHELL.map(async (path) => {
      const res = await fetch(path);
      if (!res.ok || await isHostCheck(res)) throw new Error(`Can't save ${path} for offline use yet`);
      return [path, res];
    }));
    const c = await caches.open(CACHE);
    await Promise.all(files.map(([path, res]) => c.put(path, res)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== CACHE + '-img').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) {
    if (url.pathname.includes('/api/')) return; // a catalog server, if there is one, is always asked live
    if (e.request.mode === 'navigate') { e.respondWith(openPage(e)); return; }
    // Stale-while-revalidate for app files.
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then((res) => { e.waitUntil(save(c, e.request, res.clone())); return res; });
      if (!hit) return net;
      e.waitUntil(net.catch(() => {}));
      return hit;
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

/**
 * Opening the site asks the network first, so the host's check page can run and renew its cookie. Offline, or when the
 * host takes too long, the saved page opens instead.
 */
async function openPage(e) {
  const c = await caches.open(CACHE);
  const net = fetch(e.request).then((res) => { e.waitUntil(save(c, e.request, res.clone())); return res; });
  e.waitUntil(net.catch(() => {}));
  const saved = () => c.match(e.request, { ignoreSearch: true });
  const slow = new Promise((resolve) => { setTimeout(resolve, 4000); }).then(saved);
  try {
    const res = await Promise.race([net, slow.then((hit) => hit || net)]);
    return res.status >= 500 ? (await saved()) || res : res;
  } catch (err) {
    const hit = await saved();
    if (hit) return hit;
    throw err;
  }
}
