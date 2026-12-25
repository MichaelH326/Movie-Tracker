// The Account panel in Settings: who's signed in, and what they can do. Signing in has its own page (login.js).
import { getSync, importData, updateDevice } from '../store.js';
import { h, toast } from '../ui.js';
import { turnOff, leaveNothing, syncNow, deleteAccountCopy } from '../sync.js';
import { waysIn, addPassword, deleteAccount, backFromGoogle, homeScreenApp, googleHere } from '../account.js';
import { saveToDrive, readFromDrive } from '../drive.js';
import { why, stateLine, syncSection } from './sync.js';

const MESSAGES = {
  offline: 'Can’t connect right now. Check your connection and try again.',
  // Each of these is a different thing that can't be reached, so say which.
  load: 'The sign-in couldn’t load. Check your connection, then open this page again.',
  again: 'Google’s answer didn’t match what this device asked for. Please try again.',
  library: 'You were signed in, but the place your library is saved isn’t answering. Nothing on this device has changed. Please try again later.',
  'drive-access': 'Kinora needs your permission to keep its backup in Google Drive. Try again, and leave the Drive box ticked.',
  'drive-off': 'Google Drive isn’t set up for Kinora yet. Please try again later.',
  'drive-full': 'Your Google Drive is full.',
  'drive-offline': 'Can’t reach Google Drive right now. Try again in a moment.',
  wrong: `That email and password don’t match an account.${googleHere ? ' If you’ve only used Google here, continue with Google.' : ''}`,
  taken: `There’s already an account with that email. Sign in instead${googleHere ? ', or continue with Google' : ''}.`,
  email: 'That doesn’t look like an email address.',
  weak: 'Choose a password with at least 6 characters.',
  wait: 'Too many tries. Wait a few minutes, then try again.',
  disabled: 'This account has been turned off.',
  signin: 'It’s been a while since you signed in. Sign out, sign in again, then try this once more.',
  'other-account': 'That’s a different Google account. Choose the one you signed in with.',
  setup: 'Accounts aren’t ready on this site yet. Please try again later.',
};
export const explain = (err) => MESSAGES[err.kind] || why(err);

// Kept outside the view: a library change redraws Settings, and a choice half made has to survive that.
let open = false;     // "Manage account"
let ending = '';      // '' | 'out' | 'switch' | 'delete': a choice being confirmed

/** A button that says what went wrong in `say`, and can't be pressed twice. */
export function action(cls, label, say, run, attrs = {}) {
  const b = h(`button.${cls}`, { type: 'button', ...attrs, onclick: async () => {
    b.disabled = true;
    say('');
    try { await run(); } catch (err) { if (!err.kind) console.error(err); say(err.kind === 'cancelled' ? '' : explain(err), true); } finally { b.disabled = false; }
  } }, label);
  return b;
}
export function messageLine() {
  const el = h('p.small', { 'aria-live': 'polite' });
  return [el, (text, bad = false) => { el.textContent = text; el.classList.toggle('danger', bad); }];
}

/** The first panel in Settings: who's signed in, or the ways to. */
export function accountPanel(redraw) {
  const s = getSync();
  return h('section.account', { id: 'account' }, h('h2', s?.code ? 'Sync between devices' : 'Account'), syncSection(redraw, { heading: false }));
}

/** Under "Backup file": the same backup, kept in Google Drive. Only for people who sign in with Google. */
export function driveBackup() {
  const root = h('div.drive'), s = getSync();
  if (!s?.account || homeScreenApp() || !googleHere) return root; // Google's page can't be relied on in a home screen app
  const [message, say] = messageLine();
  const save = action('btn-ghost', 'Save to Google Drive', say, async () => {
    say('Saving to Google Drive…');
    await saveToDrive(s.account);
    updateDevice({ backupAt: Date.now() });
    say('');
    toast('Backup saved to your Google Drive');
  });
  const restore = action('btn-ghost', 'Restore from Google Drive', say, async () => {
    say('Looking in Google Drive…');
    const text = await readFromDrive(s.account);
    if (!text) { say('There’s no Kinora backup in your Google Drive yet.'); return; }
    const n = importData(text);
    say('');
    toast(`Restored ${n} ${n === 1 ? 'title' : 'titles'} from Google Drive`);
  });
  waysIn(s.account).then(({ google }) => {
    if (!google) return;
    root.append(h('div.row', save, restore), h('p.muted.small.sync-note', 'Kinora can only see the backup file it made, nothing else in your Drive.'), message);
    if (backFromGoogle('drive-save')) save.click(); // back with permission: carry on
    if (backFromGoogle('drive-restore')) restore.click();
  }).catch(() => {}); // not signed in just now: nothing to offer
  return root;
}

/** A person's initial, for the header and Settings. */
export const initial = (s) => h('span.avatar', { 'aria-hidden': 'true' }, [...(s.name || s.email || '?')][0].toUpperCase());

/** What Settings shows while this device syncs with an account. */
export function accountOn(redraw) {
  const s = getSync();
  const [message, say] = messageLine();
  const { line, problem } = stateLine(redraw);
  if (problem === 'signin') {
    return [line, h('p.muted', `Sign in as ${s.email} to carry on. Signing out keeps the library on this device.`), h('div.row', h('a.btn', { href: '#/signin?from=settings' }, 'Sign in'),
      h('button.btn-ghost', { type: 'button', onclick: () => { turnOff(); redraw(); } }, 'Sign out'))];
  }
  if (backFromGoogle('delete')) { open = true; ending = 'delete'; }
  const choose = (next) => () => { ending = next; redraw(); };
  const extra = h('div');
  const details = h('details.more-details', { open, ontoggle: (e) => { open = e.target.open; if (open && !filling) fill(); } }, h('summary', 'Manage account'), extra);
  let filling = false; // a page drawn with this open asks twice
  const fill = async () => {
    filling = true;
    let ways;
    try { ways = await waysIn(s.account); } catch (err) { extra.replaceChildren(h('p.muted.small', explain(err))); return; }
    extra.replaceChildren(...[h('div.setting', h('div', h('div.setting-label', 'Switch account'), h('div.muted.small', 'Sign in as someone else on this device, without mixing the libraries.')), h('button.btn-ghost', { type: 'button', onclick: choose('switch') }, 'Switch')), !ways.password && passwordPart(s, say, fill), deletePart(s, ways, redraw, say, choose)].filter(Boolean));
  };
  if (open) fill();
  const forget = (done) => async () => {
    if (!await leaveNothing()) { say('Not everything here is saved to your account yet, so nothing was removed. Try again once it’s in sync.', true); return; }
    ending = '';
    toast(done);
    redraw();
  };
  return [
    h('div.who', initial(s), h('div', h('div.setting-label', s.name || s.email), h('div.muted.small', s.name ? s.email : 'Signed in'))),
    line,
    ending === 'switch' ? h('div',
      h('p', `Your library stays safe in ${s.email}. It’s taken off this device, so the two accounts don’t mix, and then you can sign in with the other one.`),
      h('div.row',
        action('btn-ghost', 'Continue', say, forget('Signed out. Now sign in with the other account.')),
        h('button.btn-ghost', { type: 'button', onclick: choose('') }, 'Cancel')))
      : ending === 'out' ? h('div',
      h('p', 'Keep your library on this device? It’s safe in your account either way.'),
      h('div.row',
        h('button.btn-ghost', { type: 'button', onclick: () => { ending = ''; turnOff(); toast('Signed out. Your library is still here.'); redraw(); } }, 'Keep it here'),
        action('btn-ghost', 'Remove it from here', say, forget('Signed out, and removed from this device')),
        h('button.btn-ghost', { type: 'button', onclick: choose('') }, 'Cancel')))
      : h('div.row',
        h('button.btn-ghost', { type: 'button', onclick: async () => { await syncNow(); redraw(); } }, 'Sync now'),
        h('button.btn-ghost', { type: 'button', onclick: choose('out') }, 'Sign out')),
    details,
    message,
  ];
}

function passwordPart(s, say, fill) {
  const input = h('input', { type: 'password', required: true, placeholder: 'New password', 'aria-label': 'New password', autocomplete: 'new-password' });
  const save = h('button.btn-ghost', { type: 'submit' }, 'Add');
  return h('form', { onsubmit: async (e) => {
    e.preventDefault();
    save.disabled = true;
    try { await addPassword(s.account, input.value); input.blur(); say(''); toast('Password added'); fill(); } catch (err) { say(explain(err), true); } finally { save.disabled = false; }
  } },
  h('div.setting-label', 'Add a password'),
  h('p.muted.small', 'Lets you sign in with your email too. Handy if you open Kinora from your iPhone’s home screen, where Google may not work.'),
  h('input', { type: 'email', value: s.email, autocomplete: 'username', hidden: true, readOnly: true }),
  h('div.key-row', input, save));
}

function deletePart(s, ways, redraw, say, choose) {
  const about = h('div', h('div.setting-label', 'Delete account'), h('div.muted.small', 'Deletes your account and the library saved in it. Each device keeps its own library.'));
  if (ending !== 'delete') return h('div.setting', about, h('button.btn-ghost.danger', { type: 'button', onclick: choose('delete') }, 'Delete'));
  const password = ways.password && h('input', { type: 'password', placeholder: 'Password', 'aria-label': 'Password', autocomplete: 'current-password' });
  const confirm = action('btn-ghost.danger', 'Delete account', say, async () => {
    if (password && !password.value) { say('Enter your password first.', true); return; }
    try { await deleteAccount(s.account, password ? password.value : '', () => deleteAccountCopy(s.account)); } catch (err) {
      if (err.kind !== 'wrong') throw err;
      say('That password isn’t right.', true);
      return;
    }
    ending = ''; open = false;
    document.activeElement?.blur();
    turnOff();
    toast('Account deleted. Your library is still here.');
    redraw();
  });
  if (!password && backFromGoogle('delete')) confirm.click(); // back from Google, which was the last thing to confirm
  return h('div', about,
    h('p.small', password ? 'Enter your password to confirm. This can’t be undone.' : 'Sign in with Google once more to confirm. This can’t be undone.'),
    password && h('div.key-row', password),
    h('div.row',
      confirm,
      h('button.btn-ghost', { type: 'button', onclick: choose('') }, 'Cancel')));
}
