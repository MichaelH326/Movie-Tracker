// Runs before anything else, while the stylesheet and the app are still on their way. `npm run build:site` places it
// inside index.html, so it costs no request there. Plain script, no imports.
(() => {
  const root = document.documentElement;
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

  // The chosen theme from the first frame, instead of a dark flash before a light page.
  const saved = read('kinora:theme');
  const theme = saved === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : saved;
  if (theme) root.dataset.theme = theme;

  // First visit: ask for what Home needs now, instead of after the app has arrived. api.js picks these up by address.
  // On later visits the answers are already on the device.
  // A page with its content already in it (api/open.php) also brings the answer the app will ask for.
  const page = document.querySelector('meta[name="kinora-page"]');
  const brought = page && document.getElementById('kinora-data');
  window.kinoraEarly = {};
  if (brought) window.kinoraEarly[brought.dataset.url] = Promise.resolve(new Response(brought.textContent, { headers: { 'content-type': 'application/json' } }));

  const hosted = /^(http|kinora:)/.test(location.protocol) && !document.querySelector('meta[name="kinora-static"]');
  if (hosted && !read('kinora:catalog-meta')) {
    const urls = ['/api/meta'];
    if (!page && /^#?\/?$/.test(location.hash)) urls.push('/api/section/movie/recent?page=1', '/api/section/movie/upcoming?page=1', '/api/section/movie/acclaimed?page=1', '/api/top/movie?by=rated&page=1');
    for (const url of urls) {
      // Read to the end right away: the time limit also ends an answer that nobody has read yet, and a new visitor may
      // spend longer than that on the sign-in page.
      const answer = fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout?.(10000) })
        .then(async (res) => new Response(await res.arrayBuffer(), res));
      answer.catch(() => { delete window.kinoraEarly[url]; }); // api.js then asks for itself
      window.kinoraEarly[url] = answer;
    }
  }

  // The host has sent empty files with a normal "OK", which left a blank page. If the app or its styles didn't arrive,
  // fetch them again under an address no cache has seen, and if that fails too, say so.
  const styled = () => getComputedStyle(root).getPropertyValue('--bg').trim();
  const started = () => document.documentElement.dataset.app === 'on';
  const again = (url, n) => `${url.split('?')[0]}?retry=${n}-${Date.now()}`;
  function check(n) {
    if (styled() && started()) return;
    if (n > 3) {
      if (started() || page) return; // without styles or the app, but readable
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Try again', onclick: () => location.reload() });
      const text = Object.assign(document.createElement('p'), { textContent: 'Kinora didn’t finish loading. Your library is safe.' });
      Object.assign(document.body.style, { font: '17px/1.5 system-ui', padding: '40px 24px' });
      document.getElementById('app').append(text, button);
      return;
    }
    const link = document.querySelector('link[rel="stylesheet"]'); // none on the built site, where the styles are in the page
    if (link && !styled()) {
      const fresh = link.cloneNode();
      fresh.href = again(link.href, n);
      link.replaceWith(fresh);
    }
    if (!started()) {
      const app = document.querySelector('script[type="module"]');
      const fresh = document.createElement('script');
      fresh.type = 'module';
      fresh.src = again(app.src, n);
      app.replaceWith(fresh);
    }
    setTimeout(check, 2500 * n, n + 1);
  }
  addEventListener('load', () => setTimeout(check, 50, 1));
})();
