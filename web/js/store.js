// Local-first state: library entries, settings and activity, persisted to localStorage.
// Shared by the web app, the PWA and the browser extension (same origin inside the extension).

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
  theme: 'dark',
  defaultListView: 'rows',
};

function load() {
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
      if (settings.catalog === 'reeltrack') settings.catalog = 'kinora';
      return {
        entries: data.entries || {},
        activity: data.activity || [],
        settings,
      };
    }
  } catch (e) {
    console.warn('Kinora: could not read saved data', e);
  }
  return { entries: {}, activity: [], settings: { ...DEFAULT_SETTINGS } };
}

let state = load();
const listeners = new Set();

let batching = 0, dirty = false;
function persist() {
  if (batching) { dirty = true; return; }
  localStorage.setItem(KEY, JSON.stringify(state));
  listeners.forEach((fn) => fn(state));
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

// Only the fields needed to render lists offline.
function snapshot(media) {
  const { id, tmdbId, type, title, year, poster, backdrop, genres, runtime, episodes, seasons, director } = media;
  return { id, tmdbId, type, title, year, poster, backdrop, genres: genres || [], runtime: runtime || 0, episodes: episodes || 0, seasons: seasons || 0, director: director || '' };
}

function log(entry, text) {
  const { title, poster, genres, year } = entry.media;
  state.activity.unshift({ ts: Date.now(), id: entry.id, type: entry.media.type, title, poster, genres, year, text });
  state.activity.length = Math.min(state.activity.length, 300);
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Create or update an entry. Handles the bookkeeping a tracker should do for you:
 * start/finish dates, auto-complete at the last episode, activity log lines.
 */
export function saveEntry(media, patch, { quiet = false } = {}) {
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
    entry.status = 'completed';
  }
  if (entry.status === 'completed') {
    if (entry.media.type === 'tv' && total) entry.progress = total;
    if (!entry.finishedAt) entry.finishedAt = today();
  }
  if ((entry.status === 'watching' || entry.status === 'completed') && !entry.startedAt) {
    entry.startedAt = entry.status === 'completed' && entry.media.type === 'movie' ? entry.finishedAt : today();
  }

  // Activity line (imports stay quiet, or they'd flood the feed)
  const t = entry.media.type;
  if (quiet) { /* no activity line */ } else if (!prev) log(entry, `Added to ${statusLabel(entry.status, t)}`);
  else if (prev.status !== entry.status) log(entry, statusLabel(entry.status, t));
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

/** Undo for one-tap changes: put an entry back as it was (or take it out if it was new) and drop its activity line. */
export function restoreEntry(id, prev) {
  if (prev) state.entries[id] = prev;
  else delete state.entries[id];
  if (state.activity[0]?.id === id) state.activity.shift();
  persist();
}

export function bumpProgress(id, delta = 1) {
  const e = state.entries[id];
  if (!e) return;
  const total = e.media.episodes || Infinity;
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
  return JSON.stringify({ app: 'kinora', version: 1, exportedAt: new Date().toISOString(), ...state }, null, 2);
}

export function importData(json, { merge = true } = {}) {
  const data = JSON.parse(json);
  if (!data || typeof data.entries !== 'object') throw new Error('Not a Kinora export');
  state = {
    entries: merge ? { ...state.entries, ...data.entries } : data.entries,
    activity: merge ? [...(data.activity || []), ...state.activity].sort((a, b) => b.ts - a.ts).slice(0, 300) : data.activity || [],
    settings: { ...state.settings, ...(data.settings || {}), tmdbKey: state.settings.tmdbKey || data.settings?.tmdbKey || '' },
  };
  persist();
  return Object.keys(data.entries).length;
}

export function clearAll() {
  state = { entries: {}, activity: [], settings: state.settings };
  persist();
}
