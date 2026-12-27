// Local-first state: library entries, settings and activity, persisted to localStorage.
// Shared by the web app, the PWA and the browser extension (same origin inside the extension).

import { mergeFollows } from './merge.js';

const KEY = 'kinora:v1';
const LEGACY_KEY = 'reeltrack:v1'; // the app's earlier name; read once, then saved under KEY

export const STATUSES = {
  watching:  { label: 'Watching',      movieLabel: 'Watching',      color: 'var(--st-watching)' },
  planning:  { label: 'Plan to watch', movieLabel: 'Plan to watch', color: 'var(--st-planning)' },
  completed: { label: 'Completed',     movieLabel: 'Watched',       color: 'var(--st-completed)' },
  paused:    { label: 'On hold',       movieLabel: 'On hold',       color: 'var(--st-paused)' },
  dropped:   { label: 'Dropped',       movieLabel: 'Dropped',       color: 'var(--st-dropped)' },
};
export const STATUS_ORDER = ['watching', 'planning', 'completed', 'paused', 'dropped'];

export function statusLabel(status, type) {
  const s = STATUSES[status];
  if (!s) return '';
  return type === 'movie' ? s.movieLabel : s.label;
}

const DEFAULT_SETTINGS = {
  showsEnabled: false,     // movies only until the user turns shows on
  scoreFormat: 'point10',  // point10 | point10d | point100 | star5
  catalog: 'auto',        // auto | kinora | tmdb | demo
  serverUrl: '',          // Kinora server; empty = same origin (or localhost:8787 inside the extension)
  tmdbKey: '',
  theme: 'dark',          // auto (as the device) | dark | light
  libraryView: 'grid',     // grid | rows
  follows: [],             // people whose new films show on Home: { id, name, photo, at }
};

// About this browser rather than the library, so it's never exported or restored.
const DEFAULT_DEVICE = {
  welcomeClosed: false,
  backupAt: 0,        // when a backup was last downloaded here
  backupNoteAt: 0,    // when the backup note on Home was last put off
  httpCopy: null,     // the library that came from the http address, as merge.js's baseOf() describes it (move.js)
  syncEnded: false,   // the synced copy was deleted from another device ('account': with its account), and Settings should say so
  lastAccount: '',    // the account this library was last synced with (account.js)
  reminders: false,   // the iPhone app reminds of planned films on the day they come out (phone.js)
  caughtUp: '',       // the day the catalog's news about this library was last fetched (main.js)
  loginSeen: false,   // the sign-in page has been shown to this new visitor
  tryAccounts: false, // opened with ?accounts=on, before accounts are open to everyone
};
// Preferences that belong to the library and travel with it when syncing. The rest are about this device.
const SYNCED_PREFS = ['showsEnabled', 'scoreFormat', 'follows'];
// An account is one person's, so how they like Kinora to look goes along too. Not the TMDB key, which is a secret.
const ACCOUNT_PREFS = [...SYNCED_PREFS, 'theme', 'libraryView'];
const prefsFor = (sync) => (sync?.account ? ACCOUNT_PREFS : SYNCED_PREFS);

const VALID = { scoreFormat: ['point10', 'point10d', 'point100', 'star5'], theme: ['auto', 'dark', 'light'], libraryView: ['grid', 'rows'], catalog: ['auto', 'kinora', 'tmdb', 'demo'] };
/** Settings from storage, a file or another device. A value this version doesn't know becomes the usual one, instead of breaking the pages that use it. */
function usableSettings(saved) {
  const s = { ...DEFAULT_SETTINGS, ...(saved && typeof saved === 'object' ? saved : {}) };
  if (s.catalog === 'reeltrack') s.catalog = 'kinora';
  for (const [key, values] of Object.entries(VALID)) if (!values.includes(s[key])) s[key] = DEFAULT_SETTINGS[key];
  s.follows = mergeFollows([], s.follows);
  return s;
}

/** Whether a saved title is whole enough to show. */
const usableEntry = ([id, e]) => id !== '__proto__' && e?.id === id && Object.hasOwn(STATUSES, e.status) && typeof e.media?.title === 'string' && e.media.id === id;

const isDay = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d));
const count = (n, most = 1e5) => Math.min(most, Math.max(0, Math.round(Number(n)) || 0));
/** The titles from storage, a file or another device that can be shown, with anything unreadable in them back to empty: one bad date or rating would otherwise stop a whole page. */
export function usableEntries(saved) {
  return Object.fromEntries(Object.entries(saved && typeof saved === 'object' ? saved : {}).filter(usableEntry).map(([id, e]) => {
    const fixed = { score: count(e.score, 100), progress: count(e.progress), rewatches: count(e.rewatches), startedAt: isDay(e.startedAt) ? e.startedAt : '', finishedAt: isDay(e.finishedAt) ? e.finishedAt : '', notes: typeof e.notes === 'string' ? e.notes : '' };
    // Only what's there and wrong: an entry that's fine stays exactly as it is, so sync sees no change in it.
    for (const k of Object.keys(fixed)) if (e[k] === undefined || e[k] === fixed[k]) delete fixed[k];
    const wrong = ['genres', 'perSeason', 'ahead'].filter((k) => e.media[k] !== undefined && !Array.isArray(e.media[k]));
    const media = wrong.length ? { ...e.media, ...Object.fromEntries(wrong.map((k) => [k, []])) } : e.media;
    const whole = Object.keys(fixed).length || media !== e.media ? { ...e, ...fixed, media } : e;
    if (whole.link === undefined || isLink(whole.link)) return [id, whole];
    const { link: _bad, ...rest } = whole;
    return [id, rest];
  }));
}

/** Where a title is being watched: a page on the web, and nothing else a file or another device might have there. */
export const isLink = (url) => typeof url === 'string' && url.length <= 1000 && /^https?:\/\/[^\s/]/i.test(url);

let damaged = false;
/** Whether the saved library couldn't be read when the app opened. The unreadable copy is then still there (damagedCopy). */
export const libraryDamaged = () => damaged;
export const damagedCopy = () => { try { return localStorage.getItem(`${KEY}:damaged`); } catch { return null; } };

function load() {
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      return {
        entries: usableEntries(data.entries),
        activity: Array.isArray(data.activity) ? data.activity : [],
        settings: usableSettings(data.settings),
        device: { ...DEFAULT_DEVICE, ...(data.device || {}) },
        // Kept in the same value as the library: what was last synced and the library it describes can't come apart.
        sync: data.sync || null,
      };
    }
  } catch (e) {
    console.warn('Kinora: could not read saved data', e);
    damaged = true;
    // The next save replaces it, so set the damaged copy aside: most of a library can be recovered from one.
    try { localStorage.setItem(`${KEY}:damaged`, localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY)); } catch { /* no room for a second copy */ }
  }
  return { entries: {}, activity: [], settings: { ...DEFAULT_SETTINGS }, device: { ...DEFAULT_DEVICE }, sync: null };
}

let state = load();
const listeners = new Set();

let batching = 0, dirty = false, unsaved = false;
/**
 * Browsers give a site a few megabytes and refuse to save beyond that. The change then stays on screen, and
 * `kinora:unsaved` has the app say so. `strict` throws instead, for callers that take the whole change back.
 */
function persist({ quiet = false, strict = false } = {}) {
  if (batching) { dirty = true; return; }
  unsaved = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    unsaved = false;
  } catch (err) {
    if (strict) throw err;
    console.warn('Kinora: could not save', err);
    window.dispatchEvent(new Event('kinora:unsaved'));
  }
  if (!quiet) listeners.forEach((fn) => fn(state));
}
/** Run many changes and write the library once at the end (imports of hundreds of titles). */
export function batch(fn) {
  batching++;
  try { return fn(); } finally { if (--batching === 0 && dirty) { dirty = false; persist(); } }
}

// Keep tabs / the extension popup in sync.
window.addEventListener('storage', (e) => {
  if (e.key === KEY) {
    state = load();
    listeners.forEach((fn) => fn(state));
  }
});

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const getSettings = () => state.settings;
export function updateSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  persist();
}

/** 'dark' or 'light': the theme to show, which can follow the device's own setting. */
export const themeNow = () => (state.settings.theme !== 'auto' ? state.settings.theme : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

/** The people being followed, the latest first. */
export const getFollows = () => state.settings.follows;
export const isFollowed = (id) => state.settings.follows.some((p) => p.id === id);
export function follow({ id, name, photo = '' }) {
  if (!isFollowed(id)) updateSettings({ follows: [{ id, name, photo, at: Date.now() }, ...state.settings.follows] });
}
export const unfollow = (id) => updateSettings({ follows: state.settings.follows.filter((p) => p.id !== id) });

export const getEntry = (id) => state.entries[id] || null;

/** All entries, filtered to movies unless shows are enabled. */
export function getEntries({ type } = {}) {
  const all = Object.values(state.entries);
  return all.filter((e) => {
    if (!state.settings.showsEnabled && e.media.type === 'tv') return false;
    if (type && e.media.type !== type) return false;
    return true;
  });
}

export function getActivity(limit = 30) {
  return state.activity
    .filter((a) => state.settings.showsEnabled || a.type !== 'tv')
    .slice(0, limit);
}

/** More of a show may be coming. The catalog has its status; a saved copy only keeps the answer. */
export const goesOn = (media) => (media.status ? media.status !== 'Ended' : Boolean(media.airing));

// Only the fields needed to render lists offline.
function snapshot(media) {
  const { id, tmdbId, type, title, year, poster, backdrop, genres, runtime, episodes, seasons, director } = media;
  const seasonsOf = perSeason(media);
  return { id, tmdbId, type, title, year, poster, backdrop, genres: genres || [], runtime: runtime || 0, episodes: episodes || 0, seasons: seasons || 0, director: director || '',
    ...(seasonsOf.length ? { perSeason: seasonsOf } : {}), ...(type === 'tv' && goesOn(media) ? { airing: true } : {}), ...(ahead(media).length ? { ahead: ahead(media) } : {}),
    ...(media.date > today() ? { date: media.date } : {}) }; // the day it comes out, while that's ahead
}

/** How many episodes each season has, when seasons count 1, 2, 3. A few shows number them by year: no list, then. */
const perSeason = ({ seasonList: list, perSeason: counted }) => (!list?.length ? counted || [] : list.every((x, i) => x.n === i + 1 && x.episodes > 0) ? list.map((x) => x.episodes) : []);
/** Progress is one number for the whole show. This says which episode that is: 11 of Breaking Bad is { s: 2, e: 4 }. */
export function episodeAt(media, n) {
  const list = perSeason(media);
  for (let s = 0; s < list.length; s++) {
    if (n <= list[s]) return { s: s + 1, e: n };
    n -= list[s];
  }
  return null;
}

/**
 * The catalog knows more than when a title was added: a poster, a new date, another season. Updates the saved copies
 * and says whether anything changed. It isn't something the person did, so the entry's own time stays, for sync.
 */
export function refreshMedia(list) {
  let changed = false;
  for (const media of list) {
    const entry = state.entries[media.id];
    if (!entry) continue;
    const known = Object.fromEntries(Object.entries(media).filter(([, v]) => v && !(Array.isArray(v) && !v.length)));
    if (media.ahead) known.ahead = media.ahead; // none is news as well
    // A show finished before its new season stays finished.
    if (entry.status === 'completed') { delete known.ahead; delete known.episodes; delete known.seasons; delete known.seasonList; delete known.perSeason; }
    const next = snapshot({ ...entry.media, ...known });
    if (JSON.stringify(next) === JSON.stringify(snapshot(entry.media))) continue;
    state.entries[media.id] = { ...entry, media: next };
    changed = true;
  }
  if (changed) persist();
  return changed;
}

function log(entry, text) {
  const { title, poster, genres, year } = entry.media;
  state.activity.unshift({ ts: Date.now(), id: entry.id, type: entry.media.type, title, poster, genres, year, text });
  state.activity.length = Math.min(state.activity.length, 300);
}

/** Today where the person is. toISOString() alone gives the UTC date, which is already tomorrow on a US evening. */
export function today(now = new Date()) {
  return new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
/** The day a title is sorted by: when you saw it or, without a date, when you added it. For order only, never shown as a date. */
export const seenDay = (e) => {
  const at = new Date(e.status === 'watching' ? e.updatedAt : e.createdAt); // in the middle of it: the last time you went on
  return e.finishedAt || (at.getTime() ? today(at) : '');
};
/** Can it be watched yet? Some films only have a year. */
export const isOut = (media, now = today()) => !(media.date > now || media.year > now.slice(0, 4));

/**
 * Create or update an entry. Handles the bookkeeping a tracker should do for you:
 * start/finish dates, auto-complete at the last episode, activity log lines.
 */
export function saveEntry(media, patch, { quiet = false, undated = false } = {}) {
  const prev = state.entries[media.id];
  const now = Date.now();
  const entry = {
    id: media.id,
    status: 'planning',
    score: 0,
    progress: 0,
    rewatches: 0,
    startedAt: '',
    finishedAt: '',
    notes: '',
    favorite: false,
    createdAt: now,
    ...prev,
    ...patch,
    media: snapshot({ ...(prev?.media || {}), ...media }),
    updatedAt: now,
  };

  const total = entry.media.type === 'tv' ? entry.media.episodes : 1;
  if (entry.media.type === 'tv' && total && entry.progress >= total && entry.status === 'watching') {
    entry.progress = total;
    if (!entry.media.airing) entry.status = 'completed'; // with more to come it stays on Watching, caught up
  }
  if (entry.status === 'completed') {
    if (entry.media.type === 'tv' && total) entry.progress = Math.max(entry.progress, episodesOut(entry.media));
    if (!entry.finishedAt && !undated && prev?.status !== 'completed') entry.finishedAt = today(); // seen before, day unknown: it stays unknown
  }
  // How far into it they are ({ at, of } in seconds, and s, e for a show; the browser extension keeps it). It's about
  // what's being watched now, so it goes once that's finished, by hand or not.
  if (entry.resume && (entry.status !== 'watching' && entry.status !== 'paused' || (prev && prev.progress !== entry.progress && !patch.resume))) delete entry.resume;
  // link: the page they're watching it on, kept by the extension too. A show keeps it from one episode to the next.
  if (entry.link && entry.status !== 'watching' && entry.status !== 'paused') delete entry.link;
  // A film starts and ends the same day, so moving that day moves both. Seeing it again keeps the first date.
  if (entry.media.type === 'movie' && prev?.startedAt && prev.startedAt === prev.finishedAt && entry.startedAt === prev.startedAt && entry.rewatches === prev.rewatches) entry.startedAt = entry.finishedAt;
  if ((entry.status === 'watching' || (entry.status === 'completed' && !undated)) && !entry.startedAt) {
    entry.startedAt = entry.status === 'completed' && entry.media.type === 'movie' ? entry.finishedAt : today();
  }

  // Activity line (imports stay quiet, or they'd flood the feed)
  const t = entry.media.type;
  if (quiet) { /* no activity line */ } else if (!prev) log(entry, `Added to ${statusLabel(entry.status, t)}`);
  else if (prev.status !== entry.status) log(entry, statusLabel(entry.status, t));
  else if ((entry.rewatches || 0) > (prev.rewatches || 0)) log(entry, 'Watched again');
  else if (t === 'tv' && prev.progress !== entry.progress && entry.status === 'watching') log(entry, `Watched episode ${entry.progress}`);
  else if (prev.score !== entry.score && entry.score) log(entry, `Rated ${formatScore(entry.score)}`);

  state.entries[media.id] = entry;
  persist();
  return entry;
}

export function removeEntry(id) {
  const e = state.entries[id];
  if (!e) return;
  delete state.entries[id];
  log(e, 'Removed from list');
  persist();
}

/**
 * Make a one-tap change and get back the function that undoes it. If the title was edited again in between (rated, say),
 * only what this change altered goes back, so the later edit survives.
 */
export function undoable(id, change) {
  const prev = state.entries[id], top = state.activity[0];
  change();
  const after = state.entries[id];
  const line = state.activity[0] !== top && state.activity[0];
  return () => {
    const now = state.entries[id];
    if (!prev) delete state.entries[id];
    else if (!now || !after || now.updatedAt === after.updatedAt) state.entries[id] = prev;
    else {
      const back = Object.keys(after).filter((k) => k !== 'media' && k !== 'updatedAt' && after[k] !== prev[k] && now[k] === after[k]);
      state.entries[id] = { ...now, ...Object.fromEntries(back.map((k) => [k, prev[k]])), updatedAt: Date.now() };
    }
    if (line) state.activity = state.activity.filter((a) => a.ts !== line.ts || a.id !== line.id || a.text !== line.text);
    persist();
  };
}

/** The days of a show's episodes that aren't out yet, soonest first. They're counted in its episodes. */
const ahead = (media, now = today()) => (media.ahead || []).filter((d) => d > now);
/** How many episodes there are to watch today. */
export const episodesOut = (media) => Math.max(0, (media.episodes || 0) - ahead(media).length);
/** Every episode that's out has been seen, and the show goes on. It comes back to Home with its next one. */
export const caughtUp = (e) => Boolean(e.media.type === 'tv' && e.status === 'watching' && e.media.episodes && e.progress >= episodesOut(e.media));
/** When someone who's caught up can go on, as far as the catalog knows. */
export const nextEpisodeOn = (media) => ahead(media)[0] || '';

export function bumpProgress(id, delta = 1) {
  const e = state.entries[id];
  if (!e) return;
  const total = episodesOut(e.media) || Infinity;
  const progress = Math.max(0, Math.min(total, (e.progress || 0) + delta));
  saveEntry(e.media, { progress, status: e.status === 'planning' ? 'watching' : e.status });
}

// ---------- scores (stored as 0–100, displayed in the user's format) ----------

export const SCORE_FORMATS = {
  point10:  { label: '10 point (7)',       max: 10,  step: 1 },
  point10d: { label: '10 point decimal (7.5)', max: 10, step: 0.5 },
  point100: { label: '100 point (75)',     max: 100, step: 1 },
  star5:    { label: '5 stars',            max: 5,   step: 1 },
};

export function toDisplayScore(score100, format = state.settings.scoreFormat) {
  if (!score100) return 0;
  const f = SCORE_FORMATS[format];
  const v = (score100 / 100) * f.max;
  return Math.round(v / f.step) * f.step;
}
export function fromDisplayScore(value, format = state.settings.scoreFormat) {
  const f = SCORE_FORMATS[format];
  return Math.round((Number(value) / f.max) * 100);
}
export function formatScore(score100, format = state.settings.scoreFormat) {
  if (!score100) return '–';
  const v = toDisplayScore(score100, format);
  if (format === 'star5') return '★'.repeat(v) + '☆'.repeat(5 - v);
  return format === 'point10d' ? v.toFixed(1) : String(v);
}

// ---------- import / export ----------

export function exportData() {
  const { entries, activity, settings } = state;
  return JSON.stringify({ app: 'kinora', version: 1, exportedAt: new Date().toISOString(), entries, activity, settings }, null, 2);
}

export function importData(json, { merge = true } = {}) {
  const data = JSON.parse(json);
  if (!data?.entries || typeof data.entries !== 'object') throw new Error('Not a Kinora backup');
  const incoming = Object.entries(usableEntries(Object.fromEntries(Object.entries(data.entries).map(([id, e]) => [id, e?.media ? { ...e, id, media: { ...e.media, id } } : e]))));
  // Restoring into an empty library: the file already is its backup.
  const device = librarySize() ? state.device : { ...state.device, backupAt: Date.parse(data.exportedAt) || Date.now() };
  // A title in both keeps whichever was changed last, so an old backup never undoes newer ratings.
  const entries = merge ? { ...state.entries } : {};
  for (const [id, e] of incoming) {
    if (!entries[id] || (e.updatedAt || 0) >= (entries[id].updatedAt || 0)) entries[id] = e;
  }
  const activity = (Array.isArray(data.activity) ? data.activity : []).filter((a) => a && typeof a.id === 'string' && typeof a.ts === 'number');
  const before = state;
  state = {
    entries,
    activity: merge ? [...activity, ...state.activity].sort((a, b) => b.ts - a.ts).slice(0, 300) : activity,
    settings: usableSettings({ ...state.settings, ...(data.settings || {}), tmdbKey: state.settings.tmdbKey || data.settings?.tmdbKey || '',
      follows: mergeFollows(merge ? state.settings.follows : [], data.settings?.follows) }),
    device,
    sync: state.sync,
  };
  try { persist({ strict: true }); } catch {
    state = before;
    unsaved = false;
    throw new Error('there isn’t enough room in this browser');
  }
  return incoming.length;
}

/** Empties this browser. Sync stops here first, so clearing one device never clears the others. */
export function clearAll() {
  state = { entries: {}, activity: [], settings: { ...state.settings, follows: [] }, device: { ...state.device, backupAt: 0, backupNoteAt: 0, lastAccount: '' }, sync: null };
  persist();
}

// ---------- sync (sync.js does the talking, merge.js the merging) ----------

/** { code, server, rev, base } with a sync code, { account, email, name, rev, base } when signed in, or null while sync is off. */
export const getSync = () => state.sync;
export function setSync(sync) {
  state.sync = sync;
  if (sync) state.device = { ...state.device, syncEnded: false, lastAccount: sync.account || state.device.lastAccount };
  persist({ quiet: true });
}

/** The part of the saved data that is shared between devices. */
export const syncedLibrary = () => ({
  entries: state.entries, activity: state.activity,
  prefs: Object.fromEntries(prefsFor(state.sync).map((k) => [k, state.settings[k]])),
});

/** Read what's saved again: another tab may have written it while this one was asleep. */
export function reload() {
  if (!batching && !unsaved) state = load();
}

/** Take over a merged library together with the sync state that describes it. */
export function applySynced({ entries, activity, prefs }, sync, { changed = true } = {}) {
  const known = Object.fromEntries(prefsFor(sync).filter((k) => prefs[k] !== undefined).map((k) => [k, prefs[k]]));
  state = { ...state, entries, activity, settings: usableSettings({ ...state.settings, ...known }), sync };
  persist({ quiet: !changed, strict: true }); // sync.js reports a full browser itself
}

// ---------- first visit and backups ----------

/** Every saved title, including shows that are hidden while shows are off. */
export const librarySize = () => Object.keys(state.entries).length;

export const getDevice = () => state.device;
export function updateDevice(patch) {
  state.device = { ...state.device, ...patch };
  persist();
}

const MONTH = 30 * 24 * 60 * 60 * 1000;
/** Whether Home should mention backing up: a library worth keeping that isn't backed up, or has moved on since. */
export function backupDue(now = Date.now()) {
  if (state.sync) return false; // it's already kept somewhere besides this browser
  const { backupAt, backupNoteAt } = state.device;
  if (now - backupNoteAt < MONTH) return false;
  if (!backupAt) return librarySize() >= 5;
  return now - backupAt >= MONTH && Object.values(state.entries).filter((e) => e.updatedAt > backupAt).length >= 5;
}
