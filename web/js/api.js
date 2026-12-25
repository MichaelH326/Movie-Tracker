// Catalog access. Three providers, one normalized media shape ({ id: "movie:Q25188", type, title, year, ... }):
//   kinora — our own open-data catalog (Wikidata + Wikipedia + TVmaze), served by server/index.mjs
//   tmdb      — optional, with the user's own TMDB key
//   demo      — small built-in catalog, so the app always works offline
// "auto" picks the Kinora server if one answers (same origin, or the URL in Settings), else TMDB if a key
// is set, else the demo catalog.

import { likeness, traits } from './similar.js';
import { getSettings, today } from './store.js';
import { SEED } from './seed.js';
import { titleDoc, personDoc, searchDocs, norm as plain } from './match.js';
import { numbered, bare, pickNumber, saysNumber, otherWording, writtenOut } from './numbers.js';
import { inApp } from './native.js';
import { hostFetch } from './host.js';
import { readSaved, writeSaved, clearSaved } from './saved.js';

let active = 'demo';
let meta = null;

// What the catalog server said about itself last time, so a return visit starts at once instead of waiting to ask again.
const META_KEY = 'kinora:catalog-meta';
const savedMeta = () => { try { return JSON.parse(localStorage.getItem(META_KEY)); } catch { return null; } };
function saveMeta(value) {
  // Saved answers belong to one build of the catalog: a new one replaces them all.
  if (savedMeta()?.meta?.builtAt !== value.builtAt) { responses.clear(); clearSaved(); }
  try { localStorage.setItem(META_KEY, JSON.stringify({ base: serverBase(), meta: value })); } catch { /* full or blocked: only costs a request next time */ }
}

/** Detect the provider. Call once at startup and again when catalog settings change. */
export async function init() {
  const s = getSettings();
  meta = null;
  // A static build (npm run build:site) has no server beside it: don't wait on a request that can't succeed,
  // unless Settings points at a server elsewhere or the Kinora catalog was chosen explicitly.
  const staticSite = typeof document !== 'undefined' && document.querySelector('meta[name="kinora-static"]');
  const probe = !staticSite || s.serverUrl || s.catalog === 'kinora';
  if (s.catalog !== 'tmdb' && s.catalog !== 'demo' && probe) {
    const url = `${serverBase()}/api/meta`;
    const last = savedMeta();
    if (last?.meta && last.base === serverBase()) {
      meta = last.meta;
      active = 'kinora';
      fetchJSON(url).then((fresh) => { meta = fresh; saveMeta(fresh); }).catch(() => {}); // each page copes with a missing server by itself
      return active;
    }
    try {
      meta = await fetchJSON(url, staticSite ? 2500 : 6000); // shared PHP hosts can be slow to wake
      saveMeta(meta);
      active = 'kinora';
      return active;
    } catch {
      // No Kinora server reachable.
    }
  }
  // TMDB as the whole catalog only when chosen; in Automatic mode a TMDB key just provides live covers.
  if (s.catalog === 'tmdb' && s.tmdbKey) return (active = 'tmdb');
  // No server and no TMDB: the bundled snapshot of the catalog's top titles, else the tiny demo set.
  if (s.catalog !== 'tmdb' && await loadSnapshot()) return (active = 'snapshot');
  if (s.catalog !== 'demo' && s.tmdbKey) return (active = 'tmdb');
  return (active = 'demo');
}

/** Whether there is a server to talk to at all: a static build has none, unless Settings points at one. */
export const hasServer = () => active === 'kinora' || Boolean(getSettings().serverUrl) || !document.querySelector('meta[name="kinora-static"]');
export const provider = () => active;
export const catalogMeta = () => meta;
export const isLive = () => active !== 'demo';
export const snapshotInfo = () => snap && { builtAt: snap.builtAt, counts: snap.counts, sources: Object.values(snap.licenses) };

/** Address of the Kinora server, '' for the site the app came from (the iPhone app passes those on). */
export function serverBase() {
  const url = (getSettings().serverUrl || '').trim().replace(/\/+$/, '');
  if (url) return url;
  return inApp || location.protocol.startsWith('http') ? '' : 'http://localhost:8787';
}

const cache = new Map();
/** One request per address at a time; `keep` holds on to the answer for as long as the page is open. */
async function fetchJSON(url, timeout = 15000, headers = {}, { keep = false } = {}) {
  if (cache.has(url)) return cache.get(url);
  const p = request(url, timeout, headers);
  cache.set(url, p);
  const forget = () => cache.delete(url);
  p.then(keep ? () => {} : forget, forget);
  return p;
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function request(url, timeout, headers) {
  const attempt = async () => {
    // The page's first requests start in boot.js, before this module has even arrived.
    const early = globalThis.kinoraEarly?.[url];
    if (early) delete globalThis.kinoraEarly[url];
    const res = await hostFetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeout) }, early);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err = new Error(body.status_message || body.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  };
  try {
    return await attempt();
  } catch (err) {
    // Phones lose requests while changing networks, and the host sometimes sends an empty answer: ask once more.
    // Not after a timeout (the wait was long enough) or a clear "no" from the server.
    if (err.name === 'TimeoutError' || (err.status && err.status < 500) || navigator.onLine === false) throw explain(err);
    await pause(500);
    return attempt().catch((again) => { throw explain(again); });
  }
}

/** Browsers describe a failed request in their own jargon ("Load failed"); say what happened instead. */
function explain(err) {
  if (err.status && err.status < 500) return err;
  const out = new Error(navigator.onLine === false ? 'You’re offline. Your library still works, and this page will load once you’re connected.'
    : err.name === 'TimeoutError' ? 'The catalog is taking too long to answer. Your connection may be slow.'
      : 'The catalog didn’t answer. This usually passes in a moment.');
  out.status = err.status;
  out.unreachable = true;
  out.slow = err.name === 'TimeoutError' || navigator.onLine === false;
  return out;
}

// ============================ Kinora catalog ============================

// Catalog answers are kept in memory for five minutes, and on this device for longer (saved.js). A page seen in the last
// day opens from the saved copy without waiting, and is refreshed behind the scenes for next time; with no connection,
// an older copy is still better than an error. Each caller gets its own copy, so changing one never touches the cache.
const responses = new Map();
const KEEP_MS = 5 * 60 * 1000;
const FRESH_MS = 60 * 60 * 1000;
const DAY_MS = 24 * FRESH_MS;
const remember = (url, data) => { writeSaved(url, data); return data; };
async function answer(url, timeout) {
  const saved = await readSaved(url);
  const age = saved ? Date.now() - saved.at : Infinity;
  if (age < DAY_MS) {
    if (age > FRESH_MS) fetchJSON(url, timeout).then((d) => remember(url, d)).catch(() => {});
    return saved.data;
  }
  return fetchJSON(url, timeout).then((d) => remember(url, d)).catch((err) => { if (saved && err.unreachable) return saved.data; throw err; });
}
const rt = (path, params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  const url = `${serverBase()}/api${path}${qs.toString() ? '?' + qs : ''}`;
  let hit = responses.get(url);
  if (!hit || Date.now() - hit.at > KEEP_MS) {
    hit = { at: Date.now(), data: answer(url) };
    hit.data.catch(() => responses.delete(url));
    responses.set(url, hit);
    if (responses.size > 300) responses.delete(responses.keys().next().value);
  }
  return hit.data.then((d) => structuredClone(d));
};
/** When the server is down (not just slow, or the phone offline), the bundled catalog answers instead if it can. */
const orBundled = (ask, bundled) => (...args) => ask(...args).catch(async (err) => {
  if (!err.unreachable || err.slow || !(await loadSnapshot())) throw err;
  const answer = await bundled(...args).catch(() => { throw err; });
  return Array.isArray(answer) ? answer : { ...answer, bundled: true };
});

const kinora = {
  sections: {
    movie: [
      { key: 'popular', title: 'Popular' },
      { key: 'recent', title: 'New releases' },
      { key: 'upcoming', title: 'Coming soon' },
      { key: 'acclaimed', title: 'Award winners' },
      { key: 'classics', title: 'Classics' },
    ],
    tv: [
      { key: 'popular', title: 'Popular' },
      { key: 'airing', title: 'Airing now' },
      { key: 'top_rated', title: 'Top rated' },
      { key: 'recent', title: 'New shows' },
      { key: 'classics', title: 'Classics' },
    ],
  },
  sorts: () => [['popularity', 'Popularity'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['title', 'Title'], ['rating', 'Rating']],
  section: orBundled((type, key, page) => rt(`/section/${type}/${key}`, { page }), (...a) => snapshot.section(...a)),
  search: orBundled((q, types, typos, page = 1) => rt('/search', { q, types: types.join(','), typos: typos ? undefined : 0, page: page > 1 ? page : undefined }), (...a) => snapshot.search(...a)),
  genres: orBundled((type) => rt('/genres', { type }), (...a) => snapshot.genres(...a)),
  discover: orBundled((type, { genre, language, about, sort, page, year, decade, status }) => rt(`/discover/${type}`, { genre, language, about, sort, page, year, decade, status }), (...a) => snapshot.discover(...a)),
  top: orBundled((type, by, page) => rt(`/top/${type}`, { by, page }), (...a) => snapshot.top(...a)),
  details: orBundled((id) => rt(`/title/${id}`), (...a) => snapshot.details(...a)),
  findByImdb: (imdb) => rt(`/find/imdb/${imdb}`).catch((err) => { throw err.status === 404 ? new Error(`${imdb} isn’t in the catalog yet.`) : err; }),
};

// ================================== TMDB ==================================

const TMDB = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';

function tmdbFetch(path, params = {}, key = getSettings().tmdbKey) {
  const url = new URL(TMDB + path);
  const headers = {};
  // A v4 "API Read Access Token" is a long JWT; a v3 API key is 32 hex chars.
  if (key.length > 40) headers.authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, v);
  return fetchJSON(url.toString(), 15000, headers, { keep: true });
}

export async function testKey(key) {
  await tmdbFetch('/configuration', {}, key);
  return true;
}

const genreMaps = {};
async function tmdbGenreMap(type) {
  if (!genreMaps[type]) {
    const { genres } = await tmdbFetch(`/genre/${type}/list`);
    genreMaps[type] = Object.fromEntries(genres.map((g) => [g.id, g.name]));
  }
  return genreMaps[type];
}

function fromTmdb(r, type, gmap = {}) {
  const t = r.media_type && r.media_type !== 'person' ? r.media_type : type;
  const date = t === 'tv' ? r.first_air_date : r.release_date;
  return {
    id: `${t}:${r.id}`, tmdbId: r.id, type: t,
    title: t === 'tv' ? r.name : r.title,
    originalTitle: t === 'tv' ? r.original_name : r.original_title,
    year: date ? Number(date.slice(0, 4)) : null, date: date || '',
    overview: r.overview || '',
    poster: r.poster_path ? IMG + 'w342' + r.poster_path : '',
    backdrop: r.backdrop_path ? IMG + 'w1280' + r.backdrop_path : '',
    genres: r.genres ? r.genres.map((g) => g.name) : (r.genre_ids || []).map((g) => gmap[g]).filter(Boolean),
    rating: r.vote_average ? Math.round(r.vote_average * 10) : 0,
    votes: r.vote_count || 0,
    runtime: t === 'tv' ? (r.episode_run_time?.[0] || r.last_episode_to_air?.runtime || 0) : r.runtime || 0,
    episodes: r.number_of_episodes || 0,
    seasons: r.number_of_seasons || 0,
  };
}

const tmdb = {
  sections: {
    movie: [
      { key: 'trending', title: 'Trending this week', path: '/trending/movie/week' },
      { key: 'popular', title: 'Popular', path: '/movie/popular' },
      { key: 'top_rated', title: 'Top rated', path: '/movie/top_rated' },
      { key: 'upcoming', title: 'Coming soon', path: '/movie/upcoming' },
      { key: 'now_playing', title: 'In theaters', path: '/movie/now_playing' },
    ],
    tv: [
      { key: 'trending', title: 'Trending this week', path: '/trending/tv/week' },
      { key: 'popular', title: 'Popular', path: '/tv/popular' },
      { key: 'top_rated', title: 'Top rated', path: '/tv/top_rated' },
      { key: 'on_the_air', title: 'Airing now', path: '/tv/on_the_air' },
    ],
  },
  sorts: (type) => [['popularity.desc', 'Popularity'], ['vote_average.desc', 'Rating'],
    [type === 'tv' ? 'first_air_date.desc' : 'primary_release_date.desc', 'Newest'], [type === 'tv' ? 'name.asc' : 'title.asc', 'Title']],
  async section(type, key, page) {
    const sec = tmdb.sections[type].find((s) => s.key === key);
    const [data, gmap] = await Promise.all([tmdbFetch(sec.path, { page }), tmdbGenreMap(type)]);
    return { items: data.results.map((r) => fromTmdb(r, type, gmap)), totalPages: data.total_pages };
  },
  async search(q, types) {
    const run = async (query, year) => (await Promise.all(types.map(async (type) => {
      const [data, gmap] = await Promise.all([tmdbFetch(`/search/${type}`, { query, year, include_adult: false }), tmdbGenreMap(type)]);
      return data.results.map((r) => fromTmdb(r, type, gmap));
    }))).flat().sort((a, b) => b.votes - a.votes);
    // TMDB does its own matching, but reads a year in the words as part of the title.
    const dated = q.match(/^(.+?)\s+\(?((?:18|19|20)\d\d)\)?$/);
    let items = await run(q);
    if (!items.length && dated) items = await run(dated[1], dated[2]);
    return { items, people: [], close: false };
  },
  async genres(type) {
    return Object.entries(await tmdbGenreMap(type)).map(([id, name]) => ({ id, name }));
  },
  async discover(type, { genre, sort = 'popularity.desc', page, year }) {
    const params = { page, sort_by: sort, with_genres: genre, [type === 'tv' ? 'first_air_date_year' : 'primary_release_year']: year, 'vote_count.gte': sort.startsWith('vote_average') ? 300 : undefined, include_adult: false };
    const [data, gmap] = await Promise.all([tmdbFetch(`/discover/${type}`, params), tmdbGenreMap(type)]);
    return { items: data.results.map((r) => fromTmdb(r, type, gmap)), totalPages: Math.min(data.total_pages, 500) };
  },
  async top(type, by, page) {
    const res = await tmdb.section(type, by === 'rated' ? 'top_rated' : 'popular', page);
    return { ...res, by, hasRatings: true };
  },
  async details(id) {
    const [type, rawId] = id.split(':');
    const r = await tmdbFetch(`/${type}/${rawId}`, { append_to_response: 'credits,videos,recommendations' });
    const media = fromTmdb(r, type);
    const crew = r.credits?.crew || [];
    media.director = type === 'tv' ? (r.created_by || []).map((c) => c.name).join(', ') : crew.filter((c) => c.job === 'Director').map((c) => c.name).join(', ');
    media.cast = (r.credits?.cast || []).slice(0, 12).map((c) => ({ name: c.name, character: c.character, photo: c.profile_path ? IMG + 'w185' + c.profile_path : '' }));
    const trailer = (r.videos?.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer');
    media.trailer = trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : '';
    media.status = r.status || '';
    media.tagline = r.tagline || '';
    media.recommendations = (r.recommendations?.results || []).slice(0, 12).map((x) => fromTmdb(x, type));
    media.seasonList = (r.seasons || []).filter((x) => x.season_number > 0).map((x) => ({ n: x.season_number, episodes: x.episode_count, name: x.name }));
    media.sources = [{ name: 'TMDB', license: 'TMDB API terms', url: 'https://www.themoviedb.org/', sourceUrl: `https://www.themoviedb.org/${type}/${rawId}` }];
    return media;
  },
  async findByImdb(imdbId) {
    const data = await tmdbFetch(`/find/${imdbId}`, { external_source: 'imdb_id' });
    const hit = data.movie_results?.[0] ? fromTmdb(data.movie_results[0], 'movie') : data.tv_results?.[0] ? fromTmdb(data.tv_results[0], 'tv') : null;
    if (!hit) throw new Error(`No TMDB match for ${imdbId}`);
    return hit;
  },
};

// =============================== demo catalog ===============================

const seedOf = (type) => SEED.filter((x) => x.type === type);
const demo = {
  sections: { movie: [{ key: 'popular', title: 'Catalog' }], tv: [{ key: 'popular', title: 'Catalog' }] },
  sorts: () => [['popularity', 'Default'], ['newest', 'Newest'], ['title', 'Title']],
  section: async (type) => ({ items: seedOf(type), totalPages: 1 }),
  search: async (q, types, typos, page) => searchDocs(q, SEED.filter((x) => types.includes(x.type)).map((x) => titleDoc(x, [x.director])), [], { typos, page }),
  genres: async (type) => [...new Set(seedOf(type).flatMap((x) => x.genres))].sort().map((name) => ({ id: name, name })),
  async discover(type, { genre, sort }) {
    let items = seedOf(type).filter((x) => !genre || x.genres.includes(genre));
    if (sort === 'newest') items = [...items].sort((a, b) => b.year - a.year);
    if (sort === 'title') items = [...items].sort((a, b) => a.title.localeCompare(b.title));
    return { items, totalPages: 1 };
  },
  top: async (type) => ({ items: seedOf(type), totalPages: 1, by: 'popular', hasRatings: false }),
  details: async () => { throw new Error('This title isn’t in the demo catalog. Start the Kinora server or add a TMDB key in Settings.'); },
  findByImdb: async () => { throw new Error('Opening IMDb titles needs the Kinora catalog or a TMDB key (see Settings).'); },
};

// ============================ bundled snapshot ============================
/** The catalog didn't answer when the app opened, and the copy it brought only has the best known. */
const notKept = (what) => Object.assign(new Error(`The catalog didn’t answer, and this ${what} isn’t among the well-known ones Kinora keeps for that. This usually passes in a moment.`), { unreachable: true });

// data/snapshot.json is exported from the catalog (npm run snapshot): real summaries, genres and cast for the
// most popular titles, so static hosting and offline use work without a server.

let snap = null;
async function loadSnapshot() {
  if (snap) return true;
  try {
    const data = await fetchJSON(new URL('../data/snapshot.json' + new URL(import.meta.url).search, import.meta.url).href, 20000, {}, { keep: true });
    const byId = new Map(data.titles.map((t) => [t.id, t]));
    const counts = { movie: 0, tv: 0 };
    for (const t of data.titles) counts[t.type]++;
    snap = { ...data, byId, counts };
    return true;
  } catch {
    return false;
  }
}

function snapMedia(t) {
  const L = snap.licenses;
  const links = {
    imdb: t.imdbId ? `https://www.imdb.com/title/${t.imdbId}/` : '',
    wikipedia: t.enwiki ? `https://en.wikipedia.org/wiki/${encodeURIComponent(t.enwiki.replace(/ /g, '_'))}` : '',
    wikidata: t.wikidataId ? `https://www.wikidata.org/wiki/${t.wikidataId}` : '',
    tvmaze: t.tvmazeId ? `https://www.tvmaze.com/shows/${t.tvmazeId}` : '',
  };
  return {
    votes: 0, runtime: 0, episodes: 0, seasons: 0, rating: 0, poster: '', backdrop: '', originalTitle: '', cast: [], seasonList: [], ...t,
    ratingSource: t.rating ? (t.type === 'tv' ? 'TVmaze' : t.ratingSource || 'Critics') : '', links,
    extra: { ...(t.ext || {}), trailer: t.trailer, watch: t.watch, freeVideo: t.freeVideo },
    sources: (t.sources || []).map(([key, sourceUrl]) => ({ ...L[key], key, sourceUrl })),
  };
}
const snapList = (type) => snap.titles.filter((t) => t.type === type);
const pageOf = (items, page = 1) => {
  const size = 30, p = Math.max(1, Number(page) || 1);
  return { items: items.slice((p - 1) * size, p * size).map(snapMedia), totalPages: Math.max(1, Math.ceil(items.length / size)), total: items.length };
};
const byPop = (a, b) => b.popularity - a.popularity;
// How widely known a show is counts along with its rating, as on the server.
const byRating = (type) => (a, b) => (b.rating || 0) - (a.rating || 0) + (type === 'tv' && a.rating && b.rating ? (b.popularity - a.popularity) / 2 : 0) || byPop(a, b);

const snapshot = {
  sections: {
    movie: [
      { key: 'popular', title: 'Popular' },
      { key: 'recent', title: 'New releases' },
      { key: 'upcoming', title: 'Coming soon' },
      { key: 'acclaimed', title: 'Award winners' },
      { key: 'classics', title: 'Classics' },
    ],
    tv: [
      { key: 'popular', title: 'Popular' },
      { key: 'airing', title: 'Airing now' },
      { key: 'top_rated', title: 'Top rated' },
      { key: 'classics', title: 'Classics' },
    ],
  },
  sorts: kinora.sorts,
  async section(type, key, page) {
    const all = snapList(type);
    const t = today();
    const pick = {
      popular: () => all.filter((x) => (x.date ? x.date <= t : type === 'movie')).sort(byPop),
      recent: () => all.filter((x) => x.date && x.date <= t && x.year >= new Date().getFullYear() - 3).sort((a, b) => b.date.localeCompare(a.date)),
      upcoming: () => all.filter((x) => x.date > t).sort(byPop),
      acclaimed: () => all.filter((x) => x.awards).sort((a, b) => Math.min(b.awards, 20) * b.popularity - Math.min(a.awards, 20) * a.popularity),
      classics: () => all.filter((x) => x.year && x.year < (type === 'tv' ? 2000 : 1980)).sort(byPop),
      airing: () => all.filter((x) => x.status === 'Running').sort(byPop),
      top_rated: () => all.filter((x) => x.rating).sort(byRating(type)),
    }[key];
    return pageOf(pick ? pick() : [], page);
  },
  async search(q, types, typos, page) {
    snap.docs ||= snap.titles.map((t) => titleDoc(t, [t.director || '', ...(t.cast || []).map((c) => c.name)], t.also));
    snap.faces ||= [...snapshotPeople().values()].map((p) => personDoc(p, p.score));
    const res = searchDocs(q, snap.docs.filter((d) => types.includes(d.ref.type)), snap.faces, { typos, page });
    return { ...res, items: res.items.map(snapMedia), people: res.people.map(snapCard) };
  },
  async genres(type) {
    // Counts and the posters of each genre's most popular titles; a few spares, so neighbouring tiles can differ.
    const subs = new Set(snap.subgenres || []), stats = new Map();
    for (const t of [...snapList(type)].sort(byPop)) {
      for (const g of [...t.genres, ...(t.subgenres || [])]) {
        const s = stats.get(g) || stats.set(g, { count: 0, posters: [] }).get(g);
        s.count++;
        if (t.poster && s.posters.length < 8) s.posters.push(t.poster);
      }
    }
    return [...stats].sort(([a], [b]) => a.localeCompare(b))
      .map(([name, s]) => ({ id: name, name, count: s.count, posters: s.posters, kind: subs.has(name) ? 'subgenre' : 'genre' }));
  },
  async top(type, by, page) {
    const all = snapList(type).filter((t) => !t.date || t.date <= today());
    const hasRatings = all.some((t) => t.rating);
    const rated = by === 'rated' && hasRatings;
    const items = rated ? all.filter((t) => t.rating).sort(byRating(type)) : [...all].sort(byPop);
    return { ...pageOf(items, page), by: rated ? 'rated' : 'popular', hasRatings };
  },
  async discover(type, { genre, about, sort, page, year, decade, status }) {
    const t0 = today(), said = about && new RegExp(`(^|[^\\p{L}\\p{N}])(${about.split(',').join('|')})([^\\p{L}\\p{N}]|$)`, 'iu');
    let items = snapList(type).filter((t) => (!genre || t.genres.includes(genre) || t.subgenres?.includes(genre)) && (!said || said.test(t.overview || ''))
      && (!year || t.year === Number(year)) && (!decade || (t.year >= Number(decade) && t.year < Number(decade) + 10))
      && (status !== 'upcoming' || t.date > t0) && (status !== 'released' || !t.date || t.date <= t0) && (status !== 'airing' || t.status === 'Running'));
    const sorters = {
      newest: (a, b) => (b.date || '').localeCompare(a.date || ''), oldest: (a, b) => (a.date || '9').localeCompare(b.date || '9'),
      title: (a, b) => a.title.localeCompare(b.title), rating: byRating(type),
    };
    items = [...items].sort(sorters[sort] || byPop);
    return pageOf(items, page);
  },
  async details(id) {
    const t = snap.byId.get(id);
    if (!t) throw notKept('film or show');
    const own = traits(t);
    const recs = snapList(t.type).filter((x) => x.id !== id).map((x) => [likeness(own, traits(x)), x])
      .sort((a, b) => b[0] - a[0]).slice(0, 12).map(([, x]) => snapMedia(x));
    // Rankings within the bundled set (the server computes them over the whole catalog).
    const same = snapList(t.type);
    const rankings = [];
    const pop = same.filter((x) => x.popularity > t.popularity).length + 1;
    if (pop <= 100) rankings.push({ kind: 'popular', scope: 'all', rank: pop });
    if (t.year) { const py = same.filter((x) => x.year === t.year && x.popularity > t.popularity).length + 1; if (py <= 20) rankings.push({ kind: 'popular', scope: t.year, rank: py }); }
    if (t.rating) { const rr = same.filter((x) => x.rating > t.rating).length + 1; if (rr <= 100) rankings.push({ kind: 'rated', scope: 'all', rank: rr }); }
    const media = snapMedia(t);
    // Cast and crew photos from the bundled people data.
    media.cast = (media.cast || []).map((c) => ({ ...c, personId: personSlug(c.name, t.ext?.who), photo: snapExtra(personSlug(c.name, t.ext?.who)).photo || c.photo || '' }));
    media.crew = (t.director || '').split(', ').filter(Boolean).map((name) => ({ name, role: t.type === 'tv' ? 'Creator' : 'Director', personId: personSlug(name, t.ext?.who), photo: snapExtra(personSlug(name, t.ext?.who)).photo || '' }));
    return { ...media, format: t.type === 'tv' ? (t.format || 'TV') : 'Movie', rankings: rankings.sort((a, b) => a.rank - b.rank), recommendations: recs };
  },
  async findByImdb(imdb) {
    const t = snap.titles.find((x) => x.imdbId === imdb);
    if (!t) throw new Error(`${imdb} isn’t in the bundled catalog.`);
    return snapMedia(t);
  },
};

const P = { kinora, tmdb, snapshot, demo };
const current = () => P[active];

// ================================ public API ================================

export const sectionsFor = (type) => current().sections[type];
export const sortsFor = (type) => current().sorts(type);
export const section = (type, key, page = 1) => current().section(type, key, page);
export const genres = (type) => current().genres(type);
export const discover = (type, opts = {}) => current().discover(type, { page: 1, ...opts });
export const findByImdb = (imdbId) => current().findByImdb(imdbId);
export const top = (type, by = 'rated', page = 1) => current().top(type, by, page);

/**
 * Titles and people for what was typed, best first: { items, people, close }. Forgives spacing, punctuation, a year and
 * typos (match.js). close: nothing matched as typed, so these are the nearest names. When there are more titles than
 * these, totalPages is over 1 and more(page) gets the next ones, some of which may be here already.
 */
export async function search(query, { types = ['movie'] } = {}) {
  const q = query.trim().toLowerCase();
  if (!q) return { items: [], people: [], close: false };
  const ask = (text) => current().search(text, types, true);
  const long = writtenOut(q); // "himym"
  const [found, sequel, meant] = await Promise.all([ask(q), types.includes('movie') ? sequelNamed(long || q).catch(() => null) : null, long ? ask(long).catch(() => null) : null]);
  let res = found;
  const asked = [[q, found]]; // each wording that these titles come from
  if (meant && !meant.close && meant.items.length) {
    res = { ...found, close: false, items: meant.items.concat(found.close ? [] : found.items), people: meant.people };
    asked.splice(0, found.close ? 1 : 0, [long, meant]);
  }
  // Another way to write it, when that finds little: "oceans 11", "twelve angry men", "nolan movies".
  const other = !sequel && (res.close || res.items.length < 3) && otherWording(q);
  if (other) {
    const more = await ask(other).catch(() => null);
    if (more && !more.close && more.items.length + more.people.length) {
      if (res.close) asked.length = 0;
      asked.push([other, more]);
      res = res.close ? more : { ...res, items: res.items.concat(more.items), people: res.people.length ? res.people : more.people };
    }
  }
  // The film with exactly this name comes first, so "the batman" isn't Batman from 1989.
  const tight = (text) => plain(text).replaceAll(' ', ''); // "oceans" is Ocean's
  const exact = res.items.filter((m) => [tight(q), other && tight(other), long && tight(long)].includes(tight(m.title)));
  // Ocean's Eleven before Ocean's 11 from 1960, but Spider-Man 2 before the second film of a series without numbers.
  if (sequel) exact.push(sequel);
  if (other || (sequel && saysNumber(sequel.title, numbered(q).n))) exact.sort((a, b) => b.popularity - a.popularity);
  const items = [...new Map([...exact, ...res.items].map((m) => [m.id, m])).values()];
  // Unless far more people know the ones that go on after it: "the lord of the rings" is the trilogy, not the cartoon from 1978, and
  // "matrix" is The Matrix, not a show from 1993.
  const goesOn = (m) => !sequel && `${plain(m.title).replace(/^the /, '')} `.startsWith(`${plain(long || q).replace(/^the /, '')} `) && m.popularity > items[0].popularity + 12;
  if (items.some(goesOn)) items.sort((a, b) => goesOn(b) - goesOn(a));
  const more = async (page) => ({ items: (await Promise.all(asked.filter(([, r]) => r.totalPages >= page).map(([text]) => current().search(text, types, true, page)))).flatMap((r) => r.items) });
  return { ...res, close: res.close && !sequel, items, totalPages: Math.max(1, ...asked.map(([, r]) => r.totalPages || 1)), more };
}

/** "harry potter 3": the third film of that series, or the one with the number in its title. */
async function sequelNamed(q) {
  const asked = numbered(q);
  if (!asked) return null;
  const { allSeries } = await import('./series.js');
  const s = (await allSeries()).find((x) => bare(x.name).replaceAll(' ', '') === asked.name.replaceAll(' ', ''));
  return s ? pickNumber(await titles(s.films), asked.n, asked.name) : null;
}

// ============================ trending ============================
// data/trending.json ranks titles by recent Wikipedia pageviews (scripts/trending.mjs, refreshed on deploy).
// Returns media in that order from the active catalog, or null when there's no usable list.
let trendingList;
export async function trending(type = 'movie', min = 8) {
  if (trendingList === undefined) {
    trendingList = await savedFile('trending.json').catch(() => null);
  }
  const ids = (trendingList?.[type] || []).map((x) => x.id);
  if (ids.length < min) return null;
  const items = await titles(ids).catch(() => []);
  return items.length >= min ? items : null;
}

/**
 * Names and dates for a show's episodes, by season and number ("2x5"). The catalog on the live site only counts them, so
 * they come from TVmaze itself, once someone opens the episode list. Without an answer they're just numbered.
 */
export async function episodeNames(id) {
  const n = id.match(/^tv:tvm(\d+)$/)?.[1];
  if (!n) return new Map();
  const rows = await answer(`https://api.tvmaze.com/shows/${n}/episodes`, 5000).catch(() => []);
  return new Map(rows.map((x) => [`${x.season}x${x.number}`, { name: x.name, date: x.airdate || '' }]));
}

/** Who's in a show whose cast the catalog doesn't have, also from TVmaze. */
export async function showCast(id) {
  const n = id.match(/^tv:tvm(\d+)$/)?.[1];
  const rows = n ? await answer(`https://api.tvmaze.com/shows/${n}/cast`, 5000).catch(() => []) : [];
  return rows.slice(0, 20).map(({ person: p, character: c, voice }) => ({ name: p.name, character: c?.name || '', voice, photo: p.image?.medium || '' }));
}

/** One of the small files published beside the app, in data/. */
export const savedFile = (name) => answer(new URL('../data/' + name + new URL(import.meta.url).search, import.meta.url).href, 8000);

/** Several titles by id, in that order. One the catalog doesn't have is left out. */
export async function titles(ids) {
  if (active === 'kinora') {
    const parts = [];
    for (let i = 0; i < ids.length; i += 60) parts.push(ids.slice(i, i + 60)); // the most the server takes at once
    return (await Promise.all(parts.map((p) => rt('/titles', { ids: p.join(',') })))).flatMap((r) => r.items);
  }
  return await loadSnapshot() ? ids.map((id) => snap.byId.get(id)).filter(Boolean).map(snapMedia) : [];
}

// ============================ matching imported rows ============================
// Letterboxd and IMDb exports name films by title and year (IMDb also by its id); find the catalog title.
const norm = (s) => (s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(the|a|an) (?=.)/, '');
let snapIndex = null;
function snapshotIndex() {
  if (snapIndex) return snapIndex;
  snapIndex = { imdb: new Map(), title: new Map() };
  for (const t of snap.titles) {
    if (t.imdbId) snapIndex.imdb.set(t.imdbId, t);
    for (const name of [t.title, t.originalTitle].filter(Boolean)) {
      const k = norm(name); (snapIndex.title.get(k) || snapIndex.title.set(k, []).get(k)).push(t);
    }
  }
  return snapIndex;
}
const pickByYear = (list, year, type) => {
  const ok = list.filter((m) => (!type || m.type === type));
  if (!year) return ok.length === 1 ? ok[0] : ok.sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0] || null;
  return ok.find((m) => m.year === year) || ok.find((m) => m.year && Math.abs(m.year - year) <= 1) || null;
};
function bundledMatch({ imdb, title, year, type }) {
  const ix = snapshotIndex();
  const t = (imdb && ix.imdb.get(imdb)) || pickByYear(ix.title.get(norm(title)) || [], Number(year) || 0, type);
  return t ? snapMedia(t) : null;
}
/** Find the catalog title for { imdb, title, year, type }; null when there's no confident match. */
export async function matchTitle({ imdb, title, year, type }) {
  year = Number(year) || 0;
  if (active === 'snapshot') return bundledMatch({ imdb, title, year, type });
  if (imdb && active !== 'demo') {
    const m = await current().findByImdb(imdb).catch((err) => { if (err.unreachable) throw err; return null; });
    if (m) return m;
  }
  if (!title) return null;
  const res = await current().search(title.trim().toLowerCase(), type ? [type] : ['movie', 'tv'], false);
  const match = pickByYear(res.items.filter((m) => norm(m.title) === norm(title) || norm(m.originalTitle) === norm(title)), year, type);
  // Not among the bundled titles says nothing about the full catalog, which didn't answer.
  if (!match && res.bundled) throw Object.assign(new Error('The catalog didn’t answer.'), { unreachable: true });
  return match;
}

const AT_ONCE = 200; // as many as the server takes in one request
/**
 * matchTitle for many at once. Gives back a title, null (no confident match) or undefined (the catalog didn't answer) for
 * each, and calls onProgress(done) along the way. Kinora's server takes 200 per request; others are asked one by one.
 */
export async function matchTitles(rows, onProgress = () => {}) {
  const out = new Array(rows.length);
  let start = 0;
  while (active === 'kinora' && start < rows.length) {
    const part = rows.slice(start, start + AT_ONCE);
    const items = await askMany(part) || await pause(1000).then(() => askMany(part));
    if (!items) break;
    items.forEach((m, i) => { out[start + i] = m; });
    start += part.length;
    onProgress(start);
  }
  // No answer: what the bundled catalog knows is added now, and the rest waits for another try.
  if (start < rows.length && active === 'kinora' && down && await loadSnapshot()) {
    for (; start < rows.length; start++) out[start] = bundledMatch(rows[start]) || undefined;
    onProgress(start);
  }
  let next = start, done = start;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < rows.length) {
      const i = next++;
      out[i] = await matchTitle(rows[i]).catch(() => undefined);
      onProgress(++done);
    }
  }));
  return out;
}
/** The answers, or null. `down` tells a server that doesn't answer from one too old to know the question. */
let down = false;
async function askMany(rows) {
  try {
    const titles = rows.map(({ title, year, type, imdb }) => ({ title, year, type, imdb }));
    const res = await hostFetch(`${serverBase()}/api/match`, { method: 'POST', body: JSON.stringify({ titles }), cache: 'no-store', signal: AbortSignal.timeout(30000) });
    down = res.status >= 500;
    const items = res.ok && (await res.json()).items;
    return Array.isArray(items) && items.length === rows.length ? items : null;
  } catch { down = true; return null; }
}

export async function details(id) {
  const [type, rawId] = id.split(':');
  // Ids carry their origin, so a library entry opens from the right provider whatever is active now.
  if (rawId.startsWith('s-')) {
    const item = SEED.find((x) => x.id === id);
    if (!item) throw new Error('Not found in the demo catalog');
    const recs = SEED.filter((x) => x.id !== id && x.type === type && x.genres.some((g) => item.genres.includes(g))).slice(0, 12);
    return { ...item, cast: [], recommendations: recs, trailer: '' };
  }
  const isKinoraId = /^Q\d+$|^tvm\d+$/.test(rawId);
  if (isKinoraId) {
    if (active === 'kinora') return kinora.details(id).catch((err) => { throw err.status === 404 ? new Error('This title isn’t in the catalog.') : err; });
    if (snap?.byId.has(id) || await loadSnapshot().then(() => snap?.byId.has(id))) return snapshot.details(id);
    throw notKept('film or show');
  }
  if (!getSettings().tmdbKey) throw new Error('This title comes from TMDB. Add a TMDB key in Settings to open it.');
  return tmdb.details(id);
}

// ================================ live covers ================================
// Real cover art, looked up when shown and never stored: through the Kinora server when it has a TMDB key,
// else straight from TMDB with the key saved in Settings.

export function coverSource() {
  if (active === 'kinora' && meta?.covers) return 'server';
  if (getSettings().tmdbKey && active !== 'tmdb') return 'tmdb';
  return null;
}

const coverLinks = (r) => (r && (r.poster_path || r.backdrop_path)
  ? { poster: r.poster_path ? IMG + 'w342' + r.poster_path : '', backdrop: r.backdrop_path ? IMG + 'w1280' + r.backdrop_path : '' } : null);

/** items: [{ id, type, tmdbId, imdbId }] → { [id]: { poster, backdrop } | null } */
export async function fetchCovers(items) {
  const src = coverSource();
  if (!src || !items.length) return {};
  if (src === 'server') {
    const res = await fetchJSON(`${serverBase()}/api/covers?ids=${items.map((i) => encodeURIComponent(i.id)).join(',')}`, 15000);
    return res.covers || {};
  }
  const out = {};
  await Promise.all(items.map(async (i) => {
    try {
      if (i.type === 'movie' && i.tmdbId) out[i.id] = coverLinks(await tmdbFetch(`/movie/${i.tmdbId}`));
      else if (i.imdbId) {
        const f = await tmdbFetch(`/find/${i.imdbId}`, { external_source: 'imdb_id' });
        out[i.id] = coverLinks(f?.[i.type === 'tv' ? 'tv_results' : 'movie_results']?.[0]);
      } else out[i.id] = null;
    } catch { out[i.id] = null; }
  }));
  return out;
}

// ================================== people ==================================

/** `who`: the film's extra.who, which names the lesser known of two people with one name. */
export const personSlug = (name, who) => who?.[name] || 'person:' + name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const ROLE_GROUP = { Actor: 'Acting', Voice: 'Voice', Director: 'Directing', Creator: 'Creating' };

/** People index over the bundled snapshot (the server has a full one over the whole catalog). */
let snapPeople = null;
function snapshotPeople() {
  if (snapPeople) return snapPeople;
  snapPeople = new Map();
  const add = (name, t, role, character, ord) => {
    if (!name) return;
    const id = personSlug(name, t.ext?.who);
    const p = snapPeople.get(id) || { id, name, score: 0, credits: [], roles: {} };
    p.score += t.popularity * (role === 'Actor' || role === 'Voice' ? 1 / (1 + ord * 0.35) : 0.9);
    p.credits.push({ role, group: ROLE_GROUP[role] || 'Crew', character: character || '', billing: ord, t });
    p.roles[ROLE_GROUP[role]] = (p.roles[ROLE_GROUP[role]] || 0) + 1;
    snapPeople.set(id, p);
  };
  for (const t of snap.titles) {
    (t.cast || []).forEach((c, i) => add(c.name, t, c.voice ? 'Voice' : 'Actor', c.character, i));
    (t.director || '').split(', ').filter(Boolean).forEach((n) => add(n, t, t.type === 'tv' ? 'Creator' : 'Director', '', 0));
  }
  return snapPeople;
}
const snapExtra = (id) => {
  snap.peopleById ||= new Map((snap.people || []).map((x) => [x.id, x]));
  return snap.peopleById.get(id) || {};
};
const snapCard = (p) => ({ id: p.id, name: p.name, department: Object.entries(p.roles).sort((a, b) => b[1] * (b[0] === 'Directing' ? 3 : 1) - a[1] * (a[0] === 'Directing' ? 3 : 1))[0][0], photo: snapExtra(p.id).photo || '', credits: p.credits.length });

export function peopleAvailable() {
  return (active === 'kinora' && meta?.people) || active === 'snapshot';
}

export async function person(id) {
  if (active === 'kinora') {
    return orBundled(() => rt(`/person/${id}`), snapshotPerson)(id).catch((err) => { throw err.status === 404 ? new Error('No one by that name in the catalog.') : err; });
  }
  if (active === 'snapshot') return snapshotPerson(id);
  throw new Error('Person pages need the Kinora catalog.');
}

async function snapshotPerson(id) {
  const p = snapshotPeople().get(id);
  if (!p) throw notKept('person');
  const credits = p.credits.map((c) => ({ ...c, media: snapMedia(c.t) })).sort((a, b) => (b.media.date || '').localeCompare(a.media.date || ''));
  const knownFor = [...new Map([...p.credits].sort((a, b) => b.t.popularity - a.t.popularity).map((c) => [c.t.id, snapMedia(c.t)])).values()].slice(0, 8);
  const shared = new Map();
  for (const c of p.credits) {
    for (const o of [...(c.t.cast || []).map((x) => x.name), ...(c.t.director || '').split(', ')]) {
      const oid = o && personSlug(o, c.t.ext?.who);
      if (!o || oid === id) continue;
      shared.set(oid, { name: o, n: (shared.get(oid)?.n || 0) + 1 });
    }
  }
  const genres = {};
  for (const c of credits) for (const g of c.media.genres || []) genres[g] = (genres[g] || 0) + 1;
  const years = credits.map((c) => c.media.year).filter(Boolean);
  const x = snapExtra(id);
  return {
    ...snapCard(p), description: x.description || '', bio: x.bio || '', occupations: x.occupations || [], born: x.born || '', died: x.died || '',
    birthplace: x.birthplace || '', photoCredit: x.photoCredit || '',
    links: { wikipedia: x.enwiki ? `https://en.wikipedia.org/wiki/${encodeURIComponent(x.enwiki.replace(/ /g, '_'))}` : '', wikidata: x.qid ? `https://www.wikidata.org/wiki/${x.qid}` : '' },
    stats: {
      titles: new Set(credits.map((c) => c.media.id)).size,
      movies: new Set(credits.filter((c) => c.media.type === 'movie').map((c) => c.media.id)).size,
      shows: new Set(credits.filter((c) => c.media.type === 'tv').map((c) => c.media.id)).size,
      firstYear: years.length ? Math.min(...years) : null, lastYear: years.length ? Math.max(...years) : null,
      genres: Object.entries(genres).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, count]) => ({ name, count })),
    },
    knownFor, credits,
    collaborators: [...shared].filter(([, { n }]) => n >= 2).sort((a, b) => b[1].n - a[1].n).slice(0, 12)
      .map(([id, { name, n }]) => ({ id, name, department: '', photo: snapExtra(id).photo || '', shared: n })),
  };
}

export async function popularPeople(opts = {}) {
  const { department = '', page = 1 } = opts;
  if (active === 'kinora') return orBundled(() => rt('/people', { department, page }), snapshotTopPeople)(opts);
  if (active === 'snapshot') return snapshotTopPeople(opts);
  return { items: [], totalPages: 1 };
}

async function snapshotTopPeople({ department = '', page = 1 }) {
  let all = [...snapshotPeople().values()].map((p) => ({ ...snapCard(p), score: p.score })).sort((a, b) => b.score - a.score);
  if (department) all = all.filter((p) => p.department === department);
  const size = 30, pg = Math.max(1, Number(page) || 1);
  return { items: all.slice((pg - 1) * size, pg * size), totalPages: Math.max(1, Math.ceil(all.length / size)) };
}
