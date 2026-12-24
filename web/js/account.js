// Accounts: signing in, with Firebase. Optional, like sync codes. Firebase only says who someone is; their library is kept
// on Kinora's own server, which checks the token from here (web/api/account.php), and sync.js does the syncing.
// Firebase is a separate file, loaded the first time it's needed.
import { firebaseConfig, googleClient, googleAppClient, accountsOpen, emulator } from './firebase-config.js';
import { inApp, call } from './native.js';
import { getDevice, getSync } from './store.js';
import { hostFetch } from './host.js';

/** Whether to offer accounts here. Not in the extension or over plain http, where signing in doesn't work, or without a server. */
export const accountsHere = () => Boolean(getSync()?.account) || (Boolean(firebaseConfig) && (accountsOpen || getDevice().tryAccounts)
  && (inApp || (window.isSecureContext && location.protocol.startsWith('http'))) && !globalThis.document?.querySelector('meta[name="kinora-static"]'));

/** Whether "Continue with Google" can work here: the iPhone app needs a client of its own at Google. */
export const googleHere = !inApp || Boolean(googleAppClient);

/** An iPhone or iPad app opened from the home screen, where Google's page may open in a browser of its own and not come back. */
export const homeScreenApp = () => navigator.standalone === true;

const KINDS = {
  'auth/network-request-failed': 'offline', 'auth/timeout': 'offline',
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
/** Call this as soon as signing in is likely, so that nobody waits for the file. */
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
  auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence] });
  auth.useDeviceLanguage();
  if (emulator) fb.connectAuthEmulator(auth, emulator, { disableWarnings: true });
  await auth.authStateReady();
}

// ---------- signing in and out ----------

const userOf = (user) => ({ uid: user.uid, email: user.email || '', name: user.displayName || '' });

// Google. Firebase's own way opens a window that passes through firebaseapp.com, and Safari keeps that address from
// finding what it saved ("missing initial state"). So Kinora goes to Google's page itself, in this same tab, and Google
// sends the person straight back here with the proof after the # in the address. The page is loaded anew on the way
// back, so what they were doing (the task) is written down first and picked up again by the page that asked.
const LEFT = 'kinora:google';
const TASK_TIME = 15 * 60 * 1000;
const DRIVE = 'https://www.googleapis.com/auth/drive.file';
const random = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
let returned = null; // { task, at, nonce, idToken, accessToken, scope, error }

/**
 * Gets Google's answer for a task, for proof(). A browser leaves the page for it and never gets to
 * the answer here; the iPhone app shows Google's page over this one.
 */
async function askGoogle(task, page, { email = '', drive: withDrive = false } = {}) {
  if (backFromGoogle(task)) return;
  if (!inApp) { await goToGoogle(task, page, { email, drive: withDrive }); return; }
  if (!googleHere) throw problem('setup');
  const nonce = random();
  const answer = await call('google', { client: googleAppClient, scope: `openid email profile${withDrive ? ` ${DRIVE}` : ''}`, nonce: await sha256(nonce), email })
    .catch((err) => { throw problem(['cancelled', 'offline'].find((kind) => String(err?.message || err).includes(kind)) || 'failed', err); });
  returned = { task, at: Date.now(), nonce, idToken: answer.id_token, accessToken: answer.access_token, scope: answer.scope || '', error: '' };
}
const sha256 = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** Leaves for Google's page. `page` is where to come back to. Doesn't return, unless it fails. */
async function goToGoogle(task, page, { email = '', drive: withDrive = false } = {}) {
  // Also renews the host's visitor check, which would otherwise drop everything after the # on the way back.
  await hostFetch('/api/meta').catch((err) => { throw problem('offline', err); });
  const left = { task, page, state: random(), nonce: random(), at: Date.now() };
  const nonce = await sha256(left.nonce);
  try { localStorage.setItem(LEFT, JSON.stringify(left)); } catch (err) { throw problem('failed', err); }
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: googleClient,
    redirect_uri: `${location.origin}/`,
    response_type: withDrive ? 'id_token token' : 'id_token',
    scope: `openid email profile${withDrive ? ` ${DRIVE}` : ''}`,
    state: left.state,
    nonce,
    ...(email ? { login_hint: email } : { prompt: 'select_account' }),
  })}`);
  return new Promise(() => {}); // the button stays pressed while the page changes
}
/** Whether someone went to Google a moment ago to sign in and came back without an answer: with Back, off an error page, say. */
export function leftForGoogle() {
  try { const left = JSON.parse(localStorage.getItem(LEFT)); return left?.task === 'signin' && Date.now() - left.at < TASK_TIME; } catch { return false; }
}
export const forgetGoogle = () => { try { localStorage.removeItem(LEFT); } catch { /* nothing to forget */ } };
/** Back from Google: takes the proof out of the address and goes to the page that asked. main.js calls this first thing. */
export function arriveFromGoogle() {
  const answer = new URLSearchParams(location.hash.slice(1));
  if (!answer.has('state') || !(answer.has('id_token') || answer.has('error'))) return;
  let left = null;
  try { left = JSON.parse(localStorage.getItem(LEFT)); localStorage.removeItem(LEFT); } catch { /* nothing was written down */ }
  // Only an answer to a question asked from this browser counts, or a link could sign someone in to a stranger's account.
  const ours = left?.state === answer.get('state') && Date.now() - left.at < TASK_TIME;
  returned = {
    task: left?.task || 'signin', at: Date.now(), nonce: left?.nonce,
    idToken: answer.get('id_token'), accessToken: answer.get('access_token'), scope: answer.get('scope') || '',
    error: !ours ? 'again' : answer.get('error') === 'access_denied' ? 'cancelled' : answer.has('error') ? 'failed' : '',
  };
  if (returned.error === 'failed') console.error('Google:', answer.get('error'));
  history.replaceState(null, '', location.pathname + (left?.page || '#/signin'));
}
/** Whether the person has just come back from Google for this. */
export const backFromGoogle = (task) => returned?.task === task && Date.now() - returned.at < 60000;
/** What they came back with, once. */
async function proof(task) {
  const r = returned;
  returned = null; // before any waiting: it's good for one use
  if (r?.task !== task) throw problem('again');
  if (r.error) throw problem(r.error);
  await loadFirebase();
  return { credential: new fb.OAuthProvider('google.com').credential({ idToken: r.idToken, rawNonce: r.nonce }), ...r };
}

/** ask(), for what Google sent: turned down, it's worth another trip, and has nothing to do with a password. */
const askWithProof = (fn) => ask(fn).catch((err) => { throw err.kind === 'wrong' ? problem('again', err) : err; });

/** The first time: off to Google. Once back: signed in. */
export async function withGoogle(page) {
  await askGoogle('signin', page);
  const { credential } = await proof('signin');
  return askWithProof(async () => userOf((await fb.signInWithCredential(auth, credential)).user));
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
/** Google's permission to keep files in this person's Drive. Without it yet: off to Google, and back to the same task. */
export async function driveToken(uid, task) {
  if (drive?.uid === uid && drive.until > Date.now()) return drive.token;
  const user = await owner(uid);
  await askGoogle(task, '#/settings?at=backup', { email: user.email, drive: true });
  const { credential, accessToken, scope } = await proof(task);
  if (!accessToken || !scope.split(' ').includes(DRIVE)) throw problem('drive-access');
  await askWithProof(() => fb.reauthenticateWithCredential(user, credential)); // the same person, not another Google account
  drive = { uid, token: accessToken, until: Date.now() + 50 * 60 * 1000 };
  return drive.token;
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
/** Deletes the saved library (deleteLibrary) and then the account. Firebase wants a fresh sign-in first: a password, or a trip to Google. */
export async function deleteAccount(uid, password, deleteLibrary) {
  const user = await owner(uid);
  if (!password) await askGoogle('delete', '#/settings?at=sync', { email: user.email });
  const credential = password ? fb.EmailAuthProvider.credential(user.email, password) : (await proof('delete')).credential;
  await (password ? ask : askWithProof)(() => fb.reauthenticateWithCredential(user, credential));
  return ask(async () => {
    await deleteLibrary();
    await fb.deleteUser(user);
  });
}
