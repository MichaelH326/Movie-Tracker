// The account side of "Sync between devices" in Settings: signing in, and what you can do once you are.
import { getSync, getDevice, librarySize } from '../store.js';
import { h, toast } from '../ui.js';
import { joinAccount, lookUpAccount, turnOff, leaveNothing, syncNow } from '../sync.js';
import { loadFirebase, withGoogle, withEmail, resetPassword, signOutHere, waysIn, addPassword, deleteAccount, homeScreenApp } from '../account.js';
import { why, titles, stateLine, syncSection } from './sync.js';

const MESSAGES = {
  offline: 'Can’t connect right now. Check your connection and try again.',
  popup: 'Your browser blocked Google’s window. Tap the button once more, or use your email.',
  wrong: 'That email and password don’t match an account. If you’ve only used Google here, continue with Google.',
  taken: 'There’s already an account with that email. Sign in instead, or continue with Google.',
  email: 'That doesn’t look like an email address.',
  weak: 'Choose a password with at least 6 characters.',
  wait: 'Too many tries. Wait a few minutes, then try again.',
  disabled: 'This account has been turned off.',
  signin: 'It’s been a while since you signed in. Sign out, sign in again, then try this once more.',
  'other-account': 'That’s a different Google account. Choose the one you signed in with.',
  setup: 'Accounts aren’t ready on this site yet. Please try again later.',
};
const explain = (err) => MESSAGES[err.kind] || why(err);

// Kept outside the view: a library change redraws Settings, and a half-finished sign-in has to survive that.
let step = '';        // '' | 'email' | 'new' | 'confirm'
let email = '';
let found = null;     // { user, there }: signed in, waiting for a yes to combine two libraries
let open = false;     // the "Account" details
let ending = '';      // '' | 'out' | 'switch' | 'delete': a choice being confirmed

/** A button that says what went wrong in `say`, and can't be pressed twice. */
function action(cls, label, say, run, attrs = {}) {
  const b = h(`button.${cls}`, { type: 'button', ...attrs, onclick: async () => {
    b.disabled = true;
    say('');
    try { await run(); } catch (err) { if (!err.kind) console.error(err); say(err.kind === 'cancelled' ? '' : explain(err), true); } finally { b.disabled = false; }
  } }, label);
  return b;
}
function messageLine() {
  const el = h('p.small', { 'aria-live': 'polite' });
  return [el, (text, bad = false) => { el.textContent = text; el.classList.toggle('danger', bad); }];
}

/** Signed in: sync straight away, or ask first when that would combine two libraries. */
async function arrive(user, redraw, say) {
  if (getSync()?.account !== user.uid) {
    say('Looking for your library…');
    const here = librarySize(), { lastAccount } = getDevice();
    let there = 0;
    try { if (here) there = await lookUpAccount(user.uid); } catch (err) { signOutHere().catch(() => {}); throw err; }
    if (here && lastAccount !== user.uid && (there || lastAccount)) { found = { user, there }; step = 'confirm'; redraw(); return; }
  }
  await begin(user, redraw, say);
}
async function begin(user, redraw, say) {
  say('Syncing…');
  document.activeElement?.blur(); // or the page wouldn't redraw while a field has focus
  await joinAccount(user);
  step = ''; found = null; email = '';
  toast('You’re signed in');
  redraw();
}

/** The ways to sign in. useCode: shows the choice without an account, if there is one here. */
export function signInChoices(redraw, useCode) {
  const [message, say] = messageLine();
  loadFirebase().catch(() => {}); // Safari only opens Google's window straight from a tap, so be ready for it
  const go = (next) => () => { step = next; redraw(); };
  if (step === 'confirm' && found) return [...confirmStep(redraw, say), message];
  if (step === 'email' || step === 'new') return [emailForm(redraw, say, go), message];

  const google = (cls) => action(cls, [googleMark(), 'Continue with Google'], say, async () => arrive(await withGoogle(), redraw, say));
  const byEmail = (cls) => h(`button.${cls}`, { type: 'button', onclick: go('email') }, 'Use email');
  return [
    // Google's window may not find its way back to a home screen app, so there email comes first.
    homeScreenApp()
      ? h('div', h('div.row', byEmail('btn'), google('btn-ghost')),
        h('p.muted.small.sync-note', 'If Google’s window doesn’t come back to Kinora, use your email. Signed up with Google? Open Kinora in Safari first and add a password under Manage account.'))
      : h('div.row', google('btn'), byEmail('btn-ghost')),
    message,
    useCode && h('p.small.sync-note', 'Rather not have an account? ', h('button.text-btn', { type: 'button', onclick: useCode }, 'Use a sync code'), '.'),
  ].filter(Boolean);
}

function emailForm(redraw, say, go) {
  const create = step === 'new';
  const address = h('input', { type: 'email', name: 'email', value: email, required: true, placeholder: 'Email', 'aria-label': 'Email', autocomplete: 'username', oninput: () => { email = address.value.trim(); } });
  const password = h('input', { type: 'password', name: 'password', required: true, placeholder: create ? 'New password' : 'Password', 'aria-label': create ? 'New password' : 'Password', autocomplete: create ? 'new-password' : 'current-password' });
  const submit = h('button.btn', { type: 'submit' }, create ? 'Create account' : 'Sign in');
  return h('form.sign-in', { onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    say(create ? 'Creating your account…' : 'Signing in…');
    try { await arrive(await withEmail(address.value.trim(), password.value, { create }), redraw, say); }
    catch (err) { if (!err.kind) console.error(err); say(explain(err), true); } finally { submit.disabled = false; }
  } },
  address, password,
  h('div.row', submit, h('button.btn-ghost', { type: 'button', onclick: go('') }, 'Back')),
  h('p.small.sync-links',
    h('button.text-btn', { type: 'button', onclick: go(create ? 'email' : 'new') }, create ? 'I already have an account' : 'Create an account'),
    !create && action('text-btn', 'Forgot password?', say, async () => {
      if (!address.value.trim()) { say('Enter your email first.', true); address.focus(); return; }
      await resetPassword(address.value.trim());
      say('If that email has an account, a link to choose a new password is on its way.');
    })));
}

function confirmStep(redraw, say) {
  const { user, there } = found, here = librarySize(), { lastAccount } = getDevice();
  const other = lastAccount && lastAccount !== user.uid;
  return [
    h('p', `You’re signed in as ${user.email}. `, there ? `Your account has ${titles(there)} and this device has ${here.toLocaleString()}. They’ll be combined. If a title is in both, the one you changed last is kept.`
      : `The ${titles(here)} on this device will be saved to your account.`),
    other && h('p.small', 'This device’s library was last synced with a different account. If it isn’t yours, cancel and clear it first.'),
    h('div.row',
      action('btn', there ? 'Combine and sync' : 'Save to my account', say, () => begin(user, redraw, say)),
      h('button.btn-ghost', { type: 'button', onclick: () => { step = ''; found = null; signOutHere().catch(() => {}); redraw(); } }, 'Cancel')),
  ].filter(Boolean);
}

/** The first panel in Settings: who's signed in, or the ways to. */
export function accountPanel(redraw) {
  const s = getSync();
  return h('section.panel', { id: 'account' }, h('h2', s?.code ? 'Sync between devices' : 'Account'), syncSection(redraw, { heading: false }));
}

/** A person's initial, for the header and Settings. */
export const initial = (s) => h('span.avatar', { 'aria-hidden': 'true' }, [...(s.name || s.email || '?')][0].toUpperCase());

/** What Settings shows while this device syncs with an account. */
export function accountOn(redraw) {
  const s = getSync();
  const [message, say] = messageLine();
  const { line, problem } = stateLine(redraw);
  if (problem === 'signin') {
    return [line, h('p.muted', `Sign in as ${s.email} to carry on. Your changes are saved here meanwhile.`), ...signInChoices(redraw),
      h('p.small.sync-note', h('button.text-btn', { type: 'button', onclick: () => { turnOff(); redraw(); } }, 'Sign out'), ' and keep the library on this device.')];
  }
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
  h('p.muted.small', 'Lets you sign in with your email too. Handy if you open Kinora from your iPhone’s home screen, where Google’s window may not work.'),
  h('input', { type: 'email', value: s.email, autocomplete: 'username', hidden: true, readOnly: true }),
  h('div.key-row', input, save));
}

function deletePart(s, ways, redraw, say, choose) {
  const about = h('div', h('div.setting-label', 'Delete account'), h('div.muted.small', 'Deletes your account and the library saved in it. Each device keeps its own library.'));
  if (ending !== 'delete') return h('div.setting', about, h('button.btn-ghost.danger', { type: 'button', onclick: choose('delete') }, 'Delete'));
  const password = ways.password && h('input', { type: 'password', placeholder: 'Password', 'aria-label': 'Password', autocomplete: 'current-password' });
  return h('div', about,
    h('p.small', password ? 'Enter your password to confirm. This can’t be undone.' : 'Sign in with Google once more to confirm. This can’t be undone.'),
    password && h('div.key-row', password),
    h('div.row',
      action('btn-ghost.danger', 'Delete account', say, async () => {
        if (password && !password.value) { say('Enter your password first.', true); return; }
        try { await deleteAccount(s.account, password ? password.value : ''); } catch (err) {
          if (err.kind !== 'wrong') throw err;
          say('That password isn’t right.', true);
          return;
        }
        ending = ''; open = false;
        document.activeElement?.blur();
        turnOff();
        toast('Account deleted. Your library is still here.');
        redraw();
      }),
      h('button.btn-ghost', { type: 'button', onclick: choose('') }, 'Cancel')));
}

function googleMark() {
  const span = h('span.google-mark', { 'aria-hidden': 'true' });
  span.innerHTML = '<svg viewBox="0 0 48 48" width="18" height="18"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  return span;
}
