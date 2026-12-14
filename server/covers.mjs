// Live cover art: resolve poster/backdrop image links from TMDB when a page asks for them.
// Nothing is written to the catalog: links live in a bounded in-memory cache for a day, and the images
// themselves are served by TMDB. Needs TMDB_API_KEY (an API key or a read access token).

const API = (process.env.TMDB_API_BASE || 'https://api.themoviedb.org/3').replace(/\/+$/, '');
const IMG = (process.env.TMDB_IMAGE_BASE || 'https://image.tmdb.org/t/p').replace(/\/+$/, '');
const KEY = process.env.TMDB_API_KEY || '';
const TTL = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 20_000;
const CONCURRENCY = 8;

export const coversEnabled = () => Boolean(KEY);

const cache = new Map(); // id -> { at, value: { poster, backdrop } | null }
const inflight = new Map();

function remember(id, value) {
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value); // drop the oldest
  cache.set(id, { at: Date.now(), value });
}

// Small concurrency gate so a page of 60 covers doesn't open 60 connections at once.
let active = 0;
const waiting = [];
async function gate(fn) {
  if (active >= CONCURRENCY) await new Promise((r) => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

async function tmdb(path, params = {}) {
  const url = new URL(API + path);
  const headers = { accept: 'application/json' };
  if (KEY.length > 40) headers.authorization = `Bearer ${KEY}`;
  else url.searchParams.set('api_key', KEY);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await gate(() => fetch(url, { headers, signal: AbortSignal.timeout(8000) }));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  return res.json();
}

const links = (r) => (r && (r.poster_path || r.backdrop_path)
  ? { poster: r.poster_path ? `${IMG}/w342${r.poster_path}` : '', backdrop: r.backdrop_path ? `${IMG}/w1280${r.backdrop_path}` : '' }
  : null);

/** title: { id, type, tmdb_id, imdb_id } from the catalog. */
async function resolve(t) {
  if (t.type === 'movie' && t.tmdb_id) return links(await tmdb(`/movie/${t.tmdb_id}`));
  if (t.imdb_id) {
    const found = await tmdb(`/find/${t.imdb_id}`, { external_source: 'imdb_id' });
    return links(found?.[t.type === 'tv' ? 'tv_results' : 'movie_results']?.[0]);
  }
  return null;
}

/** Cover links for many titles; failures resolve to null (the app shows generated art instead). */
export async function coversFor(titles) {
  const out = {};
  await Promise.all(titles.map(async (t) => {
    const hit = cache.get(t.id);
    if (hit && Date.now() - hit.at < TTL) { out[t.id] = hit.value; return; }
    if (!inflight.has(t.id)) {
      inflight.set(t.id, resolve(t)
        .then((value) => { remember(t.id, value); return value; })
        .catch(() => null) // not cached, so a transient error is retried next time
        .finally(() => inflight.delete(t.id)));
    }
    out[t.id] = await inflight.get(t.id);
  }));
  return out;
}
