// Cover art links from TMDB's API (no scraping), stored in the catalog so pages are served straight from
// our database: each title is looked up at most once, at ingest time (npm run ingest -- --tmdb-images) or
// the first time a page shows it (write-through from /api/covers). After that no third-party API is called.
// The images themselves stay hosted on TMDB's image CDN. Needs TMDB_API_KEY (API key or read access token).

import { recordSource, transaction } from './db.mjs';

const API = (process.env.TMDB_API_BASE || 'https://api.themoviedb.org/3').replace(/\/+$/, '');
const IMG = (process.env.TMDB_IMAGE_BASE || 'https://image.tmdb.org/t/p').replace(/\/+$/, '');
const KEY = () => process.env.TMDB_API_KEY || '';
const CONCURRENCY = 8;

export const coversEnabled = () => Boolean(KEY());

// Small concurrency gate so a page of 60 covers doesn't open 60 connections at once.
let active = 0;
const waiting = [];
async function gate(fn) {
  if (active >= CONCURRENCY) await new Promise((r) => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

async function tmdb(path, params = {}) {
  const key = KEY();
  const url = new URL(API + path);
  const headers = { accept: 'application/json' };
  if (key.length > 40) headers.authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let attempt = 0; ; attempt++) {
    const res = await gate(() => fetch(url, { headers, signal: AbortSignal.timeout(10000) }));
    if (res.status === 404) return null;
    if (res.status === 429 && attempt < 4) { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); continue; }
    if (res.status === 401) throw Object.assign(new Error('TMDB rejected the key (401). Check TMDB_API_KEY.'), { fatal: true });
    if (!res.ok) throw new Error(`TMDB ${res.status}`);
    return res.json();
  }
}

const links = (r, type) => (r && (r.poster_path || r.backdrop_path)
  ? {
      poster: r.poster_path ? `${IMG}/w342${r.poster_path}` : '',
      backdrop: r.backdrop_path ? `${IMG}/w1280${r.backdrop_path}` : '',
      page: r.id ? `https://www.themoviedb.org/${type}/${r.id}` : 'https://www.themoviedb.org/',
    }
  : null);

/** t: { id, type, tmdb_id, imdb_id }. Resolves to { poster, backdrop, page } or null (TMDB has nothing). */
async function resolve(t) {
  if (t.type === 'movie' && t.tmdb_id) return links(await tmdb(`/movie/${t.tmdb_id}`), 'movie');
  if (t.imdb_id) {
    const found = await tmdb(`/find/${t.imdb_id}`, { external_source: 'imdb_id' });
    return links(found?.[t.type === 'tv' ? 'tv_results' : 'movie_results']?.[0], t.type);
  }
  return null;
}

/**
 * Look up many titles. Returns { [id]: links | null }; ids whose lookup failed transiently are left out,
 * so they're tried again later rather than recorded as "no cover".
 */
export async function lookupCovers(titles) {
  const out = {};
  await Promise.all(titles.map(async (t) => {
    try { out[t.id] = await resolve(t); } catch (err) { if (err.fatal) throw err; }
  }));
  return out;
}

/**
 * Save looked-up links into the catalog. Existing images are kept (a free Commons poster or a TVmaze image
 * wins over TMDB); a null result is recorded too, so that title isn't asked about again.
 */
export function storeCovers(db, results) {
  transaction(db, () => {
    const upd = db.prepare(`UPDATE titles SET
      poster_credit = CASE WHEN poster IS NULL AND ?1 IS NOT NULL THEN 'TMDB' ELSE poster_credit END,
      poster = COALESCE(poster, ?1), backdrop = COALESCE(backdrop, ?2) WHERE id = ?3`);
    for (const [id, c] of Object.entries(results)) {
      if (c) upd.run(c.poster || null, c.backdrop || null, id);
      recordSource(db, id, 'tmdb', c ? 'found' : 'none', c?.page || null);
    }
  });
}

/** Titles still worth asking TMDB about: missing art, have an id to look up by, and not asked before. */
export function pendingCoverRows(db, ids = null, { limit = -1, types = ['movie', 'tv'] } = {}) {
  const filter = ids ? `AND t.id IN (${ids.map(() => '?').join(',')})` : '';
  return db.prepare(`SELECT t.id, t.type, t.tmdb_id, t.imdb_id FROM titles t
    WHERE (t.poster IS NULL OR t.backdrop IS NULL) AND (t.tmdb_id IS NOT NULL OR t.imdb_id IS NOT NULL)
      AND t.type IN (${types.map(() => '?').join(',')})
      AND NOT EXISTS (SELECT 1 FROM sources s WHERE s.title_id = t.id AND s.source = 'tmdb') ${filter}
    ORDER BY t.popularity DESC LIMIT ?`).all(...types, ...(ids || []), limit);
}
