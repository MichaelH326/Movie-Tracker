// The pages inside the iPhone app (web/js/native.js), with a stand-in for the app's side of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mem = new Map(), calls = [];
let answer = async () => true;
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { addEventListener() {}, isSecureContext: true };
globalThis.location = { protocol: 'kinora:', origin: 'kinora://app', href: 'kinora://app/#/', pathname: '/', hash: '#/' };
globalThis.webkit = { messageHandlers: { kinora: { postMessage: (m) => { calls.push(m); return answer(m); } } } };

const { shareFile, publicOrigin, SITE } = await import('../web/js/native.js');
const { serverBase } = await import('../web/js/api.js');
const { joinLink } = await import('../web/js/sync.js');
const { accountsHere, googleHere } = await import('../web/js/account.js');
const { googleAppClient, accountsOpen } = await import('../web/js/firebase-config.js');

test('links lead to the site, and requests go through the app', () => {
  assert.equal(publicOrigin(), SITE);
  assert.equal(joinLink('ABC'), `${SITE}/?sync=ABC`);
  assert.equal(serverBase(), '');
});

test('accounts work in the app, and Google only once it has a client of its own', () => {
  assert.equal(accountsHere(), accountsOpen);
  assert.equal(googleHere, Boolean(googleAppClient));
  if (googleAppClient) assert.match(googleAppClient, /^[\w-]+\.apps\.googleusercontent\.com$/);
});

test('a file reaches the app whole, and its answer comes back', async () => {
  answer = async () => false; // closed without saving
  assert.equal(await shareFile(new Blob(['Amélie ✓']), 'kinora.json'), false);
  const { what, name, data } = calls.at(-1);
  assert.deepEqual([what, name, Buffer.from(data, 'base64').toString()], ['file', 'kinora.json', 'Amélie ✓']);
});

test('the app and the pages agree on names', () => {
  const swift = (f) => readFileSync(new URL(`../ios/Kinora/${f}.swift`, import.meta.url), 'utf8');
  assert.ok(swift('Site').includes(`host = "${new URL(SITE).host}"`));
  assert.ok(readFileSync(new URL('../web/js/store.js', import.meta.url), 'utf8').includes("const KEY = 'kinora:v1'") && swift('KeptCopy').includes("getItem('kinora:v1')"));
});
