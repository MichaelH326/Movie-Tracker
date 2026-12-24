// The sign-in page. New visitors see it once; after that it's behind Settings. Signing in stays optional: the way past it
// is always there, and a library that's already on this device is never touched before the person agrees.
import { getSync, getDevice, librarySize } from '../store.js';
import { h, toast } from '../ui.js';
import { joinAccount, lookUpAccount, syncStatus } from '../sync.js';
import { loadFirebase, withGoogle, backFromGoogle, leftForGoogle, forgetGoogle, withEmail, resetPassword, signOutHere, homeScreenApp, googleHere } from '../account.js';
import { HERE } from '../native.js';
import { forgetsAfterAWeek } from '../install.js';
import { titles } from './sync.js';
import { action, explain, messageLine } from './account.js';

// Kept outside the view: the page can be drawn again halfway, and what someone typed has to survive that.
let step = '';                             // '' | 'email' | 'new' | 'reset' | 'confirm'
let typed = { email: '', password: '' };
let found = null;                          // { user, there }: signed in, waiting for a yes to combine two libraries
let sent = false;                          // the link for a new password

export default async function login({ query }) {
  const leave = () => {
    forgetGoogle();
    step = ''; found = null; sent = false; typed = { email: '', password: '' };
    location.replace(query.from === 'settings' ? '#/settings?at=sync' : '#/');
  };
  if (getSync()?.account && syncStatus().problem !== 'signin') { leave(); return h('div'); }

  const side = h('div.login-main');
  const root = h('div.login', side);
  const draw = () => {
    if (side.childElementCount && !root.isConnected) { window.dispatchEvent(new Event('kinora:redraw')); return; } // the page was drawn again meanwhile
    side.replaceChildren(h('p.login-brand', h('span.brand-mark', { 'aria-hidden': 'true' }), 'Kinora'), ...(step === 'confirm' && found ? confirm(draw, leave) : step === 'reset' ? reset(draw) : signIn(draw, leave, query.from)).filter(Boolean));
  };
  draw();
  return root;
}

function signIn(draw, leave, from) {
  const create = step === 'new', here = librarySize();
  const [message, say] = messageLine();
  const go = (next) => () => { step = next; draw(); };
  const field = (name, attrs) => {
    const input = h('input', { id: name, name, value: typed[name], required: true, oninput: () => { typed[name] = input.value; }, ...attrs });
    if (attrs.type !== 'password') return h('label.login-field', h('span', attrs.label), input);
    const eye = h('button.btn-text', { type: 'button', 'aria-label': 'Show password', 'aria-pressed': 'false', onclick: () => {
      const shown = input.type === 'text';
      input.type = shown ? 'password' : 'text';
      eye.textContent = shown ? 'Show' : 'Hide';
      eye.setAttribute('aria-pressed', String(!shown));
    } }, 'Show');
    return h('div.login-field.secret', h('label', { htmlFor: 'password' }, attrs.label), input, eye);
  };

  const google = action('btn', [googleMark(), 'Continue with Google'], say, async () => {
    say(backFromGoogle('signin') ? 'Signing in…' : 'Opening Google…');
    await arrive(await withGoogle(`#/signin${from === 'settings' ? '?from=settings' : ''}`), draw, leave, say);
  });
  if (backFromGoogle('signin')) google.click(); // carries on where they left
  const submit = h('button.btn', { type: 'submit' }, create ? 'Create account' : 'Sign in');
  const form = h('form.login-form', { onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    say(create ? 'Creating your account…' : 'Signing in…');
    try { await arrive(await withEmail(typed.email.trim(), typed.password, { create }), draw, leave, say); }
    catch (err) { if (!err.kind) console.error(err); say(explain(err), true); } finally { submit.disabled = false; }
  } },
  field('email', { label: 'Email', type: 'email', autocomplete: 'username' }),
  field('password', { label: create ? 'Choose a password' : 'Password', type: 'password', autocomplete: create ? 'new-password' : 'current-password', ...(create ? { minLength: 6, placeholder: 'At least 6 characters' } : {}) }),
  submit);
  const again = getSync()?.account && getSync().email;

  // One way in at a time. Google's page may not find its way back to a home screen app, so there email comes first.
  // The same after a trip to Google that brought no answer.
  const failed = !backFromGoogle('signin') && leftForGoogle();
  const byEmail = create || !googleHere || step === 'email' || (step !== 'google' && (homeScreenApp() || failed));
  // A head start on what checking an email or Google's answer needs. The way to Google itself does without it.
  if (byEmail || backFromGoogle('signin')) loadFirebase().catch(() => {});
  return [
    h('h1.title', create ? 'Create your account' : again ? 'Welcome back' : 'Your movies, on every device'),
    h('p.muted', failed && byEmail ? (create ? 'Google didn’t work? Choose a password here instead.' : 'Google didn’t work? Use your email and a password instead. If you’re new, create an account below.') : again ? `Sign in as ${again} to carry on syncing.` : create ? 'It keeps your library safe and the same everywhere.' : 'Sign in to keep your library safe and the same everywhere.'),
    byEmail ? form : google,
    homeScreenApp() && !byEmail && h('p.small.muted', 'If Google doesn’t come back to Kinora, use your email. Signed up with Google? Open Kinora in Safari first and add a password in Settings, under Manage account.'),
    !googleHere && !create && h('p.small.muted', 'Signed up with Google? Open kinora.xo.je first and add a password in Settings, under Manage account.'),
    message,
    h('div.login-links',
      byEmail ? [
        h('button.btn-text', { type: 'button', onclick: go(create ? 'email' : 'new') }, create ? 'I already have an account' : 'Create an account'),
        !create && h('button.btn-text', { type: 'button', onclick: go('reset') }, 'Forgot password?'),
        googleHere && h('button.btn-text', { type: 'button', onclick: go('google') }, 'Use Google instead')]
        : h('button.btn-text', { type: 'button', onclick: go('email') }, 'Use email instead')),
    h('div.login-skip',
      h('button.btn-text', { type: 'button', onclick: leave }, 'Continue without an account'),
      h('p.small.muted', here ? `Your ${titles(here)} stay on this device either way.` : forgetsAfterAWeek() ? `Your library is then saved only ${HERE}, and Safari deletes it if you don’t open Kinora for a week.` : `Your library is then saved only ${HERE}.`),
      h('a.btn-text.small', { href: '#/privacy' }, 'Privacy')),
  ];
}

function reset(draw) {
  const [message, say] = messageLine();
  const input = h('input', { type: 'email', name: 'email', value: typed.email, required: true, autocomplete: 'username', oninput: () => { typed.email = input.value; } });
  const submit = h('button.btn', { type: 'submit' }, sent ? 'Send it again' : 'Send me a link');
  if (sent) say('If that email has an account, the link is on its way. Look in your spam folder too.');
  return [
    h('h1.title', 'Choose a new password'),
    h('p.muted', 'We’ll email you a link. Open it, choose a password, then come back here to sign in.'),
    h('form.login-form', { onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      try { await resetPassword(typed.email.trim()); sent = true; draw(); } catch (err) { say(explain(err), true); } finally { submit.disabled = false; }
    } }, h('label.login-field', h('span', 'Email'), input), submit),
    message,
    h('p.login-links', h('button.btn-text', { type: 'button', onclick: () => { step = 'email'; sent = false; draw(); } }, 'Back to sign in')),
  ];
}

/** Signed in: sync straight away, or ask first when that would combine two libraries. */
async function arrive(user, draw, leave, say) {
  if (getSync()?.account !== user.uid) {
    say('Looking for your library…');
    const here = librarySize(), { lastAccount } = getDevice();
    let there = 0;
    try { if (here) there = await lookUpAccount(user.uid); } catch (err) {
      signOutHere().catch(() => {});
      throw err.kind === 'offline' || err.kind === 'keys' ? Object.assign(new Error('library', { cause: err }), { kind: 'library' }) : err;
    }
    if (here && lastAccount !== user.uid && (there || lastAccount)) { found = { user, there }; step = 'confirm'; draw(); return; }
  }
  await begin(user, leave, say);
}
async function begin(user, leave, say) {
  say('Syncing…');
  document.activeElement?.blur(); // or the page wouldn't be drawn again while a field has focus
  await joinAccount(user);
  toast(syncStatus().problem ? 'You’re signed in, but syncing hasn’t finished yet' : 'You’re signed in');
  leave();
}

function confirm(draw, leave) {
  const { user, there } = found, here = librarySize(), { lastAccount } = getDevice();
  const [message, say] = messageLine();
  const other = lastAccount && lastAccount !== user.uid;
  return [
    h('h1.title', there ? 'Combine your libraries?' : 'Save this library?'),
    h('p.muted', `You’re signed in as ${user.email}. `, there ? `Your account has ${titles(there)} and this device has ${here.toLocaleString()}. They’ll be combined. If a title is in both, the one you changed last is kept.`
      : `The ${titles(here)} on this device will be saved to your account.`),
    other && h('p', 'This device’s library was last synced with a different account. If it isn’t yours, cancel and clear it in Settings first.'),
    h('div.login-form',
      action('btn', there ? 'Combine and sync' : 'Save to my account', say, () => begin(user, leave, say)),
      h('button.btn-ghost', { type: 'button', onclick: () => { step = ''; found = null; signOutHere().catch(() => {}); draw(); } }, 'Cancel')),
    message,
  ];
}

function googleMark() {
  const span = h('span.google-mark', { 'aria-hidden': 'true' });
  span.innerHTML = '<svg viewBox="0 0 48 48" width="18" height="18"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  return span;
}
