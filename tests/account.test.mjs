// Accounts, without Firebase: what's shipped in the config, what stays on a device, and that the server only opens a
// library to a real sign-in. PHP is checked too with KINORA_SYNC_URL (see sync.test.mjs) and KINORA_FIREBASE_KEYS, a file
// that the tests write and web/api/config.php names as 'firebase_keys'.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createSign } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSync } from '../server/sync.mjs';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { addEventListener() {}, isSecureContext: true };
globalThis.location = { protocol: 'https:' };

const store = await import('../web/js/store.js');
const { accountsHere } = await import('../web/js/account.js');
const { firebaseConfig, accountsOpen, emulator } = await import('../web/js/firebase-config.js');

test('the shipped config is the public web config and points at no emulator', () => {
  assert.equal(emulator, null);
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
  assert.deepEqual(Object.keys(store.syncedLibrary().prefs), ['showsEnabled', 'scoreFormat', 'follows']);
  const account = { account: 'ann', email: 'ann@example.com', rev: '', base: null };
  store.setSync(account);
  assert.deepEqual(Object.keys(store.syncedLibrary().prefs), ['showsEnabled', 'scoreFormat', 'follows', 'theme', 'libraryView']);
  store.applySynced({ entries: {}, activity: [], prefs: { theme: 'light', tmdbKey: 'x' } }, account);
  assert.equal(store.getSettings().theme, 'light');
  assert.equal(store.getSettings().tmdbKey, '');
  store.setSync(null);
});

// ---------- the server ----------

const dir = mkdtempSync(join(tmpdir(), 'kinora-keys-'));
const makeKey = (name) => {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.crt`)], { stdio: 'ignore' });
  return [readFileSync(join(dir, `${name}.key`), 'utf8'), readFileSync(join(dir, `${name}.crt`), 'utf8')];
};
const [google, cert] = makeKey('google'), [stranger] = makeKey('stranger');
process.env.KINORA_FIREBASE_KEYS ??= join(dir, 'keys.json');
writeFileSync(process.env.KINORA_FIREBASE_KEYS, JSON.stringify({ k1: cert }));

const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const now = Math.floor(Date.now() / 1000), PROJECT = firebaseConfig.projectId;
function token(uid, { head = {}, claims = {}, key = google } = {}) {
  const text = `${b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...head })}.${b64({ sub: uid, aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, iat: now - 10, exp: now + 3600, ...claims })}`;
  return `${text}.${createSign('RSA-SHA256').update(text).sign(key).toString('base64url')}`;
}

const node = openSync(':memory:');
const servers = [['Node', (body) => node(JSON.stringify(body))]];
if (process.env.KINORA_SYNC_URL) servers.push(['PHP', async (body) => {
  const res = await fetch(process.env.KINORA_SYNC_URL, { method: 'POST', body: JSON.stringify(body) });
  return [res.status, await res.json()];
}]);

for (const [name, ask] of servers) {
  const ann = `ann-${Math.random()}`, bob = `bob-${Math.random()}`;

  test(`${name} server: an account opens its own library and no one else's`, async () => {
    const [, { rev }] = await ask({ action: 'create', token: token(ann), data: '{"ann":1}' });
    assert.match(rev, /^[0-9a-f]{8}\.1$/);
    assert.deepEqual(await ask({ action: 'pull', token: token(ann), rev: '' }), [200, { rev, data: '{"ann":1}' }]);
    assert.deepEqual(await ask({ action: 'pull', token: token(bob), rev: '' }), [404, { error: 'unknown' }]);
    assert.deepEqual(await ask({ action: 'push', token: token(bob), rev, data: '{}' }), [404, { error: 'unknown' }]);
    assert.deepEqual(await ask({ action: 'delete', token: token(bob) }), [404, { error: 'unknown' }]);
    assert.equal((await ask({ action: 'push', token: token(ann), rev, data: '{"ann":2}' }))[0], 200);
  });

  test(`${name} server: turns away every token that isn't a valid sign-in to Kinora`, async () => {
    const good = token(ann), [h, c, s] = good.split('.');
    const forged = b64({ ...JSON.parse(Buffer.from(c, 'base64url')), sub: bob });
    const bad = {
      empty: '', words: 'let me in', 'no signature': `${h}.${c}.`, 'someone else’s name': `${h}.${forged}.${s}`,
      'unsigned': `${b64({ alg: 'none', kid: 'k1' })}.${c}.`, 'signed with the public key': token(ann, { head: { alg: 'HS256' } }),
      'another signer': token(ann, { key: stranger }), 'an unknown key': token(ann, { head: { kid: 'k2' } }), 'an inherited key': token(ann, { head: { kid: 'constructor' } }),
      'another project': token(ann, { claims: { aud: 'other' } }), 'another issuer': token(ann, { claims: { iss: 'https://securetoken.google.com/other' } }),
      expired: token(ann, { claims: { exp: now - 3600 } }), 'from the future': token(ann, { claims: { iat: now + 3600 } }),
      'no account': token(''), 'odd account': token(['x']), 'far too long': token('x'.repeat(9000)),
    };
    for (const [what, t] of Object.entries(bad)) assert.deepEqual(await ask({ action: 'pull', token: t, rev: '' }), [401, { error: 'token' }], what);
  });

  test(`${name} server: after an account's library is deleted, its devices are told, and it can start again`, async () => {
    const t = token(`cat-${Math.random()}`);
    const [, { rev }] = await ask({ action: 'create', token: t, data: '{"a":1}' });
    assert.deepEqual(await ask({ action: 'delete', token: t }), [200, { ok: true }]);
    assert.deepEqual(await ask({ action: 'pull', token: t, rev }), [410, { error: 'deleted' }]);
    assert.deepEqual(await ask({ action: 'pull', token: t, rev: '' }), [404, { error: 'unknown' }]);
    const [status, again] = await ask({ action: 'create', token: t, data: '{"a":2}' });
    assert.equal(status, 200);
    assert.deepEqual(await ask({ action: 'pull', token: t, rev: '' }), [200, { rev: again.rev, data: '{"a":2}' }]);
    assert.deepEqual(await ask({ action: 'create', token: t, data: '{}' }), [409, { error: 'conflict' }]);
  });
}
