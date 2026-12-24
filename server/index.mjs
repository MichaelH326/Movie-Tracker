#!/usr/bin/env node
// Kinora server: serves the web app, a read-only JSON API over the open-data catalog, and library sync.
//   npm run serve   →  http://localhost:8787  (PORT, KINORA_DB to override)
//
// API (all GET, JSON, CORS-enabled for the browser extension):
//   /api/meta                                   counts, build time, sources and licenses
//   /api/genres?type=movie
//   /api/section/:type/:key?page=               popular | acclaimed | recent | upcoming | classics | airing | top_rated
//   /api/discover/:type?genre=&sort=&page=      sort: popularity | newest | oldest | title | rating
//   /api/search?q=&types=movie,tv&typos=&page=  typos=0: only what matches as typed
//   /api/title/:id                              full record + recommendations + attribution
//   /api/find/imdb/:tt
//   /api/sync                                   POST: synced libraries (server/sync.mjs)
//   /api/watched                                POST: what videos are, from the browser extension (server/watched.mjs)
//   /api/poll                                   POST: party polls (server/polls.mjs)
//   /api/match                                  POST: many titles looked up at once (server/find.mjs)
//   /api/calendar/:code                         a poll's party as a calendar file
// and /film/:id, /list and /poll/:code, the pages behind shared links (server/open.mjs)
import { likeness, traits, weight, TONGUE } from '../web/js/similar.js';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { openDb, getMeta, LICENSES, DB_PATH } from './db.mjs';
import { coversEnabled, lookupCovers, storeCovers, pendingCoverRows } from './covers.mjs';
import { PEOPLE_SCHEMA, personId, popularPeople, personCard, personDetail } from './people.mjs';
import { openSync, MAX_BODY } from './sync.mjs';
import { openPolls, MAX_POLL_BODY } from './polls.mjs';
import { openWatched, MAX_WATCHED_BODY } from './watched.mjs';
import { openFind, MAX_FIND_BODY } from './find.mjs';
import { openPage, SHARED_LINK } from './open.mjs';
import { LANGUAGES, SUBGENRE_NAMES } from '../scripts/ingest/genres.mjs';
import { titleDoc, personDoc, searchDocs } from '../web/js/match.js';

const PORT = Number(process.env.PORT) || 8787;
const WEB = resolve('web');
const PAGE_SIZE = 30;

if (!existsSync(DB_PATH)) {
  console.error(`No catalog at ${DB_PATH}. Build one first: npm run ingest`);
  process.exit(1);
}
const db = openDb();
/** Whether one of the words, with | between them, is in a text, whole. (about_words in web/api/lib.php) */
const aboutWords = (about) => about.slice(0, 300).split(',').slice(0, 12).map((w) => w.replace(/[^\p{L}\p{N} '’-]+/gu, '').trim()).filter((w) => w.length > 2);
const patterns = new Map();
db.function('mentions', { deterministic: true }, (text, words) => {
  if (!patterns.has(words)) { patterns.clear(); patterns.set(words, new RegExp(`(^|[^\\p{L}\\p{N}])(${words || 'no such word'})([^\\p{L}\\p{N}]|$)`, 'iu')); }
  return patterns.get(words).test(text || '') ? 1 : 0;
});
db.exec(PEOPLE_SCHEMA);
const sync = openSync();
const polls = openPolls();
const watched = openWatched();
const find = openFind(db, toMedia);
const hasPeople = () => Boolean(db.prepare('SELECT 1 FROM people LIMIT 1').get());
const photoStmt = db.prepare('SELECT photo FROM people WHERE id = ?');
const photoOf = (id) => photoStmt.get(id)?.photo || '';

/** Episodes in each season, when they count 1, 2, 3. The same as perSeason() in web/js/store.js. */
const perSeason = (seasons) => (seasons.every((x, i) => x.n === i + 1 && x.episodes > 0) ? seasons.map((x) => x.episodes) : []);

// ---------- row → API shape (matches the app's normalized media objects) ----------

function toMedia(r, { full = false } = {}) {
  const m = {
    id: r.id, type: r.type, title: r.title, originalTitle: r.original_title || '', year: r.year, date: r.date || '',
    overview: r.overview || r.description || '', poster: r.poster || '', backdrop: r.backdrop || '',
    genres: JSON.parse(r.genres || '[]'), subgenres: JSON.parse(r.subgenres || '[]'), rating: r.rating || 0, votes: 0,
    runtime: r.runtime || 0, episodes: r.episodes || 0, seasons: r.seasons || 0,
    director: r.director || '',
    tmdbId: r.tmdb_id || '', imdbId: r.imdb_id || '', popularity: r.popularity,
    ratingSource: ratingSourceOf(r),
  };
  if (r.type === 'tv') Object.assign(m, { status: r.status || '', perSeason: perSeason(JSON.parse(r.season_json || '[]')), ahead: (JSON.parse(r.extra || '{}').ahead || []).filter((d) => d >= today()) }); // for a library: whether more is coming, and which episode is S2 E4
  if (!full) return m;
  const { who } = JSON.parse(r.extra || '{}');
  return {
    ...m,
    description: r.description || '',
    director: r.director || '',
    cast: JSON.parse(r.cast_json || '[]').map((c) => ({ ...c, personId: personId(c.name, who), photo: photoOf(personId(c.name, who)) || c.photo || '' })),
    crew: (r.director || '').split(', ').filter(Boolean).map((name) => ({ name, role: r.type === 'tv' ? 'Creator' : 'Director', personId: personId(name, who), photo: photoOf(personId(name, who)) })),
    seasonList: r.season_json ? JSON.parse(r.season_json) : [],
    episodeList: r.episode_json ? JSON.parse(r.episode_json) : [],
    extra: r.extra ? JSON.parse(r.extra) : {},
    format: r.type === 'tv' ? ({ Scripted: 'TV', Animation: 'TV · Animation' }[r.subtype] || r.subtype || 'TV') : 'Movie',
    rankings: rankings(r),
    status: r.status || '',
    network: r.network || '',
    language: r.language || '',
    awards: r.awards || 0,
    ratingSource: ratingSourceOf(r),
    posterCredit: r.poster_credit || '',
    imdbId: r.imdb_id || '',
    links: {
      imdb: r.imdb_id ? `https://www.imdb.com/title/${r.imdb_id}/` : '',
      wikipedia: r.enwiki ? `https://en.wikipedia.org/wiki/${encodeURIComponent(r.enwiki.replace(/ /g, '_'))}` : '',
      wikidata: r.wikidata_id ? `https://www.wikidata.org/wiki/${r.wikidata_id}` : '',
      tvmaze: r.tvmaze_id ? `https://www.tvmaze.com/shows/${r.tvmaze_id}` : '',
    },
    sources: db.prepare('SELECT source, url FROM sources WHERE title_id = ?').all(r.id)
      .map((s) => ({ ...LICENSES[s.source], key: s.source, sourceUrl: s.url })),
  };
}

// Where a 0–100 score comes from. Without one from Metacritic it's worked out (scripts/ingest/extended.mjs).
function ratingSourceOf(r) {
  if (!r.rating) return '';
  if (r.type === 'tv') return 'TVmaze';
  const rv = r.extra ? JSON.parse(r.extra).reviews || {} : {};
  return rv.metacritic != null ? 'Metacritic' : 'Critics';
}

const today = () => new Date().toISOString().slice(0, 10);
const typeOf = (t) => (t === 'tv' ? 'tv' : 'movie');

function paged(where, params, order, page) {
  const p = Math.max(1, Number(page) || 1);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM titles WHERE ${where}`).get(...params).n;
  const rows = db.prepare(`SELECT * FROM titles WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, PAGE_SIZE, (p - 1) * PAGE_SIZE);
  return { items: rows.map((r) => toMedia(r)), page: p, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)), total };
}

const SERIES = "IFNULL(subtype, '') NOT IN ('Talk Show', 'News', 'Game Show', 'Sports', 'Award Show', 'Variety', 'Panel Show')";

// AniList-style rankings: "#3 Most popular all time", "#1 Highest rated 1994". Only ranks worth showing.
function rankings(r) {
  const out = [];
  const rank = (where, params) => db.prepare(`SELECT COUNT(*) + 1 AS n FROM titles WHERE type = ? AND ${where}`).get(r.type, ...params).n;
  const pop = rank('popularity > ?', [r.popularity]);
  if (pop <= 500) out.push({ kind: 'popular', scope: 'all', rank: pop });
  if (r.year) {
    const py = rank('year = ? AND popularity > ?', [r.year, r.popularity]);
    if (py <= 100) out.push({ kind: 'popular', scope: r.year, rank: py });
  }
  if (r.rating) {
    const rr = rank('rating > ? AND popularity >= 60', [r.rating]);
    if (rr <= 500) out.push({ kind: 'rated', scope: 'all', rank: rr });
    if (r.year) {
      const ry = rank('year = ? AND rating > ? AND popularity >= 40', [r.year, r.rating]);
      if (ry <= 100) out.push({ kind: 'rated', scope: r.year, rank: ry });
    }
  }
  return out.sort((a, b) => a.rank - b.rank).slice(0, 4);
}

const inflight = new Map(); // title id -> pending cover lookup

// Shows are rated by TVmaze's visitors, and it doesn't say how many: a few fans can put a new series above The Wire. How
// widely known a show is counts along, and the lists of the best wait until it has been out for a year.
const SETTLED = 'rating + popularity * 0.5 DESC, popularity DESC';
const SECTIONS = {
  movie: {
    popular: ["type = 'movie' AND date <= ?", () => [today()], 'popularity DESC'],
    recent: ["type = 'movie' AND date <= ? AND date >= ? AND popularity >= 50", () => [today(), shiftYears(-2)], 'date DESC'],
    upcoming: ["type = 'movie' AND date > ?", () => [today()], 'popularity DESC, date ASC'],
    acclaimed: ["type = 'movie' AND awards > 0 AND popularity >= 40", () => [], 'MIN(awards, 20) * popularity DESC'],
    classics: ["type = 'movie' AND year < 1980", () => [], 'popularity DESC'],
  },
  // Curated show lists leave out talk, news, game, sports and award shows (still searchable).
  tv: {
    popular: [`type = 'tv' AND date <= ? AND ${SERIES}`, () => [today()], 'popularity DESC, rating IS NULL, rating DESC'],
    airing: [`type = 'tv' AND status = 'Running' AND ${SERIES}`, () => [], 'popularity DESC, rating IS NULL, rating DESC'],
    top_rated: [`type = 'tv' AND rating IS NOT NULL AND popularity >= 75 AND ${SERIES} AND IFNULL(subtype, '') != 'Reality' AND date <= ?`, () => [shiftYears(-1)], SETTLED],
    recent: [`type = 'tv' AND date >= ? AND date <= ? AND ${SERIES}`, () => [shiftYears(-2), today()], 'popularity DESC'],
    classics: [`type = 'tv' AND year < 2000 AND ${SERIES}`, () => [], 'popularity DESC'],
  },
};
function shiftYears(n) {
  const d = new Date();
  d.setFullYear(d.getFullYear() + n);
  return d.toISOString().slice(0, 10);
}

const SORTS = {
  popularity: 'popularity DESC',
  newest: 'date IS NULL, date DESC',
  oldest: 'date IS NULL, date ASC',
  title: 'title COLLATE NOCASE ASC',
  rating: 'rating IS NULL, popularity < 60, rating DESC, popularity DESC',
};

// Every title and person, ready for match.js. Read again when an ingest (another connection) has changed the catalog.
let index = null;
function searchIndex() {
  const version = db.prepare('PRAGMA data_version').get().data_version;
  if (index?.version === version) return index;
  const titles = db.prepare(`SELECT id, type, title, original_title AS originalTitle, year, popularity, director, cast_json, json_extract(extra, '$.altTitles') AS also FROM titles`).all()
    .map(({ director, cast_json, also, ...t }) => titleDoc(t, [director || '', ...JSON.parse(cast_json || '[]').slice(0, 6).map((c) => c.name)], JSON.parse(also || '[]')));
  const people = db.prepare('SELECT id, name, score FROM people').all().map((p) => personDoc(p, p.score));
  return (index = { version, titles, people });
}
function search(q, types, typos, page) {
  const { titles, people } = searchIndex();
  const res = searchDocs(q, titles.filter((d) => types.includes(d.ref.type)), people, { typos, page: Math.max(1, Math.floor(Number(page)) || 1) });
  const title = db.prepare('SELECT * FROM titles WHERE id = ?'), person = db.prepare('SELECT * FROM people WHERE id = ?');
  return { items: res.items.map((t) => toMedia(title.get(t.id))), people: res.people.map((p) => personCard(person.get(p.id))), close: res.close, totalPages: res.totalPages };
}

/** The language each of these titles is in, unless that's English: id → language. */
const tongues = (ids) => new Map(db.prepare(`SELECT title_id, genre FROM title_genres WHERE title_id IN (${ids.map(() => '?').join(',')}) AND genre IN (${LANGUAGES.map(() => '?').join(',')})`)
  .all(...ids, ...LANGUAGES).map((x) => [x.title_id, x.genre]));

function recommendations(r) {
  const own = traits(r, tongues([r.id]).get(r.id)), kinds = [...own.kinds, ...(own.tongue ? [own.tongue] : [])];
  // Candidates: the best of what shares a kind (scored in SQL, so popular titles with partial overlap still make the
  // cut) plus everything by the same director/creator.
  const byKind = kinds.length ? db.prepare(`
    SELECT t.* FROM title_genres g JOIN titles t ON t.id = g.title_id
    WHERE g.genre IN (${kinds.map(() => '?').join(',')}) AND t.type = ? AND t.id != ? GROUP BY t.id
    ORDER BY SUM(CASE g.genre ${kinds.map((k) => `WHEN ? THEN ${k === own.tongue ? TONGUE : weight(k)}`).join(' ')} END) + t.popularity * 0.6 DESC LIMIT 200`).all(...kinds, r.type, r.id, ...kinds) : [];
  const byPerson = own.directors.flatMap((d) => db.prepare(`SELECT * FROM titles
    WHERE type = ? AND id != ? AND director LIKE ? ORDER BY popularity DESC LIMIT 15`).all(r.type, r.id, `%${d}%`));
  const found = new Map([...byKind, ...byPerson].map((x) => [x.id, x]));
  const spoken = own.tongue ? tongues([...found.keys()]) : new Map();
  return [...found.values()].map((x) => [likeness(own, traits(x, spoken.get(x.id))), x]).sort((p, q) => q[0] - p[0]).slice(0, 12).map(([, x]) => toMedia(x));
}

// ---------- routing ----------

const routes = [
  [/^\/api\/meta$/, () => ({
    builtAt: getMeta(db, 'built_at'),
    counts: Object.fromEntries(db.prepare('SELECT type, COUNT(*) AS n FROM titles GROUP BY type').all().map((r) => [r.type, r.n])),
    sources: Object.values(LICENSES),
    covers: coversEnabled(),
    people: hasPeople(),
  })],
  [/^\/api\/people$/, (_, q) => popularPeople(db, { department: q.get('department') || '', page: q.get('page') })],
  [/^\/api\/person\/(person:[a-z0-9-]+)$/, ([id]) => personDetail(db, id, (r) => toMedia(r))],
  // Cover links: served from the catalog. Titles without one are looked up through TMDB's API once (write-through),
  // so later requests never call a third party. /api/covers?ids=movie:Q25188,tv:tvm169
  [/^\/api\/covers$/, async (_, q) => {
    const ids = (q.get('ids') || '').split(',').filter((id) => /^(movie|tv):[\w-]+$/.test(id)).slice(0, 60);
    if (!ids.length) return { covers: {}, enabled: coversEnabled() };
    if (coversEnabled()) {
      const todo = pendingCoverRows(db, ids).filter((r) => !inflight.has(r.id));
      if (todo.length) {
        const job = lookupCovers(todo).then((res) => storeCovers(db, res)).catch((err) => console.error('covers:', err.message));
        for (const r of todo) inflight.set(r.id, job);
        job.finally(() => todo.forEach((r) => inflight.delete(r.id)));
      }
      await Promise.all(ids.map((id) => inflight.get(id)).filter(Boolean));
    }
    const rows = db.prepare(`SELECT id, poster, backdrop FROM titles WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    return { covers: Object.fromEntries(rows.map((r) => [r.id, r.poster || r.backdrop ? { poster: r.poster || '', backdrop: r.backdrop || '' } : null])), enabled: coversEnabled() };
  }],
  // Genres and subgenres with title counts and the posters of their three most popular titles (for genre tiles).
  [/^\/api\/genres$/, (_, q) => {
    const type = typeOf(q.get('type'));
    const posters = {};
    for (const r of db.prepare(`SELECT genre, poster FROM (SELECT g.genre, t.poster, ROW_NUMBER() OVER (PARTITION BY g.genre ORDER BY t.popularity DESC) AS rn
        FROM title_genres g JOIN titles t ON t.id = g.title_id WHERE t.type = ? AND t.poster IS NOT NULL) WHERE rn <= 3`).all(type)) (posters[r.genre] ||= []).push(r.poster);
    return db.prepare(`SELECT genre, COUNT(*) AS n FROM title_genres g JOIN titles t ON t.id = g.title_id
      WHERE t.type = ? GROUP BY genre ORDER BY genre`).all(type).map((g) => ({
      id: g.genre, name: g.genre, count: g.n, kind: SUBGENRE_NAMES.includes(g.genre) ? 'subgenre' : LANGUAGES.includes(g.genre) ? 'language' : 'genre', posters: posters[g.genre] || [],
    }));
  }],
  [/^\/api\/section\/(movie|tv)\/(\w+)$/, ([type, key], q) => {
    const s = SECTIONS[type][key];
    if (!s) return null;
    return paged(s[0], s[1](), s[2], q.get('page'));
  }],
  [/^\/api\/discover\/(movie|tv)$/, ([type], q) => {
    const genre = q.get('genre'), year = Number(q.get('year')) || 0, decade = Number(q.get('decade')) || 0;
    const where = ['type = ?'], params = [type];
    for (const name of [genre, q.get('language')]) if (name) { where.push('id IN (SELECT title_id FROM title_genres WHERE genre = ?)'); params.push(name); }
    if (q.get('about')) { where.push('mentions(overview, ?)'); params.push(aboutWords(q.get('about')).join('|')); }
    if (year) { where.push('year = ?'); params.push(year); }
    else if (decade) { where.push('year >= ? AND year < ?'); params.push(decade, decade + 10); }
    if (q.get('status') === 'upcoming') { where.push('date > ?'); params.push(today()); }
    if (q.get('status') === 'released') { where.push('date <= ?'); params.push(today()); }
    if (q.get('status') === 'airing') where.push("status = 'Running'");
    return paged(where.join(' AND '), params, type === 'tv' && q.get('sort') === 'rating' ? `rating IS NULL, popularity < 60, ${SETTLED}` : SORTS[q.get('sort')] || SORTS.popularity, q.get('page'));
  }],
  [/^\/api\/top\/(movie|tv)$/, ([type], q) => {
    // MAL-style Top lists. "rated" needs a score; fall back to popularity when the catalog has none.
    const hasRatings = db.prepare('SELECT 1 FROM titles WHERE type = ? AND rating IS NOT NULL LIMIT 1').get(type);
    const by = q.get('by') === 'rated' && hasRatings ? 'rated' : 'popular';
    const series = type === 'tv' ? ` AND ${SERIES}` : '';
    const res = by === 'rated'
      ? paged(`type = ? AND rating IS NOT NULL AND popularity >= 60${series}${type === 'tv' ? ' AND date <= ?' : ''}`, type === 'tv' ? [type, shiftYears(-1)] : [type], type === 'tv' ? SETTLED : 'rating DESC, popularity DESC', q.get('page'))
      : paged(`type = ? AND date <= ?${series}`, [type, today()], 'popularity DESC, awards DESC', q.get('page'));
    return { ...res, by, hasRatings: Boolean(hasRatings) };
  }],
  [/^\/api\/search$/, (_, q) => {
    const types = (q.get('types') || 'movie').split(',').filter((t) => t === 'movie' || t === 'tv');
    return search(q.get('q') || '', types.length ? types : ['movie'], q.get('typos') !== '0', q.get('page'));
  }],
  [/^\/api\/title\/((?:movie|tv):[\w-]+)$/, ([id]) => {
    const r = db.prepare('SELECT * FROM titles WHERE id = ?').get(id);
    return r ? { ...toMedia(r, { full: true }), recommendations: recommendations(r) } : null;
  }],
  // Several titles by id, in the order asked (the app's trending row). /api/titles?ids=movie:Q1,tv:tvm2
  [/^\/api\/titles$/, (_, q) => {
    const ids = (q.get('ids') || '').split(',').filter((id) => /^(movie|tv):[\w-]+$/.test(id)).slice(0, 60);
    if (!ids.length) return { items: [] };
    const rows = new Map(db.prepare(`SELECT * FROM titles WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => [r.id, r]));
    return { items: ids.filter((id) => rows.has(id)).map((id) => toMedia(rows.get(id))) };
  }],
  [/^\/api\/find\/imdb\/(tt\d+)$/, ([imdb]) => {
    const r = db.prepare('SELECT * FROM titles WHERE imdb_id = ? ORDER BY popularity DESC LIMIT 1').get(imdb);
    return r ? toMedia(r) : null;
  }],
];

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'access-control-allow-origin': '*', ...headers });
  res.end(body);
}

/** The address of whoever asks. Behind a proxy on the same machine, that proxy knows. */
const whose = (req) => (/^(::1|(::ffff:)?127\.0\.0\.1)$/.test(req.socket.remoteAddress || '') && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress || '';

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return send(res, 204, '', { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type' });
  const posted = { '/api/sync': [sync, MAX_BODY], '/api/poll': [polls.handle, MAX_POLL_BODY], '/api/match': [find, MAX_FIND_BODY], '/api/watched': [watched, MAX_WATCHED_BODY] }[url.pathname];
  if (posted && req.method === 'POST') {
    const [handle, most] = posted;
    const parts = [];
    let size = 0;
    for await (const part of req) { if ((size += part.length) <= most) parts.push(part); }
    let out;
    try { out = size > most ? [413, { error: 'big' }] : await handle(Buffer.concat(parts).toString(), whose(req)); }
    catch (err) { console.error(err); out = [500, { error: 'Server error' }]; }
    return send(res, out[0], JSON.stringify(out[1]), { 'content-type': 'application/json', 'cache-control': 'no-store' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

  const shared = url.pathname.match(SHARED_LINK);
  if (shared) {
    const titles = (ids) => ids.map((id) => db.prepare('SELECT title, year, overview, description, poster FROM titles WHERE id = ?').get(id)).filter(Boolean);
    return send(res, 200, openPage(shared[1], url.searchParams, { titles, poll: polls.read }), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  }

  const party = url.pathname.match(/^\/api\/calendar\/([0-9A-HJKMNP-TV-Z]{8})$/);
  if (party) {
    const file = polls.calendar(party[1], /^[\w.:-]+$/.test(req.headers.host || '') ? req.headers.host : 'kinora');
    return file ? send(res, 200, file, { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="movie-night.ics"', 'cache-control': 'no-cache' }) : send(res, 404, '{"error":"unknown"}', { 'content-type': 'application/json' });
  }

  if (url.pathname.startsWith('/api/')) {
    for (const [re, handler] of routes) {
      const m = url.pathname.match(re);
      if (!m) continue;
      try {
        const out = await handler(m.slice(1), url.searchParams);
        if (out === null) return send(res, 404, JSON.stringify({ error: 'Not found' }), { 'content-type': 'application/json' });
        const maxAge = 300;
        return send(res, 200, JSON.stringify(out), { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}` });
      } catch (err) {
        console.error(err);
        return send(res, 500, JSON.stringify({ error: 'Server error' }), { 'content-type': 'application/json' });
      }
    }
    return send(res, 404, JSON.stringify({ error: 'Unknown endpoint' }), { 'content-type': 'application/json' });
  }

  // Static web app
  try {
    let file = join(WEB, normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(WEB)) throw new Error('forbidden');
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    send(res, 200, await readFile(file), { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  } catch {
    send(res, 404, 'Not found', { 'content-type': 'text/plain' });
  }
}).listen(PORT, () => console.log(`Kinora: http://localhost:${PORT}  (catalog: ${DB_PATH})`));
