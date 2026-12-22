// How the app copes with slow, failed and missing connections: node --test tests/
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { addEventListener() {} };
globalThis.location = { protocol: 'http:' };
let online = true;
Object.defineProperty(globalThis, 'navigator', { value: { get onLine() { return online; } }, configurable: true });

const META = { builtAt: '2026-01-01', counts: { movie: 1 }, people: true };
const BUNDLED = { builtAt: 'x', licenses: {}, titles: [{ id: 'movie:Q1', type: 'movie', title: 'Bundled', genres: [], popularity: 1 }] };
let server, asked;
const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
globalThis.fetch = async (url) => { asked.push(String(url)); return server(String(url)); };

const api = await import('../web/js/api.js');
beforeEach(() => { asked = []; online = true; server = () => reply(META); });

test('an empty answer from the host is asked for again', async () => {
  await api.init();
  assert.equal(api.provider(), 'kinora');
  asked = [];
  let n = 0;
  server = () => (n++ ? reply({ items: [{ id: 'movie:Q2' }], totalPages: 1 }) : reply(''));
  const res = await api.section('movie', 'popular');
  assert.equal(res.items[0].id, 'movie:Q2');
  assert.equal(asked.length, 2);
});

test('a return visit starts without waiting for the server', async () => {
  server = () => new Promise(() => {});
  assert.equal(await api.init(), 'kinora');
});

test('“not found” is final: no second request, and a clear message', async () => {
  server = () => reply({ error: 'Not found' }, 404);
  await assert.rejects(api.details('movie:Q404'), /isn’t in the catalog/);
  assert.equal(asked.length, 1);
});

test('offline fails at once and says so', async () => {
  online = false;
  server = () => { throw new TypeError('Load failed'); };
  await assert.rejects(api.section('movie', 'classics'), /offline/);
  assert.equal(asked.length, 1);
});

test('with the server down, the bundled catalog answers', async () => {
  server = (url) => { if (url.includes('snapshot.json')) return reply(BUNDLED); throw new TypeError('Load failed'); };
  const res = await api.discover('movie', { sort: 'popularity' });
  assert.equal(res.items[0].title, 'Bundled');
});

test('the offline cache lists every module', () => {
  const root = new URL('../web/', import.meta.url);
  const sw = readFileSync(new URL('sw.js', root), 'utf8');
  for (const f of readdirSync(new URL('js/', root), { recursive: true })) {
    if (f.endsWith('.js')) assert.ok(sw.includes(`'js/${f.replaceAll('\\', '/')}'`), `js/${f} is missing from SHELL in sw.js`);
  }
});
