// The "Sync between devices" part of Settings → Your library.
import { getSync, getDevice, librarySize, updateDevice } from '../store.js';
import { h, toast } from '../ui.js';
import {
  turnOn, turnOff, join, lookUp, deleteCopy, syncNow, syncStatus, onSyncStatus,
  showCode, readCode, joinLink, invitation, setInvitation,
} from '../sync.js';
import { accountsHere } from '../account.js';
import { hasServer } from '../api.js';
import { signInChoices, accountOn } from './account.js';
import { qrSvg } from '../qr.js';

const PROBLEMS = {
  offline: 'Can’t reach Kinora’s server. Your changes are saved here and will sync when it’s back.',
  full: 'Kinora’s server has no room for more synced libraries right now.',
  big: 'This library is too large to sync.',
  storage: 'This browser is out of storage space, so changes from your other devices can’t be saved here.',
  version: 'Another device uses a newer Kinora. Reload this page to update, and sync will carry on.',
  signin: 'You’ve been signed out.',
  limit: 'Kinora has reached its free limit for today. Your changes are saved here and will sync tomorrow.',
  setup: 'Accounts aren’t answering right now. Your changes are saved here.',
};
const ACCOUNT_PROBLEMS = { offline: 'Can’t reach your account. Your changes are saved here and will sync when you’re back online.' };
export const why = (err) => PROBLEMS[err.kind] || 'Something went wrong. Please try again.';
export const titles = (n) => `${n.toLocaleString()} ${n === 1 ? 'title' : 'titles'}`;

/** redraw: redraws the panels it belongs to, for when sync goes on or off. heading: left out where the panel has its own. */
export function syncSection(redraw, { heading = true } = {}) {
  const root = h('div.sync', { id: 'sync' });
  let entering = Boolean(invitation());
  const show = (v) => { entering = v; draw(); };
  const draw = () => root.replaceChildren(...[heading && h('h3', 'Sync between devices'), ...parts()].filter(Boolean));
  const parts = () => {
    const s = getSync();
    if (s?.account) return accountOn(redraw);
    if (s) return [...on(redraw), accountsHere() && moveToAccount(redraw)];
    if (accountsHere() && !withCode && !entering) return [ended(draw), h('p.muted', 'Sign in and your library, ratings, notes and preferences follow you to every device. They’re stored in your account, with Google Firebase, as well as here.'), ...signInChoices(redraw, hasServer() && (() => { withCode = true; draw(); }))];
    return off(redraw, entering, show, accountsHere() && (() => { withCode = false; setInvitation(''); show(false); }));
  };
  draw();
  return root;
}

let withCode = false; // someone chose a sync code over an account; remembered while Settings redraws
let moving = false;   // choosing how to sign in while a sync code is still on

function ended(draw) {
  const how = getDevice().syncEnded;
  return how && h('p.small', how === 'account' ? 'Your account was deleted from another device. Your library is still here. ' : 'Sync was turned off from another device. Your library is still here. ',
    h('button.text-btn', { type: 'button', onclick: () => { updateDevice({ syncEnded: false }); draw(); } }, 'OK'));
}

/** From a code to an account. This device changes over; the others follow when they sign in. */
function moveToAccount(redraw) {
  return h('div.setting.sync-move', ...(moving
    ? [h('div', h('div.setting-label', 'Use an account instead'), h('p.muted.small', 'This device then syncs with your account and stops using the code. Sign in on your other devices too: until then they keep syncing with each other.'), ...signInChoices(redraw))]
    : [h('div', h('div.setting-label', 'Use an account instead'), h('div.muted.small', 'Sign in on each device, with no code to keep.')), h('button.btn-ghost', { type: 'button', onclick: () => { moving = true; redraw(); } }, 'Sign in')]));
}

function off(draw, entering, setEntering, useAccount) {
  const message = h('p.small', { 'aria-live': 'polite' });
  const say = (text, bad = false) => { message.textContent = text; message.classList.toggle('danger', bad); };

  const start = h('button.btn-ghost', { type: 'button', onclick: async () => {
    start.disabled = true;
    say('Turning on…');
    try { await turnOn(); setInvitation(''); toast('Sync is on'); draw(); }
    catch (err) { start.disabled = false; say(err.kind === 'offline' ? 'Can’t reach Kinora’s server. Try again in a moment.' : why(err), true); }
  } }, 'Turn on sync');

  return [
    h('p.muted', 'Keep one library on your phone and computer. There’s no account: a private code connects them. Your titles, ratings and notes are then also stored on Kinora’s server.'),
    ended(draw),
    entering ? joinForm(draw, setEntering, say)
      : h('div.row', start, h('button.btn-ghost', { type: 'button', onclick: () => { setEntering(true); document.getElementById('sync-code')?.focus(); } }, 'I have a code')),
    message,
    useAccount && h('p.small.sync-note', h('button.text-btn', { type: 'button', onclick: useAccount }, 'Sign in with an account'), ' instead.'),
  ];
}

/** Two steps: check the code and say what will happen, then combine the libraries. */
function joinForm(draw, setEntering, say) {
  let checked = '';
  const input = h('input', { id: 'sync-code', type: 'text', value: invitation() ? showCode(invitation()) : '', placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX',
    'aria-label': 'Sync code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false,
    oninput: () => { checked = ''; go.textContent = 'Continue'; say(''); } });
  const go = h('button.btn-ghost', { type: 'submit' }, 'Continue');
  return h('form.key-row.sync-join', { onsubmit: async (e) => {
    e.preventDefault();
    const code = readCode(input.value);
    if (!code) { say('That isn’t a full sync code. It has 20 letters and numbers.', true); return; }
    go.disabled = true;
    try {
      if (checked !== code) {
        say('Checking…');
        const there = await lookUp(code), here = librarySize();
        if (readCode(input.value) !== code) return; // edited meanwhile
        checked = code;
        go.textContent = here ? 'Combine and sync' : 'Start syncing';
        say(here ? `The synced library has ${titles(there)} and this device has ${here.toLocaleString()}. They’ll be combined on both. If a title is in both, the one you changed last is kept.`
          : `The synced library has ${titles(there)}. ${there === 1 ? 'It' : 'They'}’ll appear on this device.`);
      } else {
        say('Syncing…');
        await join(code);
        setInvitation('');
        document.activeElement?.blur(); // or the page wouldn't redraw while the field has focus
        const { problem } = syncStatus();
        toast(problem ? 'Sync is on, but hasn’t finished yet' : 'Your library is in sync');
        draw();
      }
    } catch (err) {
      say(err.kind === 'unknown' || err.kind === 'deleted' ? 'No synced library has that code. Check it on your other device.' : err.kind === 'offline' ? 'Can’t reach Kinora’s server. Try again in a moment.' : why(err), true);
    } finally { go.disabled = false; }
  } }, input, go, h('button.btn-ghost', { type: 'button', onclick: () => { setInvitation(''); setEntering(false); } }, 'Cancel'));
}

let showDevices = false; // stays open when a change redraws Settings

/** The line that says how sync is going, kept up to date. */
export function stateLine(draw) {
  const first = syncStatus().problem;
  const line = h('p.sync-state', { 'aria-live': 'polite' });
  const paint = () => {
    if (!getSync()) { if (line.isConnected) draw(); return; }
    const { busy, at, problem } = syncStatus();
    if (problem !== first && [problem, first].includes('signin') && line.isConnected) { draw(); return; } // needs other buttons
    line.classList.toggle('waiting', Boolean(problem));
    const sorry = problem && ((getSync().account && ACCOUNT_PROBLEMS[problem]) || PROBLEMS[problem] || 'Sync isn’t working right now. Your changes are saved here.');
    line.textContent = problem ? `${sorry}${at && problem !== 'signin' ? ` Last synced ${ago(at)}.` : ''}` : busy && !at ? 'Syncing…' : at ? `In sync ⋅ last synced ${ago(at)}` : busy ? 'Syncing…' : 'Sync is on.';
  };
  paint();
  const unwatch = onSyncStatus(paint);
  const clock = setInterval(() => { if (line.isConnected) paint(); else { clearInterval(clock); unwatch(); } }, 15000);

  return { line, problem: first };
}

function on(draw) {
  const { code } = getSync();
  const { line } = stateLine(draw);
  const link = joinLink(code);
  const invited = invitation();
  return [
    line,
    invited && invited !== code && h('p.small', 'The link you opened is for a different synced library. To join that one, turn off sync here first.'),
    h('div.row',
      h('button.btn-ghost', { type: 'button', onclick: async () => { await syncNow(); if (!syncStatus().problem) toast('Your library is in sync'); } }, 'Sync now'),
      h('button.btn-ghost', { type: 'button', onclick: () => {
        turnOff(); toast('Sync is off on this device. Your library is still here.'); draw();
      } }, 'Turn off on this device')),
    h('details.more-details', { open: showDevices, ontoggle: (e) => { showDevices = e.target.open; } }, h('summary', 'Add another device'),
      h('div.sync-add',
        link && qrSvg(link, 'QR code that opens Kinora on another device with this sync code'),
        h('div',
          h('p.muted', link && h('span.sync-scan', 'Scan this with the other device’s camera, or do it by hand. '), 'Open Kinora there, go to Settings, choose “I have a code” and enter:'),
          h('p.sync-code', showCode(code)),
          h('div.row',
            h('button.btn-ghost.small', { type: 'button', onclick: () => copy(showCode(code), 'Code copied') }, 'Copy code'),
            link && h('button.btn-ghost.small', { type: 'button', onclick: () => copy(link, 'Link copied') }, 'Copy link')))),
      h('p.muted.small', 'Save the code: it brings your library back if a browser loses its data. Keep it private, since anyone who has it can see and change this library.',
        window.isSecureContext ? '' : ' This site’s connection isn’t encrypted yet, so avoid syncing private notes on public Wi-Fi.'),
      h('div.setting',
        h('div', h('div.setting-label', 'Delete the synced copy'), h('div.muted.small', 'Removes it from Kinora’s server and stops sync everywhere. Each device keeps its own library.')),
        h('button.btn-ghost.danger', { type: 'button', onclick: async () => {
          if (!confirm('Delete the synced copy and stop syncing on all your devices? Each device keeps its own library.')) return;
          try { await deleteCopy(); toast('Synced copy deleted'); draw(); } catch (err) { toast(err.kind === 'offline' ? 'Can’t reach Kinora’s server. Nothing was deleted.' : why(err)); }
        } }, 'Delete'))),
  ];
}

function ago(at) {
  const min = Math.floor((Date.now() - at) / 60000);
  const day = new Date(at).toDateString() === new Date().toDateString() ? '' : `${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} `;
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : day ? `on ${day}at ${new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : `at ${new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); } catch {
    // Without https there's no clipboard API; the old way still works.
    const t = h('textarea', { value: text, readOnly: true, style: { position: 'fixed', opacity: '0' } });
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) { toast('Couldn’t copy. Select the code instead.'); return; }
  }
  toast(done);
}
