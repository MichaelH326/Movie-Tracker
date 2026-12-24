// Keeps one library on several devices. Off until someone turns it on, in one of two ways: signing in (account.js),
// or without an account, a random code shared between their devices. Either one names a copy on the Kinora server
// (web/api/sync.php, or server/sync.mjs). A device uses one or the other; both sync the same way.
//
// Every sync is: read the server's copy, merge it with the one here (merge.js), write the result back. The server only
// accepts a write based on its latest revision, so two devices at once can't overwrite each other: the later one is told,
// merges again and retries. A failed sync changes nothing here and is tried again.
import { subscribe, getSync, setSync, syncedLibrary, applySynced, reload, updateDevice, usableEntries, clearAll } from './store.js';
import { serverBase } from './api.js';
import { inApp, publicOrigin } from './native.js';
import { tokenFor, signOutHere } from './account.js';
import { merge, baseOf, matches, sameLibrary, fingerprint } from './merge.js';

const POLL = 30 * 1000;       // while someone is using the app
const IDLE_POLL = 5 * 60 * 1000; // while it's only open: the free host allows so many requests a day
const AFTER_CHANGE = 1500;    // several quick changes go up together
const FORMAT = 1;

// ---------- codes: 20 characters of Crockford's base 32 (100 random bits), without I, L, O and U ----------

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const newCode = () => [...crypto.getRandomValues(new Uint8Array(20))].map((b) => ALPHABET[b & 31]).join('');
export const showCode = (code) => code.match(/.{5}/g).join('-');
/** A code as someone typed or pasted it (a whole link works too), or '' if it can't be one. */
export function readCode(text) {
  const s = String(text).replace(/^.*[?&]sync=([^&#\s]*).*$/s, '$1').toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === 20 && [...s].every((c) => ALPHABET.includes(c)) ? s : '';
}
/** The code goes in the query, not after #: the live host's visitor check reloads a first visit and drops the latter. */
export const joinLink = (code) => (inApp || location.protocol.startsWith('http') ? `${publicOrigin()}${location.pathname}?sync=${code}` : '');

// ---------- status, for Settings ----------

let status = { busy: false, at: 0, problem: '' }; // at: the last sync that worked; problem: '' | 'offline' | 'full' | 'big' | 'storage' | 'version', or a kind from account.js
const watchers = new Set();
const LAST = 'kinora:synced'; // apart from the library, so a sync that changed nothing doesn't wake other tabs' pages
export const syncStatus = () => (status.at ? status : { ...status, at: getSync() ? lastSync() : 0 });
function lastSync() { try { return Number(localStorage.getItem(LAST)) || 0; } catch { return 0; } }
export function onSyncStatus(fn) { watchers.add(fn); return () => watchers.delete(fn); }
function report(patch) {
  if (patch.at !== undefined) try { patch.at ? localStorage.setItem(LAST, patch.at) : localStorage.removeItem(LAST); } catch { /* only shown */ }
  status = { ...status, ...patch }; watchers.forEach((fn) => fn(status));
}

// ---------- talking to the server ----------

class SyncError extends Error { constructor(kind) { super(kind); this.kind = kind; } }

async function post(server, body) {
  let renewed = false;
  for (;;) {
    let res, text;
    try {
      res = await fetch(`${server}/api/sync`, { method: 'POST', body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(20000) });
      text = await res.text();
    } catch { throw new SyncError('offline'); }
    let out;
    try { out = JSON.parse(text); } catch {
      // The live host answers with a page, not our API, once its visitor cookie is over six hours old.
      if (!renewed && server === '' && text.includes('/aes.js')) { renewed = true; await renewVisit(); continue; }
      throw new SyncError('offline');
    }
    if (res.ok || out?.error === 'conflict') return out;
    throw new SyncError(['unknown', 'deleted', 'full', 'big', 'token', 'keys'].includes(out?.error) ? out.error : 'offline');
  }
}

/** Asks for an account's copy. Always on this site's own server: a sign-in is never sent anywhere else. */
async function postAs(uid, body) {
  try { return await post('', { ...body, token: await tokenFor(uid) }); } catch (err) {
    if (err.kind !== 'token') throw err;
  }
  try { return await post('', { ...body, token: await tokenFor(uid, true) }); } catch (err) {
    throw err.kind === 'token' ? new SyncError('signin') : err;
  }
}
/** Asks for whichever copy this device syncs with. */
const talk = (s, body) => (s.account ? postAs(s.account, body) : post(s.server, { ...body, code: s.code }));
const sameCopy = (a, b) => Boolean(a && b) && a.code === b.code && a.account === b.account;

/** Opening any API address as a page, out of sight, passes the host's check and renews the cookie. */
const renewVisit = () => new Promise((resolve) => {
  const f = document.createElement('iframe');
  f.style.display = 'none';
  f.src = '/api/meta';
  let loads = 0;
  const done = () => { f.remove(); resolve(); };
  f.onload = () => { if (++loads === 2) done(); }; // the check, then the page itself
  document.body.append(f);
  setTimeout(done, 6000);
});

const pack = (lib) => JSON.stringify({ v: FORMAT, ...lib });
function unpack(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new SyncError('offline'); }
  if (d?.v > FORMAT) throw new SyncError('version'); // written by a newer Kinora: leave it alone
  if (!d?.entries || typeof d.entries !== 'object') throw new SyncError('offline');
  return cleanLibrary(d);
}
/** Only what the app can show, from a library that was written somewhere else. */
export function cleanLibrary(d) {
  return {
    entries: usableEntries(d.entries),
    activity: (Array.isArray(d.activity) ? d.activity : []).filter((a) => a && typeof a.ts === 'number' && typeof a.id === 'string'),
    prefs: d.prefs && typeof d.prefs === 'object' ? d.prefs : {},
  };
}

/** A revision is "line.number". The base only describes a later point of the same line, not a copy made or put back since. */
function follows(rev, mine) {
  const [line, n] = rev.split('.'), [myLine, myN] = (mine || '').split('.');
  return line === myLine && Number(n) >= Number(myN);
}

// ---------- one sync ----------

/**
 * Whether the synced copy already says all this. An older Kinora leaves out preferences it doesn't know; putting them back
 * would only make it leave them out again, without end. So one that's missing there counts only if it was changed here.
 */
function nothingToAdd(merged, remote, base) {
  const prefs = Object.fromEntries(Object.entries(merged.prefs).filter(([k, v]) => k in remote.prefs || (base && k in base.prefs && fingerprint(base.prefs[k]) !== fingerprint(v))));
  return sameLibrary({ ...merged, prefs }, remote);
}

async function once() {
  for (let attempt = 0; attempt < 6; attempt++) {
    reload();
    const s = getSync();
    if (!s) return;
    const local = syncedLibrary();
    let merged, rev, res;
    try {
      res = await talk(s, { action: 'pull', rev: s.rev });
    } catch (err) {
      if (err.kind !== 'unknown') throw err;
      // An account's first sync, or the server lost its copy (nobody deleted it, or it would say so). This device still has the library: put it back.
      res = await talk(s, { action: 'create', data: pack(local) });
      if (res.error === 'conflict') continue;
      commit(s, local, local, res.rev);
      return;
    }
    if (res.data === undefined) { // nothing new there
      if (matches(local, s.base)) return;
      merged = local;
      rev = res.rev;
    } else {
      const remote = unpack(res.data);
      merged = merge(local, remote, follows(res.rev, s.rev) ? s.base : null);
      rev = res.rev;
      if (nothingToAdd(merged, remote, s.base)) { commit(s, local, merged, rev); return; }
    }
    const put = await talk(s, { action: 'push', rev, data: pack(merged) });
    if (put.error === 'conflict') continue; // another device was first
    commit(s, local, merged, put.rev);
    return;
  }
  throw new SyncError('offline');
}

/** Take over the merged library, keeping anything changed here while the server was answering. */
function commit(s, before, merged, rev) {
  reload();
  if (!sameCopy(getSync(), s)) return; // turned off, or the library was cleared, meanwhile
  const now = syncedLibrary();
  const final = sameLibrary(now, before) ? merged : merge(now, merged, baseOf(before));
  try {
    applySynced(final, { ...s, rev, base: baseOf(merged) }, { changed: !sameLibrary(final, now) });
  } catch { throw new SyncError('storage'); }
}

let running = null, again = false, failures = 0, notBefore = 0;

/** Sync now. Calls while one is running share it and are followed by another. */
export function syncNow() {
  if (running) { again = true; return running; }
  if (!getSync()) return Promise.resolve();
  running = (async () => {
    report({ busy: true });
    try {
      do { again = false; await once(); } while (again);
      failures = 0;
      notBefore = 0;
      report({ at: Date.now(), problem: '' });
    } catch (err) {
      if (err.kind === 'deleted') {
        const { account } = getSync() || {};
        setSync(null);
        if (account) signOutHere().catch(() => {});
        updateDevice({ syncEnded: account ? 'account' : true });
        report({ problem: '' });
        return;
      }
      if (!err.kind) console.error(err);
      notBefore = Date.now() + Math.min(POLL * 2 ** failures++, 10 * 60 * 1000);
      report({ problem: err.kind || 'offline' });
    } finally {
      running = null;
      report({ busy: false });
    }
  })();
  return running;
}

// ---------- turning it on and off ----------

/** Start a synced copy from this device's library. */
export async function turnOn() {
  const server = serverBase(), code = newCode(), local = syncedLibrary();
  const base = baseOf(local);
  const { rev } = await post(server, { action: 'create', code, data: pack(local) });
  setSync({ code, server, rev, base });
  report({ at: Date.now(), problem: '' });
  changed(); // anything added meanwhile
}

/** How many titles a code leads to, before joining it. */
export async function lookUp(code) {
  const { data } = await post(serverBase(), { action: 'pull', code, rev: '' });
  return Object.keys(unpack(data).entries).length;
}

/** Add this device to a synced library. Both libraries are combined; neither replaces the other. */
export async function join(code) {
  setSync({ code, server: serverBase(), rev: '', base: null });
  await syncNow();
}

/** How many titles an account has saved: 0 for a new one. */
export async function lookUpAccount(uid) {
  try { return Object.keys(unpack((await postAs(uid, { action: 'pull', rev: '' })).data).entries).length; } catch (err) {
    if (err.kind === 'unknown') return 0;
    throw err;
  }
}

/** Sync with an account from now on. As with a code, the two libraries are combined. */
export async function joinAccount({ uid, email, name = '' }) {
  const s = getSync();
  if (s?.account !== uid) {
    if (s?.code) await syncNow(); // first, whatever the devices that share the code have changed
    setSync({ account: uid, email, name, rev: '', base: null });
  }
  await syncNow();
}

/** Stop here only. The library stays on this device, and the others carry on. */
export function turnOff() {
  const s = getSync();
  setSync(null);
  if (s?.account) signOutHere().catch(() => {});
  report({ at: 0, problem: '' });
}

/** Sign out and leave nothing behind. Only once everything here is saved in the account; says whether it was. */
export async function leaveNothing() {
  await syncNow();
  if (!getSync() || status.problem || pending()) return false;
  turnOff();
  clearAll();
  return true;
}

/** Deletes what the server keeps for an account; the account itself is deleted after this (account.js). */
export async function deleteAccountCopy(uid) {
  try { await postAs(uid, { action: 'delete' }); } catch (err) { if (err.kind !== 'unknown' && err.kind !== 'deleted') throw err; }
}

/** Delete the server's copy, which stops sync everywhere. Every device keeps its own library. */
export async function deleteCopy() {
  const s = getSync();
  if (!s) return;
  await post(s.server, { action: 'delete', code: s.code });
  turnOff();
}

// ---------- when to sync ----------

let timer = null;
const pending = () => { const s = getSync(); return Boolean(s) && !matches(syncedLibrary(), s.base); };
function changed() {
  if (!getSync()) return;
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; if (pending()) syncNow(); }, AFTER_CHANGE);
}

let started = false;
export function startSync() {
  if (started) return;
  started = true;
  subscribe(changed);
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncNow();
    else if (timer) { clearTimeout(timer); timer = null; if (pending()) syncNow(); } // leaving: don't wait
  });
  let usedAt = Date.now(), askedAt = 0;
  for (const what of ['pointerdown', 'keydown', 'scroll']) window.addEventListener(what, () => { usedAt = Date.now(); }, { passive: true });
  setInterval(() => {
    const now = Date.now(), idle = now - usedAt > IDLE_POLL;
    if (document.hidden || now < notBefore || (idle && now - askedAt < IDLE_POLL)) return;
    askedAt = now;
    syncNow();
  }, POLL);
  syncNow();
}

// ---------- links ----------

let invited = '';
/** A code that came with the address, waiting for the person to confirm it in Settings. */
export const invitation = () => invited;
export const setInvitation = (code) => { invited = code; };
