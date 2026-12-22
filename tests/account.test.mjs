// Accounts, without Firebase: what's shipped in the config, and that signing out or clearing leaves the right things.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { addEventListener() {}, isSecureContext: true };
globalThis.location = { protocol: 'https:' };

const store = await import('../web/js/store.js');
const { accountsHere } = await import('../web/js/account.js');
const { firebaseConfig, accountsOpen, emulators } = await import('../web/js/firebase-config.js');

test('the shipped config is the public web config and points at no emulator', () => {
  assert.equal(emulators, null);
  assert.deepEqual(Object.keys(firebaseConfig).sort(), ['apiKey', 'appId', 'authDomain', 'messagingSenderId', 'projectId', 'storageBucket']);
  assert.doesNotMatch(readFileSync(new URL('../web/js/firebase-config.js', import.meta.url), 'utf8'), /private_key|client_email/);
});

test('until accounts are open, only browsers that asked to try them see them, and never over http', () => {
  assert.equal(accountsHere(), accountsOpen);
  store.updateDevice({ tryAccounts: true });
  assert.equal(accountsHere(), true);
  window.isSecureContext = false;
  assert.equal(accountsHere(), false);
  window.isSecureContext = true;
});

test('a device remembers whose library it holds until it is cleared', () => {
  store.setSync({ account: 'ann', email: 'ann@example.com', rev: '', base: null });
  store.setSync(null);
  assert.equal(store.getDevice().lastAccount, 'ann');
  store.clearAll();
  assert.equal(store.getDevice().lastAccount, '');
});

test('the theme and list view follow an account, but not a sync code, and the TMDB key follows neither', () => {
  store.setSync({ code: 'X'.repeat(20), server: '', rev: '', base: null });
  assert.deepEqual(Object.keys(store.syncedLibrary().prefs), ['showsEnabled', 'scoreFormat']);
  const account = { account: 'ann', email: 'ann@example.com', rev: '', base: null };
  store.setSync(account);
  assert.deepEqual(Object.keys(store.syncedLibrary().prefs), ['showsEnabled', 'scoreFormat', 'theme', 'defaultListView']);
  store.applySynced({ entries: {}, activity: [], prefs: { theme: 'light', tmdbKey: 'x' } }, account);
  assert.equal(store.getSettings().theme, 'light');
  assert.equal(store.getSettings().tmdbKey, '');
  store.setSync(null);
});
