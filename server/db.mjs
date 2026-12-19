// Kinora catalog database (SQLite via Node's built-in node:sqlite; no dependencies).
// One row per title, plus a provenance table recording where each title's data came from
// and under which license, so the app can attribute every source.

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// The app was called Reeltrack before: an existing data/reeltrack.db (or REELTRACK_DB) keeps working.
const legacyDb = !existsSync('data/kinora.db') && existsSync('data/reeltrack.db') ? 'data/reeltrack.db' : null;
export const DB_PATH = resolve(process.env.KINORA_DB || process.env.REELTRACK_DB || legacyDb || 'data/kinora.db');

export const LICENSES = {
  wikidata: { name: 'Wikidata', license: 'CC0 1.0', url: 'https://www.wikidata.org/wiki/Wikidata:Licensing' },
  wikipedia: { name: 'Wikipedia', license: 'CC BY-SA 4.0', url: 'https://en.wikipedia.org/wiki/Wikipedia:Copyrights' },
  commons: { name: 'Wikimedia Commons', license: 'Per-file free license (credited per image)', url: 'https://commons.wikimedia.org/wiki/Commons:Licensing' },
  tvmaze: { name: 'TVmaze', license: 'CC BY-SA 4.0', url: 'https://www.tvmaze.com/api#licensing' },
  wikiposter: { name: 'Wikipedia (poster)', license: 'Poster image © its copyright holder; linked from Wikipedia', url: 'https://en.wikipedia.org/wiki/Wikipedia:Non-free_content' },
  tmdb: { name: 'TMDB', license: 'Images via the TMDB API; not endorsed or certified by TMDB', url: 'https://www.themoviedb.org/' },
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS titles (
  id            TEXT PRIMARY KEY,        -- movie:Q25188 | tv:tvm82
  type          TEXT NOT NULL,           -- movie | tv
  title         TEXT NOT NULL,
  original_title TEXT,
  year          INTEGER,
  date          TEXT,                    -- earliest release / premiere date, YYYY-MM-DD
  runtime       INTEGER,                 -- minutes (per episode for tv)
  overview      TEXT,
  description   TEXT,                    -- one-line (e.g. Wikidata description)
  genres        TEXT NOT NULL DEFAULT '[]',
  genres_raw    TEXT,                    -- source genre labels, so normalization can be re-run
  director      TEXT,                    -- directors, or creators/network for tv
  cast_json     TEXT NOT NULL DEFAULT '[]',
  poster        TEXT,
  poster_credit TEXT,
  backdrop      TEXT,
  seasons       INTEGER,
  episodes      INTEGER,
  season_json   TEXT,
  status        TEXT,
  subtype       TEXT,                    -- TVmaze show type: Scripted, Animation, Reality, Talk Show, ...
  language      TEXT,
  network       TEXT,
  rating        INTEGER,                 -- 0–100 where a source provides one
  awards        INTEGER NOT NULL DEFAULT 0,
  popularity    REAL NOT NULL DEFAULT 0, -- 0–100, source-normalized
  imdb_id       TEXT,
  tmdb_id       TEXT,
  wikidata_id   TEXT,
  tvmaze_id     INTEGER,
  enwiki        TEXT,                    -- English Wikipedia article title
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS titles_type_pop ON titles(type, popularity DESC);
CREATE INDEX IF NOT EXISTS titles_type_date ON titles(type, date);
CREATE INDEX IF NOT EXISTS titles_imdb ON titles(imdb_id);

CREATE TABLE IF NOT EXISTS title_genres (
  title_id TEXT NOT NULL,
  genre    TEXT NOT NULL,
  PRIMARY KEY (title_id, genre)
);
CREATE INDEX IF NOT EXISTS title_genres_genre ON title_genres(genre);

CREATE TABLE IF NOT EXISTS sources (
  title_id   TEXT NOT NULL,
  source     TEXT NOT NULL,             -- key into LICENSES
  source_id  TEXT,
  url        TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (title_id, source)
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE VIRTUAL TABLE IF NOT EXISTS titles_fts USING fts5(
  id UNINDEXED, title, original_title, people, tokenize = 'unicode61 remove_diacritics 2'
);
`;

export function openDb(path = DB_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 15000;');
  db.exec(SCHEMA);
  // Columns added after the first release.
  const cols = new Set(db.prepare('PRAGMA table_info(titles)').all().map((c) => c.name));
  if (!cols.has('genres_raw')) db.exec('ALTER TABLE titles ADD COLUMN genres_raw TEXT');
  if (!cols.has('subtype')) db.exec('ALTER TABLE titles ADD COLUMN subtype TEXT');
  if (!cols.has('extra')) db.exec('ALTER TABLE titles ADD COLUMN extra TEXT');              // JSON: staff, studios, tags, reviews, watch links...
  if (!cols.has('episode_json')) db.exec('ALTER TABLE titles ADD COLUMN episode_json TEXT'); // JSON: episode guide for shows
  if (!cols.has('subgenres')) db.exec('ALTER TABLE titles ADD COLUMN subgenres TEXT');       // JSON: finer genres (see genres.mjs)
  return db;
}

const COLS = ['id', 'type', 'title', 'original_title', 'year', 'date', 'runtime', 'overview', 'description', 'genres', 'genres_raw', 'director',
  'cast_json', 'poster', 'poster_credit', 'backdrop', 'seasons', 'episodes', 'season_json', 'episode_json', 'extra', 'status', 'subtype', 'language', 'network',
  'rating', 'awards', 'popularity', 'imdb_id', 'tmdb_id', 'wikidata_id', 'tvmaze_id', 'enwiki', 'updated_at'];

/** Insert or merge a title. Fields that are undefined/null in `t` keep their stored value. */
export function upsertTitle(db, t) {
  const row = { ...t, updated_at: new Date().toISOString() };
  if (Array.isArray(row.genres)) row.genres = JSON.stringify(row.genres);
  if (Array.isArray(row.genres_raw)) row.genres_raw = JSON.stringify(row.genres_raw);
  if (Array.isArray(row.cast)) row.cast_json = JSON.stringify(row.cast);
  if (Array.isArray(row.seasonList)) row.season_json = JSON.stringify(row.seasonList);
  if (Array.isArray(row.episodeList)) row.episode_json = JSON.stringify(row.episodeList);
  if (row.extra && typeof row.extra === 'object') row.extra = JSON.stringify(row.extra);
  const cols = COLS.filter((c) => row[c] !== undefined && row[c] !== null);
  const sql = `INSERT INTO titles (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
    ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}`;
  db.prepare(sql).run(...cols.map((c) => row[c]));

  if (Array.isArray(t.genres)) {
    db.prepare('DELETE FROM title_genres WHERE title_id = ?').run(t.id);
    const ins = db.prepare('INSERT OR IGNORE INTO title_genres (title_id, genre) VALUES (?, ?)');
    for (const g of t.genres) ins.run(t.id, g);
  }
}

export function recordSource(db, titleId, source, sourceId, url) {
  db.prepare(`INSERT INTO sources (title_id, source, source_id, url, fetched_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(title_id, source) DO UPDATE SET source_id = excluded.source_id, url = excluded.url, fetched_at = excluded.fetched_at`)
    .run(titleId, source, String(sourceId ?? ''), url ?? null, new Date().toISOString());
}

export function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}
export function getMeta(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}

/** Rebuild the full-text index from the titles table. */
export function rebuildSearch(db) {
  // One transaction: a failure part-way (e.g. a lock) leaves the old index intact instead of half-empty.
  transaction(db, () => rebuildSearchInner(db));
  db.exec("INSERT INTO titles_fts(titles_fts) VALUES ('optimize')");
}

function rebuildSearchInner(db) {
  db.exec('DELETE FROM titles_fts');
  const ins = db.prepare('INSERT INTO titles_fts (id, title, original_title, people) VALUES (?, ?, ?, ?)');
  for (const r of db.prepare('SELECT id, title, original_title, director, cast_json FROM titles').iterate()) {
    const cast = JSON.parse(r.cast_json || '[]').slice(0, 6).map((c) => c.name).join(' ');
    ins.run(r.id, r.title, r.original_title && r.original_title !== r.title ? r.original_title : '', `${r.director || ''} ${cast}`);
  }
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
