// The pages search engines read (web/api/open.php) and the server's ready-made answers (web/api/cache.php). Needs the PHP
// API with a full catalog (README, "The full catalog on PHP + MySQL hosting"):
//   KINORA_PAGES_URL=http://127.0.0.1:8788 node --test tests/pages.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

const site = process.env.KINORA_PAGES_URL;
const skip = site ? false : 'KINORA_PAGES_URL is not set';
const get = async (path) => { const res = await fetch(site + path, { redirect: 'manual' }); return { res, text: await res.text() }; };

test('a film page carries its name, text and links before any script runs', { skip }, async () => {
  const { res, text } = await get('/film/Q44578');
  assert.equal(res.status, 200);
  assert.match(text, /<title>Titanic \(1997\)/);
  assert.match(text, /<h1 class="title">Titanic<\/h1>/);
  assert.match(text, /<link rel="canonical" href="https:\/\/[^"]+\/film\/Q44578">/);
  assert.match(text, /href="\/person\/kate-winslet"/);
  assert.doesNotMatch(text, /noindex|location\.replace/);
  assert.equal(text.match(/<title>/g).length, 1);
  // The data that comes along is what the API would have answered.
  const data = text.match(/id="kinora-data" data-url="([^"]+)">(.*?)<\/script>/s);
  assert.deepEqual(JSON.parse(data[2]), JSON.parse((await get(data[1])).text));
  // Everything is named from the top of the site, because this page is a level down.
  assert.doesNotMatch(text, /<(link|script)\b[^>]* (href|src)="(?!\/|https?:)/);
});

test('people and genres have pages too, and an unknown address is a 404', { skip }, async () => {
  for (const path of ['/person/tom-hanks', '/genre/romantic-comedy', '/films', '/puzzle']) assert.equal((await get(path)).res.status, 200, path);
  for (const path of ['/film/Q99999999999', '/person/nobody-at-all', '/genre/nonsense']) {
    const { res, text } = await get(path);
    assert.equal(res.status, 404, path);
    assert.match(text, /noindex/);
  }
});

test('links for one person stay out of search engines', { skip }, async () => {
  assert.match((await get('/list?n=Mine&f=44578')).text, /noindex/);
});

test('the sitemap lists pages that exist and want to be found', { skip }, async () => {
  const { res, text } = await get('/sitemap.xml');
  assert.match(res.headers.get('content-type'), /xml/);
  const paths = [...text.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  assert.ok(paths.length > 1000 && paths.length < 50000);
  assert.equal(new Set(paths).size, paths.length);
  for (const path of [...paths.filter((p) => p.startsWith('/genre/')).slice(0, 3), paths.find((p) => p.startsWith('/film/')), paths.at(-1)]) {
    const page = await get(path);
    assert.equal(page.res.status, 200, path);
    assert.doesNotMatch(page.text, /noindex/, path);
  }
});

test('a second request gets the same answer, and only the catalog is kept by browsers', { skip }, async () => {
  const [a, b] = [await get('/api/genres?type=movie'), await get('/api/genres?type=movie')];
  assert.equal(a.text, b.text);
  assert.match(b.res.headers.get('cache-control'), /max-age=3600/);
  assert.equal((await get('/api/meta')).res.headers.get('cache-control'), 'no-cache');
  assert.equal((await get('/api/title/movie:Q99999999999')).res.headers.get('cache-control'), 'no-cache');
});
