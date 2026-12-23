// Party polls: pick a few films, send the link, and see what everyone would watch. The poll lives on the Kinora server
// (web/api/poll.php, server/polls.mjs); this device only remembers which polls it has made or voted in.
import { serverBase, hasServer } from './api.js';
import { hostFetch } from './host.js';

export const MOST_FILMS = 20;
const KEY = 'kinora:polls';
const KEEP = 60 * 864e5; // as long as the server does

function load() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* starts afresh */ }
  return { voter: '', polls: [], ...saved };
}
function save(patch) {
  const next = { ...load(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* the poll still works, it just isn't listed */ }
  return next;
}
/** This device's own name in polls, so a vote can be changed later. Random, and it says nothing about anyone. */
function voter() {
  return load().voter || save({ voter: [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('') }).voter;
}
export const myPolls = () => load().polls.filter((p) => Date.now() - p.at < KEEP);
export const myKey = (code) => load().polls.find((p) => p.code === code)?.key || '';
const forget = (code) => save({ polls: load().polls.filter((p) => p.code !== code) });
function keep(poll, key = '') {
  const old = load().polls.find((p) => p.code === poll.code);
  save({ polls: [{ code: poll.code, name: poll.name, key: key || old?.key || '', at: old?.at || Date.now() }, ...myPolls().filter((p) => p.code !== poll.code)].slice(0, 30) });
}

const SAY = {
  unknown: 'This poll is gone. Polls are kept for 60 days, and whoever made one can delete it.',
  closed: 'This poll has ended.', full: 'This poll is full.', busy: 'Too many polls were made today. Try again tomorrow.',
};
async function ask(body) {
  if (!hasServer()) throw new Error('Polls need the Kinora website.');
  let res, out;
  try {
    res = await hostFetch(`${serverBase()}/api/poll`, { method: 'POST', body: JSON.stringify({ voter: voter(), ...body }), cache: 'no-store', signal: AbortSignal.timeout(20000) });
    out = await res.json();
  } catch {
    const err = new Error(navigator.onLine === false ? 'You’re offline. The poll will load once you’re connected.' : 'The poll didn’t answer. This usually passes in a moment.');
    err.unreachable = true;
    throw err;
  }
  if (!res.ok) {
    if (out?.error === 'unknown') forget(body.code);
    throw Object.assign(new Error(SAY[out?.error] || 'That didn’t work. Try again in a moment.'), { kind: out?.error });
  }
  return out;
}

export async function createPoll({ name, starts, films }) {
  const poll = await ask({ action: 'create', name, starts, films });
  keep(poll, poll.key);
  return poll;
}
export const getPoll = (code) => ask({ action: 'get', code });
export async function vote(code, picks) {
  const poll = await ask({ action: 'vote', code, picks });
  keep(poll);
  return poll;
}
export const addFilm = (code, film) => ask({ action: 'add', code, film });
export const setOpen = (code, open) => ask({ action: 'open', code, key: myKey(code), open });
export async function deletePoll(code) {
  await ask({ action: 'delete', code, key: myKey(code) });
  forget(code);
}

/** Most votes first; the order they were put in settles a tie. */
export const tally = (poll) => poll.films.map((id, i) => ({ id, i, n: poll.counts[i] }))
  .sort((a, b) => b.n - a.n || a.i - b.i);

/** The party in someone's calendar: Google's own page, filled in, or a file that any other calendar opens. */
export function calendars(poll, url) {
  const at = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, ''), start = Date.parse(poll.starts);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: poll.name, dates: `${at(start)}/${at(start + 3 * 36e5)}`, details: url });
  return { google: `https://calendar.google.com/calendar/render?${q}`, file: `${serverBase()}/api/calendar/${poll.code}` };
}
