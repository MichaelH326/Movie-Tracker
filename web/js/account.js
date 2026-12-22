// Accounts: signing in with Firebase, and the copy of a library that belongs to an account. Optional, like sync codes;
// sync.js decides when to sync and merges, and this file only talks to Firebase.
//
// An account has one document, libraries/<account id>: the library as compressed JSON, and a revision "line.n". The rules
// (firebase/firestore.rules) let only its owner open it, and only accept the next revision, so devices can't overwrite
// each other. Firebase itself is a separate file, loaded the first time it's needed.
import { firebaseConfig, accountsOpen, emulators } from './firebase-config.js';
import { getDevice, getSync } from './store.js';
import { hostFetch } from './host.js';

const MAX_BYTES = 1000000; // Firestore's limit for one document is 1 MiB; the rules use this one
const WAIT = 20000;

/** Whether to offer accounts here. Not in the extension or over plain http, where signing in doesn't work. */
export const accountsHere = () => Boolean(getSync()?.account) || (Boolean(firebaseConfig) && (accountsOpen || getDevice().tryAccounts)
  && window.isSecureContext && location.protocol.startsWith('http'));

/** An iPhone or iPad app opened from the home screen, where Google's sign-in window can fail to come back. */
export const homeScreenApp = () => navigator.standalone === true;

const KINDS = {
  'auth/network-request-failed': 'offline', 'auth/timeout': 'offline', unavailable: 'offline', 'deadline-exceeded': 'offline',
  'auth/popup-closed-by-user': 'cancelled', 'auth/cancelled-popup-request': 'cancelled', 'auth/user-cancelled': 'cancelled',
  'auth/popup-blocked': 'popup',
  'auth/invalid-credential': 'wrong', 'auth/wrong-password': 'wrong', 'auth/user-not-found': 'wrong', 'auth/user-mismatch': 'other-account',
  'auth/email-already-in-use': 'taken', 'auth/credential-already-in-use': 'taken',
  'auth/invalid-email': 'email', 'auth/missing-email': 'email',
  'auth/weak-password': 'weak', 'auth/password-does-not-meet-requirements': 'weak', 'auth/missing-password': 'weak',
  'auth/too-many-requests': 'wait', 'auth/quota-exceeded': 'wait',
  'auth/user-disabled': 'disabled',
  'auth/user-token-expired': 'signin', 'auth/invalid-user-token': 'signin', 'auth/requires-recent-login': 'signin', unauthenticated: 'signin',
  'auth/operation-not-allowed': 'setup', 'auth/configuration-not-found': 'setup', 'auth/unauthorized-domain': 'setup',
  'permission-denied': 'setup', 'not-found': 'setup', 'failed-precondition': 'setup',
  'resource-exhausted': 'limit',
};
const problem = (kind, cause) => Object.assign(new Error(kind, { cause }), { kind });
/** Runs something of Firebase's; its errors come out with a kind, like those of sync.js. */
async function ask(fn) {
  try { return await fn(); } catch (err) {
    if (err.kind) throw err;
    if (KINDS[err.code] === 'setup' || !KINDS[err.code]) console.error(err);
    throw problem(KINDS[err.code] || 'failed', err);
  }
}
const inTime = (promise) => {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(problem('offline')), WAIT); })]).finally(() => clearTimeout(timer));
};

// ---------- loading ----------

let loading = null, fb = null, auth = null, db = null, tries = 0;
/** Safari only opens a sign-in window right after a tap, so call this before one is needed. */
export function loadFirebase() {
  loading ||= start().catch((err) => { loading = null; throw problem('load', err); });
  return loading;
}
async function start() {
  const file = new URL('../vendor/firebase.js', import.meta.url);
  if (tries++) {
    // The host may have answered with its browser check instead of the file. Browsers remember a failed module by its address.
    await hostFetch('/api/meta').catch(() => {});
    file.searchParams.set('retry', tries);
  }
  fb = await import(file.href);
  const app = fb.initializeApp(firebaseConfig);
  auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence], popupRedirectResolver: fb.browserPopupRedirectResolver });
  auth.useDeviceLanguage();
  // One answer per request. Firestore's usual open-ended stream arrives one message late in Safari's engine.
  db = fb.initializeFirestore(app, { experimentalForceLongPolling: true });
  if (emulators) {
    fb.connectAuthEmulator(auth, emulators.auth, { disableWarnings: true });
    fb.connectFirestoreEmulator(db, ...emulators.firestore);
  }
  await auth.authStateReady();
}

// ---------- signing in and out ----------

const userOf = (user) => ({ uid: user.uid, email: user.email || '', name: user.displayName || '' });

export async function withGoogle() {
  if (!auth) await loadFirebase(); // no waiting when it's there: the window has to open within the tap
  return ask(async () => {
    const google = new fb.GoogleAuthProvider();
    google.setCustomParameters({ prompt: 'select_account' });
    return userOf((await fb.signInWithPopup(auth, google)).user);
  }).catch((err) => { throw err.kind === 'offline' ? problem('google', err.cause) : err; });
}
export async function withEmail(email, password, { create = false } = {}) {
  await loadFirebase();
  return ask(async () => {
    if (!create) return userOf((await fb.signInWithEmailAndPassword(auth, email, password)).user);
    const { user } = await fb.createUserWithEmailAndPassword(auth, email, password);
    fb.sendEmailVerification(user).catch(() => {}); // a confirmed address keeps its password if Google is used later
    return userOf(user);
  });
}
export async function resetPassword(email) {
  await loadFirebase();
  return ask(() => fb.sendPasswordResetEmail(auth, email).catch((err) => {
    if (err.code !== 'auth/user-not-found') throw err; // don't tell strangers who has an account
  }));
}
export async function signOutHere() {
  unwatch();
  await loadFirebase();
  return ask(() => fb.signOut(auth));
}

/** The signed-in person, who has to be the one this device syncs with. */
async function owner(uid) {
  await loadFirebase();
  if (auth.currentUser?.uid !== uid) throw problem('signin');
  return auth.currentUser;
}
/** Which ways of signing in an account has. */
export async function waysIn(uid) {
  const ids = (await owner(uid)).providerData.map((p) => p.providerId);
  return { google: ids.includes('google.com'), password: ids.includes('password') };
}
/** Lets someone who uses Google also sign in with their email and a password. */
export async function addPassword(uid, password) {
  const user = await owner(uid);
  return ask(async () => {
    try { await fb.linkWithCredential(user, fb.EmailAuthProvider.credential(user.email, password)); } catch (err) {
      // The address is taken, by this same account: then the password is set on the account itself.
      if (err.code !== 'auth/email-already-in-use') throw err;
      await fb.updatePassword(user, password);
    }
    await user.reload();
  });
}
/** Deletes the saved library and then the account. Firebase wants a fresh sign-in first: a password, or Google's window. */
export async function deleteAccount(uid, password = '') {
  const user = auth?.currentUser?.uid === uid ? auth.currentUser : await owner(uid);
  return ask(async () => {
    if (password) await fb.reauthenticateWithCredential(user, fb.EmailAuthProvider.credential(user.email, password));
    else await fb.reauthenticateWithPopup(user, new fb.GoogleAuthProvider());
    unwatch();
    await inTime(fb.deleteDoc(copyOf(uid)));
    await fb.deleteUser(user);
  });
}

// ---------- the account's library ----------

const copyOf = (uid) => fb.doc(db, 'libraries', uid);
const revOf = (d) => `${d.line}.${d.n}`;
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const zip = (text) => pipe(new TextEncoder().encode(text), new CompressionStream('gzip'));
const unzip = async (bytes) => new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip')));

/** The same requests and answers as the server's /api/sync: pull, create and push. */
export async function accountCopy(uid, { action, rev, data }) {
  await owner(uid);
  return ask(async () => {
    if (action === 'pull') {
      const snap = await inTime(fb.getDocFromServer(copyOf(uid)));
      if (!snap.exists()) throw problem('unknown');
      const d = snap.data();
      return revOf(d) === rev ? { rev } : { rev: revOf(d), data: await unzip(d.data.toUint8Array()) };
    }
    const bytes = await zip(data);
    if (bytes.length > MAX_BYTES) throw problem('big');
    return inTime(fb.runTransaction(db, async (t) => {
      const snap = await t.get(copyOf(uid));
      if (action === 'create' ? snap.exists() : snap.exists() && revOf(snap.data()) !== rev) return { error: 'conflict' };
      if (action === 'push' && !snap.exists()) throw problem('unknown');
      const [line, n] = action === 'create' ? [crypto.randomUUID().slice(0, 8), 1] : [snap.data().line, snap.data().n + 1];
      t.set(copyOf(uid), { v: 1, line, n, data: fb.Bytes.fromUint8Array(bytes), at: fb.serverTimestamp() });
      return { rev: `${line}.${n}` };
    }).catch((err) => {
      if (err.code === 'permission-denied') return { error: 'conflict' }; // the rules turn away all but the next revision: another device was first
      throw err;
    }));
  });
}

let watching = null; // { uid, stop }
export const isWatching = (uid) => watching?.uid === uid;
export function unwatch() { watching?.stop(); watching = null; }
/** Calls back with the revision whenever another device saves ('' once the copy is deleted). */
export function watchAccount(uid, onRev) {
  if (isWatching(uid) || auth?.currentUser?.uid !== uid) return;
  unwatch();
  const mine = { uid, stop: () => {} };
  watching = mine;
  mine.stop = fb.onSnapshot(copyOf(uid), { includeMetadataChanges: false }, (snap) => {
    if (watching === mine && !snap.metadata.fromCache) onRev(snap.exists() ? revOf(snap.data()) : '');
  }, () => { if (watching === mine) watching = null; }); // the next sync, at the latest in 30 seconds, watches again
}
