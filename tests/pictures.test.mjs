import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const code = await readFile(new URL('../web/sw.js', import.meta.url), 'utf8');

/** The service worker with a picture host that gives these answers, in turn. */
function worker(...answers) {
  const on = {}, kept = new Map();
  const cache = { match: async (r) => kept.get(r.url), put: async (r, res) => { kept.set(r.url, res); }, keys: async () => [], delete: async () => true };
  const fetch = async (what, options) => answers.shift()(options);
  vm.runInNewContext(code, { self: { addEventListener: (type, fn) => { on[type] = fn; } }, caches: { open: async () => cache }, fetch, URL, location: new URL('https://kinora.test/sw.js'), setTimeout });
  const ask = () => new Promise((resolve, reject) => { on.fetch({ request: { url: 'https://upload.wikimedia.org/a.jpg', method: 'GET' }, respondWith: (p) => p.then(resolve, reject) }); });
  return { ask, kept };
}

test('a refused poster is asked for again, and a good one is kept', async () => {
  const refused = (o) => (o?.mode === 'cors' ? new Response('Too many requests', { status: 429 }) : { ok: false, type: 'opaque', clone() { return this; } });
  const { ask, kept } = worker(refused, () => new Response('picture'));
  assert.equal((await ask()).status, 429);
  assert.equal(kept.size, 0);
  assert.equal((await ask()).status, 200);
  assert.equal(kept.size, 1);
  assert.equal((await ask()).status, 200, 'without the host');
});

test('a picture host that can’t be read still shows its pictures', async () => {
  const opaque = { ok: false, type: 'opaque' };
  const { ask, kept } = worker(() => { throw new TypeError('no CORS'); }, () => opaque);
  assert.equal(await ask(), opaque);
  assert.equal(kept.size, 0);
});
