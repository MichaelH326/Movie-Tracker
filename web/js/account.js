// Accounts: signing in, with Firebase. Optional, like sync codes. Firebase only says who someone is; their library is kept
// on Kinora's own server, which checks the token from here (web/api/account.php), and sync.js does the syncing.
// Firebase is a separate file, loaded the first time it's needed.
import { firebaseConfig, accountsOpen, emulator } from './firebase-config.js';
import { getDevice, getSync } from './store.js';
import { hostFetch } from './host.js';

/** Whether to offer accounts here. Not in the extension or over plain http, where signing in doesn't work, or without a server. */
export const accountsHere = () => Boolean(getSync()?.account) || (Boolean(firebaseConfig) && (accountsOpen || getDevice().tryAccounts)
  && window.isSecureContext && location.protocol.startsWith('http') && !globalThis.document?.querySelector('meta[name="kinora-static"]'));

/** An iPhone or iPad app opened from the home screen, where Google's sign-in window can fail to come back. */
export const homeScreenApp = () => navigator.standalone === true;

const KINDS = {
  'auth/network-request-failed': 'offline', 'auth/timeout': 'offline',
  'auth/popup-closed-by-user': 'cancelled', 'auth/cancelled-popup-request': 'cancelled', 'auth/user-cancelled': 'cancelled',
  'auth/popup-blocked': 'popup',
  'auth/invalid-credential': 'wrong', 'auth/wrong-password': 'wrong', 'auth/user-not-found': 'wrong', 'auth/user-mismatch': 'other-account',
  'auth/email-already-in-use': 'taken', 'auth/credential-already-in-use': 'taken',
  'auth/invalid-email': 'email', 'auth/missing-email': 'email',
  'auth/weak-password': 'weak', 'auth/password-does-not-meet-requirements': 'weak', 'auth/missing-password': 'weak',
  'auth/too-many-requests': 'wait', 'auth/quota-exceeded': 'wait',
  'auth/user-disabled': 'disabled',
  'auth/user-token-expired': 'signin', 'auth/invalid-user-token': 'signin', 'auth/requires-recent-login': 'signin',
  'auth/operation-not-allowed': 'setup', 'auth/configuration-not-found': 'setup', 'auth/unauthorized-domain': 'setup',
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

// ---------- loading ----------

let loading = null, fb = null, auth = null, tries = 0;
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
  if (emulator) fb.connectAuthEmulator(auth, emulator, { disableWarnings: true });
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
  driveToken.forget();
  await loadFirebase();
  return ask(() => fb.signOut(auth));
}

/** The signed-in person, who has to be the one this device syncs with. */
async function owner(uid) {
  await loadFirebase();
  if (auth.currentUser?.uid !== uid) throw problem('signin');
  return auth.currentUser;
}
/** Proof for Kinora's server of who this is. Firebase renews it every hour; fresh: now, after the server turned one down. */
export async function tokenFor(uid, fresh = false) {
  const user = await owner(uid);
  return ask(() => user.getIdToken(fresh));
}
/** Which ways of signing in an account has. */
export async function waysIn(uid) {
  const ids = (await owner(uid)).providerData.map((p) => p.providerId);
  return { google: ids.includes('google.com'), password: ids.includes('password') };
}
let drive = null; // { uid, token, until }
/** Google's permission to keep files in this person's Drive. Opens Google's window, so call it straight from a tap. */
export async function driveToken(uid) {
  if (drive?.uid === uid && drive.until > Date.now()) return drive.token;
  const user = auth?.currentUser?.uid === uid ? auth.currentUser : await owner(uid);
  return ask(async () => {
    const google = new fb.GoogleAuthProvider();
    google.addScope('https://www.googleapis.com/auth/drive.file');
    google.setCustomParameters({ login_hint: user.email });
    const token = fb.GoogleAuthProvider.credentialFromResult(await fb.reauthenticateWithPopup(user, google))?.accessToken;
    if (!token) throw problem('drive-access');
    drive = { uid, token, until: Date.now() + 50 * 60 * 1000 };
    return token;
  });
}
driveToken.forget = () => { drive = null; };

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
/** Deletes the saved library (deleteLibrary) and then the account. Firebase wants a fresh sign-in first: a password, or Google's window. */
export async function deleteAccount(uid, password, deleteLibrary) {
  const user = auth?.currentUser?.uid === uid ? auth.currentUser : await owner(uid);
  return ask(async () => {
    if (password) await fb.reauthenticateWithCredential(user, fb.EmailAuthProvider.credential(user.email, password));
    else await fb.reauthenticateWithPopup(user, new fb.GoogleAuthProvider());
    await deleteLibrary();
    await fb.deleteUser(user);
  });
}
