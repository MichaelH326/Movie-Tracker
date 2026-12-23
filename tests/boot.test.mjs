// The requests boot.js makes ahead of the app (api.js picks them up by address).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const code = await readFile(new URL('../web/js/boot.js', import.meta.url), 'utf8');

function boot(fetch, limit) {
  const window = {};
  vm.runInNewContext(code, {
    window, fetch, Response, addEventListener() {},
    AbortSignal: { timeout: () => AbortSignal.timeout(limit) },
    localStorage: { getItem: () => null },
    location: { protocol: 'https:', hash: '' },
    document: { documentElement: { dataset: {} }, querySelector: () => null },
  });
  return window.kinoraEarly;
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

test('an early answer can still be read after its time limit', async () => {
  // As in browsers: the limit also cuts off a body that hasn't been read.
  const fetch = async (url, { signal }) => new Response(new ReadableStream({
    pull(c) {
      if (signal.aborted) c.error(signal.reason);
      else { c.enqueue(new TextEncoder().encode(JSON.stringify({ url }))); c.close(); }
    },
  }, { highWaterMark: 0 }), { headers: { 'content-type': 'application/json' } });
  const early = boot(fetch, 20);
  await wait(60);
  const res = await early['/api/meta'];
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.deepEqual(await res.json(), { url: '/api/meta' });
});

test('an early request that failed is forgotten, so the app asks again', async () => {
  const early = boot(async () => { throw new TypeError('Failed to fetch'); }, 1000);
  await wait(10);
  assert.deepEqual(Object.keys(early), []);
});
