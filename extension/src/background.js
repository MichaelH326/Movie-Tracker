// Follows what's playing in each tab: works out what it is, asks, and keeps the library up to date.
//
// One record per tab, in session storage, because Chrome puts this script to sleep between messages. Its phase:
//   new      a long video loaded or started; nothing has been asked yet
//   asking   the card asks what it is, with a guess or without
//   tracking they said what it is (now, or an earlier time): the library follows along
//   off      they said it's not a film or show, or not to track it
import { readClues, isPublic, cleanLink } from './clues.js';
import { timeToLook, timeToAskBlind, atTheEnd, reallyWatched, stoppedAt, newEpisodes, toRemind } from './rules.js';
import { kinora, kinoraOpened, listen, SITE } from './kinora.js';
import { prefs } from './prefs.js';
import { norm } from '../../web/js/match.js';

const MIND_CHANGE = 60 * 1000;  // that long after asking, a better name on the page still changes the guess
const SAVE_EVERY = 3 * 60 * 1000;
const SETTLED = 5;              // seconds: by then a site has jumped to where it thinks they were
const FROM_THE_START = 10 * 60; // after that long from an earlier place, that's where they are now
const PLAYED = 30;              // seconds of real playing before tracking something without asking
const NEWS_EVERY = 6 * 60;      // minutes between looks for new episodes
const EVENING = [17, 22];       // hours in which to remind someone of what they haven't finished
const REMEMBER = 400;           // videos
const CALM = ['done', 'finish']; // cards that wait until they leave full screen

listen();

// ---------- what's remembered ----------

const session = { get: async (k) => (await chrome.storage.session.get(k))[k], set: (k, v) => chrome.storage.session.set({ [k]: v }), del: (k) => chrome.storage.session.remove(k) };
const local = { get: async (k, or) => (await chrome.storage.local.get(k))[k] ?? or, set: (k, v) => chrome.storage.local.set({ [k]: v }) };
const tabKey = (id) => `tab:${id}`;
const heldKey = (id) => `held:${id}`; // a video that's over, whose card is still to be seen; see hold()
/** Changes something kept, one change at a time: two tabs doing so at once would undo each other's. */
let changing = Promise.resolve();
function update(k, or, fn) {
  const done = changing.then(async () => local.set(k, fn(await local.get(k, or))));
  changing = done.catch(() => {});
  return done;
}
/** Adds to a list kept by name, dropping the oldest. */
const remember = (list, key, value) => update(list, {}, ({ [key]: _old, ...rest }) => Object.fromEntries([...Object.entries(rest), [key, value]].slice(-REMEMBER)));
const showKey = (w) => `${w.host}|${norm(w.clues.names[0]?.text)}`;

/** One thing at a time per tab, in order: a slow answer mustn't overwrite a newer one. */
const lines = new Map();
function inLine(tabId, fn) {
  const next = (lines.get(tabId) || Promise.resolve()).then(fn).catch((err) => console.warn('Kinora:', err));
  lines.set(tabId, next);
  next.then(() => { if (lines.get(tabId) === next) lines.delete(tabId); });
  return next;
}

// ---------- following a video ----------

const close = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.03;
/** The same video as before, or the next one in the same tab? */
const same = (w, m, page, clues) => w && w.key === page.key && close(w.of, m.of)
  && !(w.at / w.of > 0.9 && m.at / m.of < 0.1) // from the end back to the start: the next episode, or once more
  && !(w.clues.e && clues.e && (w.clues.e !== clues.e || w.clues.s !== clues.s));

async function readAround(tabId, frameId, page) {
  if (!frameId) return page;
  const outer = await chrome.tabs.sendMessage(tabId, { type: 'read-page' }, { frameId: 0 }).catch(() => null);
  if (!outer) return page;
  // The player is in a frame: the page around it usually has the name, the player itself the episode.
  return { ...outer, player: [...page.player, ...outer.player], labels: [...page.labels, ...outer.labels], media: page.media.title ? page.media : outer.media, ld: [...outer.ld, ...page.ld], h1: outer.h1 || page.h1, title: outer.title || page.title };
}

async function onWatch(tabId, frameId, m) {
  let w = await session.get(tabKey(tabId));
  // Leaving: the page around a player may already be gone, so there's nothing left to read.
  // And Chrome may already count the page itself as another frame.
  if (m.state === 'left' && w?.phase && (w.frameId === frameId || (w.key === m.page.key && close(w.of, m.of)))) {
    await hold(tabId, w);
    await progress(tabId, { ...w, at: m.at, played: w.played + m.played, state: 'left' });
    await showHeld(tabId);
    return;
  }
  const page = await readAround(tabId, frameId, m.page);
  const clues = readClues(page);
  if (!same(w, m, page, clues)) {
    // One that has only loaded doesn't take over from one that's playing elsewhere on the page.
    if (m.state === 'loaded' && w?.state === 'playing' && w.frameId !== frameId && Date.now() - w.heardAt < 25000) return;
    if (w) await hold(tabId, w);
    if (w) await progress(tabId, { ...w, state: 'left' });
    if (m.state !== 'playing' && m.state !== 'loaded') return;
    const before = w?.phase === 'tracking' ? { media: w.media, s: w.s, e: w.e, host: w.host, of: w.of } : w?.before;
    w = { key: page.key, href: page.href, host: page.host, frameId, of: m.of, played: 0, phase: 'new', clues, before };
    await chrome.tabs.sendMessage(tabId, { type: 'close-card' }).catch(() => {});
    await showHeld(tabId);
    await recognize(w);
  }
  const better = clues.names[0]?.text && clues.names[0].text !== w.clues.names[0]?.text;
  if (w.phase !== 'tracking' && (better || clues.e > 0)) w.clues = clues;
  w.at = m.at; w.state = m.state; w.frameId = frameId; w.played += m.played; w.here = (w.here || 0) + m.played; w.heard = (w.heard || 0) + 1; w.heardAt = Date.now();
  if (w.phase === 'tracking' && !w.lookedBack && w.here >= SETTLED && !w.done && await lookBack(w)) await card(tabId, w, 'resume');
  if (w.from && (w.at > w.from || w.here > w.fromHere + FROM_THE_START)) w.from = 0;
  const set = await prefs();
  if (w.phase === 'new' && timeToLook(w, set)) await ask(tabId, w, set);
  else if (w.phase === 'asking' && better && w.clues.names[0].text !== w.asked && (!w.guess || Date.now() - w.askedAt < MIND_CHANGE)) await guessAgain(tabId, w);
  // Not answered while it played (or it filled the screen): once more when they pause or it ends.
  else if (w.phase === 'asking' && m.state !== 'playing' && !w.askedAgain && w.played > 5 * 60) { w.askedAgain = true; await card(tabId, w, 'ask'); }
  await progress(tabId, w);
}

/** Answers from before: this video, this show on this site, or a site or video they don't want to be asked about. */
async function recognize(w) {
  if ((await local.get('sitesOff', [])).includes(w.host)) { w.phase = 'off'; w.siteOff = true; return; }
  const known = (await local.get('videos', {}))[w.key];
  if (known && close(known.of, w.of) && !(known.e && w.clues.e && known.e !== w.clues.e)) {
    if (known.off) { w.phase = 'off'; return; }
    // Some sites play every episode at one address. They've finished the one from last time, so this is probably the next.
    if (known.done && known.e && !w.clues.e) { w.before = { media: known.media, s: known.s, e: known.e, host: w.host, of: w.of }; return; }
    Object.assign(w, { phase: 'tracking', media: known.media, s: known.s, e: known.e, played: known.played || 0, said: known.said, vouched: known.vouched, done: false, known: true });
    return;
  }
  const show = w.clues.e && w.clues.names[0] && (await local.get('shows', {}))[showKey(w)];
  if (show) Object.assign(w, { phase: 'tracking', media: show, s: w.clues.s, e: w.clues.e, known: true });
}

/** Did they get further another time? Then that place is kept, and offered, instead of being written over. */
async function lookBack(w) {
  const resume = await kinora('resume', { id: w.media.id }).catch(() => undefined);
  if (resume === undefined) return 0; // no answer: asked again with the next report
  w.lookedBack = true;
  w.fromHere = w.here || 0;
  return w.from = stoppedAt(resume, w);
}

async function guess(w) {
  const found = await kinora('identify', { clues: w.clues, minutes: w.of / 60, video: await videoHash(w) });
  w.guess = found.media;
  w.options = found.options;
  w.sure = found.sure;
  w.others = found.others;
  w.s = w.clues.e ? w.clues.s : found.at?.s || found.next?.s || 1;
  w.e = w.clues.e || found.at?.e || found.next?.e || 1;
}
// ---------- what others said a video is ----------

/** The video's address, as a hash: the same for everyone, and no way back to the address. '' when that stays private. */
async function videoHash(w) {
  if (!isPublic(w.key) || !(await prefs()).share) return '';
  return sha256(`kinora-video:${w.key}`);
}
const sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** Another number for every video, so that nobody can tell which ones are the same person's. */
async function viewer(video) {
  const id = await local.get('viewer', '') || crypto.randomUUID().replaceAll('-', '');
  await local.set('viewer', id);
  return (await sha256(`${id}:${video}`)).slice(0, 32);
}
/** Tells Kinora what this video is, for the next person who has it. Only what they said themselves, and then watched. */
async function vouch(w) {
  const video = await videoHash(w);
  if (!video || !/^(movie:Q|tv:tvm)\d+$/.test(w.media.id)) return;
  await kinora('watched', { action: 'confirm', video, viewer: await viewer(video), title: w.media.id, of: Math.round(w.of), s: w.s || 0, e: w.e || 0 }, { quiet: true });
  w.vouched = video;
}
async function unvouch(w) {
  if (!w.vouched) return;
  await kinora('watched', { action: 'withdraw', video: w.vouched, viewer: await viewer(w.vouched) }, { quiet: true }).catch(() => {});
  w.vouched = '';
}

/** The page has another name for it now. A guess is only replaced by another one. */
async function guessAgain(tabId, w) {
  const { guess: old, options, s, e, sure, others } = w;
  w.asked = w.clues.names[0].text;
  await guess(w).catch(() => {});
  if (w.guess && w.guess.id !== old?.id) await card(tabId, w, 'ask');
  else if (old) Object.assign(w, { guess: old, options, s, e, sure, others });
}
async function ask(tabId, w, set) {
  if (!w.looked || (w.clues.names[0]?.text || '') !== w.asked) {
    w.looked = true;
    w.asked = w.clues.names[0]?.text || '';
    // Without an answer from Kinora they can still say what it is; the search on the card then says what's wrong.
    await guess(w).catch((err) => console.warn('Kinora:', err));
    // One episode ran into the next, and the page doesn't say what it is: most likely the same show.
    const b = w.before;
    if (b?.media.type === 'tv' && b.host === w.host && b.of / w.of > 0.6 && b.of / w.of < 1.6 && !w.clues.e && (!w.guess || w.guess.id === b.media.id)) {
      const next = await kinora('after', { media: b.media, s: b.s, e: b.e }).catch(() => null);
      Object.assign(w, { guess: b.media, s: next?.s || b.s, e: next?.e || b.e + 1 });
    }
  }
  // Nothing to ask, if they'd rather not be. But a page they only look at isn't something they watch.
  if (w.guess && w.sure && set.auto) {
    if (w.played >= PLAYED) await answers.yes(tabId, w, { media: w.guess, s: w.guess.type === 'tv' ? w.s : 0, e: w.guess.type === 'tv' ? w.e : 0, auto: true });
    return;
  }
  if (!w.guess && !timeToAskBlind(w, set)) return;
  w.phase = 'asking';
  w.askedAt = Date.now();
  await card(tabId, w, 'ask');
}

// ---------- keeping the library up to date ----------

const where = (w, finished) => ({ media: w.media, s: w.s || 0, e: w.e || 0, at: w.from || w.at || 0, of: w.of, finished });

/** Saves w, and what it means for the library if it's time for that. */
async function progress(tabId, w) {
  if (w.phase === 'tracking' && w.said && !w.vouched && reallyWatched(w)) await vouch(w).catch(() => {}); // next time, then
  if (w.phase === 'tracking' && !w.done && (w.lookedBack || w.here >= SETTLED)) {
    const ending = atTheEnd(w);
    const settled = w.state !== 'playing' && w.state !== w.savedState;
    if (ending && reallyWatched(w)) {
      const res = await save(where(w, true), w.href);
      w.done = true;
      w.undo = undoOf(w, res);
      askRating(w, res);
      if (w.media.type === 'tv') lookForNews().catch(() => {});
      if (w.state !== 'left') await card(tabId, w, 'done');
    } else if (ending && !w.finishAsked && w.state !== 'left') {
      w.finishAsked = true;
      await card(tabId, w, 'finish');
    } else if ((w.at > 60 || w.played > 60) && (!w.savedAt || Date.now() - w.savedAt > SAVE_EVERY || (settled && Date.now() - w.savedAt > 20000))) {
      await save(where(w, false), w.href);
      w.savedAt = Date.now();
      w.savedState = w.state;
    }
    if (w.savedAt === undefined || w.done || settled || Date.now() - (w.keptAt || 0) > 60000) {
      w.keptAt = Date.now();
      await remember('videos', w.key, { of: w.of, media: w.media, s: w.s, e: w.e, played: w.done ? 0 : w.played, href: w.done ? '' : w.href, done: w.done, said: w.said, vouched: w.vouched });
    }
  }
  if (w.state === 'left') await session.del(tabKey(tabId)); else await session.set(tabKey(tabId), w);
  await badge(tabId, w.state === 'left' ? null : w);
}

/** What Undo needs. Without an answer from Kinora nothing was changed there yet, so there's only a save to call off. */
const undoOf = (w, res) => (res ? { id: w.media.id, before: res.before ?? null } : { id: w.media.id, waiting: true });
async function takeBack({ id, before, waiting }) {
  if (waiting) await update('waiting', [], (list) => list.filter((x) => x.media.id !== id));
  else await kinora('undo', { id, before });
}

/** A film just finished, or a show's last episode, can be rated right on the card, unless it has a rating already. */
function askRating(w, res) { w.rate = res?.entry?.status === 'completed' && !res.entry.score ? res.scores : ''; }

/** Into the library. What can't be saved now (no connection, say) waits for the next time something can. */
async function save(watched, href) {
  const now = { ...watched, link: (await prefs()).links ? cleanLink(href) : '', now: Date.now() };
  try {
    await flush(); // what's older goes first
    return await kinora('track', now);
  } catch (err) {
    console.warn('Kinora:', err);
    await update('waiting', [], (list) => [...list.filter((x) => x.finished || x.media.id !== now.media.id), now].slice(-50));
    return null;
  }
}
let flushing = null;
const flush = () => (flushing ||= sendWaiting().finally(() => { flushing = null; }));
async function sendWaiting() {
  for (;;) {
    const [next] = await local.get('waiting', []);
    if (!next) return;
    try { await kinora('track', next); } catch { return; }
    // Taken off by its time, since another tab may have added to the list meanwhile.
    await update('waiting', [], (list) => list.filter((x) => x.now !== next.now || x.media.id !== next.media.id));
  }
}

// ---------- the card and the toolbar button ----------

async function card(tabId, w, kind) {
  w.card = kind;
  if (CALM.includes(kind) && !w.out) await letGo(tabId); // this one is newer
  await session.set(w.out ? heldKey(tabId) : tabKey(tabId), w); // the card asks for it as soon as it opens
  if (await show(tabId, w) === 'later') { w.late = true; await session.set(tabKey(tabId), w); }
  chrome.runtime.sendMessage({ type: 'card-changed', tabId }).catch(() => {}); // it was open already, or the popup is
}
/** On the page, or inside the player's own frame when that fills the screen. 'later': it waits until nothing does. */
async function show(tabId, w) {
  for (const frameId of new Set([0, w.frameId])) {
    const shown = await chrome.tabs.sendMessage(tabId, { type: 'open-card', calm: CALM.includes(w.card) }, { frameId }).catch(() => false);
    if (shown) return shown;
  }
  return false;
}
/**
 * What's said at the end waits until they leave full screen. By then the next episode may be playing, or the video gone
 * with its page, so what the card is about is kept apart until it has been seen.
 */
async function hold(tabId, w) {
  if (!w.late || !CALM.includes(w.card)) return;
  await session.set(heldKey(tabId), { ...w, clues: undefined });
  await local.set('held', Date.now()); // for a page that opens in its place
}
async function letGo(tabId) {
  if (!await session.get(heldKey(tabId))) return;
  await session.del(heldKey(tabId));
  await local.set('held', 0);
}
/** out: it's on screen now, so what's pressed on the card is about this one. */
async function showHeld(tabId) {
  const held = await session.get(heldKey(tabId));
  if (!held) return false;
  held.out = true; // first, since the card asks what it's about as soon as it opens
  await session.set(heldKey(tabId), held);
  if (await show(tabId, held) === true) {
    chrome.runtime.sendMessage({ type: 'card-changed', tabId }).catch(() => {});
    return true;
  }
  held.out = false;
  await session.set(heldKey(tabId), held);
  return false;
}
/** They went into full screen or left it, or opened another page: the card that belongs there. */
async function onScreen(tabId) {
  if (await showHeld(tabId)) return;
  const w = await session.get(tabKey(tabId));
  if (w?.card && await show(tabId, w) === 'later' && !w.late) { w.late = true; await session.set(tabKey(tabId), w); }
}
/** What the card on the page is about. The popup is always about what's playing. */
async function subject(tabId, onPage) {
  const held = onPage && await session.get(heldKey(tabId));
  return held?.out ? held : session.get(tabKey(tabId));
}
async function badge(tabId, w) {
  const text = w?.phase === 'asking' ? '?' : w?.phase === 'tracking' ? '●' : null; // null: back to the count of new episodes
  await chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  if (text) await chrome.action.setBadgeBackgroundColor({ tabId, color: '#ef476f' }).catch(() => {});
}
const view = async (w) => ({ ...(w || {}), clues: undefined, words: w?.clues?.names[0]?.text || '', site: SITE, theme: await local.get('theme', 'dark'), synced: await local.get('synced', null) });

/** What was pressed on the card, or in the popup, which shows the same questions. */
const answers = {
  /** "Yes", or a title picked from the list. */
  async yes(tabId, w, { media, s = 0, e = 0, auto = false }) {
    Object.assign(w, { phase: 'tracking', media, s, e, auto, said: !auto, guess: null, done: false, finishAsked: false, savedAt: undefined });
    if (media.type === 'tv' && w.clues.names[0]) await remember('shows', showKey(w), media);
    await lookBack(w);
    const res = await save(where(w, false), w.href);
    w.savedAt = Date.now();
    w.undo = { ...undoOf(w, res), start: true };
    w.waits = !res;
    w.turnedOn = res?.turnedOn;
    await remember('videos', w.key, { of: w.of, media, s, e, played: w.played, href: w.href, said: w.said });
    await card(tabId, w, w.from ? 'resume' : 'tracking');
  },
  /** On to where they stopped another time. */
  async jump(tabId, w) {
    if (w.from) await chrome.tabs.sendMessage(tabId, { type: 'seek', to: w.from, of: w.of }, { frameId: w.frameId }).catch(() => {});
    w.card = '';
  },
  /** Or from the start again, which is then the place to remember. */
  async restart(tabId, w) { w.from = 0; w.card = ''; w.savedAt = 0; },
  async no(tabId, w) { await unvouch(w); w.phase = 'off'; w.card = ''; await remember('videos', w.key, { of: w.of, off: true }); },
  async never(tabId, w) {
    w.phase = 'off'; w.siteOff = true; w.card = '';
    await update('sitesOff', [], (list) => [...new Set([...list, w.host])]);
  },
  async again(tabId, w) {
    await update('sitesOff', [], (list) => list.filter((x) => x !== w.host));
    await update('videos', {}, ({ [w.key]: _off, ...rest }) => rest);
    Object.assign(w, { phase: 'asking', siteOff: false });
    await guess(w).catch(() => {});
    w.card = 'ask';
  },
  /** It's something else after all: ask, without the wrong guess. */
  async change(tabId, w) {
    if (w.undo?.start) await takeBack(w.undo); // the wrong title doesn't stay behind in the library
    w.undo = null;
    await unvouch(w);
    Object.assign(w, { phase: 'asking', guess: null, card: 'ask', done: false, said: false });
  },
  async finished(tabId, w) {
    const res = await save(where(w, true), w.href);
    w.done = true;
    w.undo = undoOf(w, res);
    askRating(w, res);
    await card(tabId, w, 'done');
  },
  async undo(tabId, w) {
    if (!w.undo) return;
    await takeBack(w.undo);
    w.rate = '';
    if (w.undo.start) await answers.no(tabId, w); // "Tracking" was a mistake. After "Watched", it stays as it was before.
    w.undo = null;
    w.card = '';
  },
  async rate(tabId, w, { score }) { await kinora('rate', { id: w.media.id, score }); w.rate = ''; w.rated = score; },
  /** card: the one whose time was up. If another question took its place just then, that one stays. */
  async shut(tabId, w, { card: over }) { if (over && over !== w.card) await show(tabId, w); else w.card = ''; },
};

const fromUs = (sender) => sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''));

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const answer = (promise) => { Promise.resolve(promise).then((out) => reply({ out }), (err) => reply({ error: err.message })); return true; };
  if (m.type === 'watch' && sender.tab) { inLine(sender.tab.id, () => onWatch(sender.tab.id, sender.frameId, m)); return false; }
  if (m.type === 'screen' && sender.tab) { inLine(sender.tab.id, () => onScreen(sender.tab.id)); return false; }
  if (m.type === 'kinora-open' && sender.tab) { kinoraOpened(sender.tab.id); flushSoon(); return false; }
  if (m.type === 'open' && typeof m.path === 'string' && m.path.startsWith('/')) { openSite(m.path, sender.tab); return false; }
  if (!fromUs(sender)) return false;
  const tabId = m.tabId ?? sender.tab?.id;
  if (m.type === 'state') return answer(subject(tabId, !m.tabId).then(view));
  if (m.type === 'kinora') return answer(m.does === 'library' ? library(m.args) : kinora(m.does, m.args));
  if (m.type === 'answer' && Object.hasOwn(answers, m.answer)) {
    let failed = null;
    const onPage = !m.tabId; // the popup says which tab it means
    return answer(inLine(tabId, async () => {
      const w = await subject(tabId, onPage);
      if (!w) return;
      try { await answers[m.answer](tabId, w, m); } catch (err) { failed = err; }
      if (w.out) {
        if (w.card) { await session.set(heldKey(tabId), w); return; }
        await letGo(tabId);
        const now = await session.get(tabKey(tabId));
        if (now?.card) await show(tabId, now); // a question about the next one had to wait for this
        return;
      }
      await session.set(tabKey(tabId), w);
      await badge(tabId, w);
    }).then(async () => {
      if (failed) throw failed;
      const w = await subject(tabId, onPage);
      if (!w?.card) await chrome.tabs.sendMessage(tabId, { type: 'close-card' }).catch(() => {});
      return view(w);
    }));
  }
  return false;
});
const flushSoon = () => flush().catch(() => {});

// A closed tab can't say goodbye, or not always: what it last told us counts.
chrome.tabs.onRemoved.addListener((tabId) => inLine(tabId, async () => {
  const w = await session.get(tabKey(tabId));
  await letGo(tabId);
  if (w) await progress(tabId, { ...w, state: 'left' });
}));

// ---------- new episodes ----------

/** Counts them on the toolbar button, until the popup has been open. refresh: with news from the catalog. */
async function lookForNews(refresh = false) {
  await handOver().catch(() => {});
  const shows = await kinora('news', { refresh }, { quiet: true });
  await update('news', {}, (before) => newEpisodes(before, shows));
  await countNews();
}
async function countNews() {
  const n = Object.values(await local.get('news', {})).filter((x) => x.isNew && !x.told).length;
  await chrome.action.setBadgeBackgroundColor({ color: '#ef476f' });
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
  await chrome.action.setTitle({ title: n ? `Kinora: ${n === 1 ? 'a show you watch has a new episode' : `${n} shows you watch have new episodes`}` : 'Kinora' });
}
/** Once, after the update that keeps links in the library: the ones known from before. */
async function handOver() {
  if (await local.get('handedOver', false) || !(await prefs()).links) return;
  const known = Object.values(await local.get('videos', {})).filter((v) => v.media && v.href).map((v) => [v.media.id, cleanLink(v.href)]).filter(([, href]) => href);
  if (known.length) await kinora('links', { links: Object.fromEntries(known) }, { quiet: true });
  await local.set('handedOver', true);
}
/** For the popup: their library, with shows that have a new episode first. Looking at it is being told. */
async function library(args) {
  await flush();
  await kinora('library', args); // opens Kinora properly, if need be
  await lookForNews().catch(() => {});
  await update('news', {}, (all) => Object.fromEntries(Object.entries(all).map(([id, x]) => [id, { ...x, told: x.isNew }])));
  await countNews();
  const fresh = Object.entries(await local.get('news', {})).filter(([, x]) => x.isNew).map(([id]) => id);
  return { ...await kinora('library', { ...args, first: fresh }), fresh };
}

// ---------- a reminder to finish something ----------

/** At most one a day, in the evening, when there's time to watch. */
async function remind(now = new Date()) {
  const set = await prefs();
  const day = now.toDateString();
  if (!set.remind || now.getHours() < EVENING[0] || now.getHours() >= EVENING[1] || await local.get('remindedOn', '') === day) return;
  const list = await kinora('unfinished', { days: set.remindDays }, { quiet: true });
  await local.set('remindedOn', day); // looked, so that's it for today
  const one = toRemind(list, await local.get('reminded', {}), set.remindDays, now.getTime());
  if (!one) return;
  await update('reminded', {}, (all) => ({ ...all, [one.id]: { since: one.since, at: now.getTime(), n: (all[one.id]?.since === one.since ? all[one.id].n : 0) + 1 } }));
  await local.set('reminder', one);
  await chrome.notifications.create('finish', { type: 'basic', iconUrl: 'icons/icon-128.png', title: `Finish ${one.title}?`, message: one.left || 'You started it and haven’t finished yet.', buttons: [{ title: 'Continue' }, { title: 'Not now' }] });
}
async function goOn() {
  chrome.notifications.clear('finish');
  const one = await local.get('reminder', null);
  if (one?.link) chrome.tabs.create({ url: one.link }); else if (one) openSite(`/title/${one.id}`);
}
chrome.notifications.onClicked.addListener((id) => { if (id === 'finish') goOn(); });
chrome.notifications.onButtonClicked.addListener((id, button) => { if (id === 'finish') { if (button === 0) goOn(); else chrome.notifications.clear(id); } });

const failed = (err) => console.warn('Kinora:', err);
const keepLooking = () => {
  chrome.alarms.create('news', { delayInMinutes: 1, periodInMinutes: NEWS_EVERY });
  chrome.alarms.create('remind', { delayInMinutes: 5, periodInMinutes: 30 });
};
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'news') lookForNews(true).catch(failed); else if (a.name === 'remind') remind().catch(failed); });
chrome.runtime.onStartup.addListener(() => { local.set('held', 0); keepLooking(); countNews(); });

// ---------- opening Kinora ----------

const openSite = (path, tab) => chrome.tabs.create({ url: `${SITE}/#${path}`, ...(tab ? { index: tab.index + 1 } : {}) });

chrome.runtime.onInstalled.addListener(({ reason }) => {
  keepLooking();
  chrome.contextMenus.create({ id: 'kinora-search', title: 'Search Kinora for “%s”', contexts: ['selection'] });
  if (reason === 'install') openSite('/'); // where they sign in, so that what's tracked reaches their other devices
});
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'kinora-search' && info.selectionText) openSite(`/search?q=${encodeURIComponent(info.selectionText.trim().slice(0, 100))}`);
});
