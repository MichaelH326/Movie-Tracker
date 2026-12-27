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
const { saveEntry, updateDevice, today } = await import('../web/js/store.js');
const { forPhone } = await import('../web/js/phone.js');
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

test('the phone learns the library, and only planned films with a day to come get a reminder', () => {
  const later = `${Number(today().slice(0, 4)) + 1}-05-04`;
  const film = (id, title, more) => ({ id: `movie:${id}`, type: 'movie', title, ...more });
  saveEntry(film('Q1', 'Out already', { year: 1999 }), { status: 'planning' });
  saveEntry(film('Q2', 'Still to come', { year: Number(later.slice(0, 4)), date: later }), { status: 'planning' });
  saveEntry(film('Q3', 'Some day', { year: Number(later.slice(0, 4)), date: later.slice(0, 7) }), { status: 'planning' });
  saveEntry(film('Q4', 'Not for me', { date: later }), { status: 'dropped' });
  assert.deepEqual(forPhone().coming, []); // until they ask for it
  updateDevice({ reminders: true });
  const { films, coming } = forPhone();
  assert.deepEqual(coming, [{ id: 'movie:Q2', title: 'Still to come', date: later }]);
  assert.equal(films.length, 4);
  assert.deepEqual(films.find((f) => f.id === 'movie:Q1'), { id: 'movie:Q1', title: 'Out already', about: '1999 · Plan to watch' });
});

test('the app and the pages agree on names', () => {
  const swift = (f) => readFileSync(new URL(`../ios/Kinora/${f}.swift`, import.meta.url), 'utf8');
  assert.ok(swift('Site').includes(`host = "${new URL(SITE).host}"`));
  assert.ok(readFileSync(new URL('../web/js/store.js', import.meta.url), 'utf8').includes("const KEY = 'kinora:v1'") && swift('KeptCopy').includes("getItem('kinora:v1')"));
});
