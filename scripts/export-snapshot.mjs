#!/usr/bin/env node
// Export the most popular titles from the catalog into web/data/snapshot.json, so the app has real data
// (summaries, genres, cast, recommendations) with no server: static hosting, the extension offline, previews.
//   npm run snapshot -- --movies 400 --shows 150
import { SUBGENRE_NAMES } from './ingest/genres.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { openDb, LICENSES, getMeta } from '../server/db.mjs';
import { PEOPLE_SCHEMA, personId } from '../server/people.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };

const db = openDb();
const today = new Date().toISOString().slice(0, 10);
const SERIES = "IFNULL(subtype, '') NOT IN ('Talk Show', 'News', 'Game Show', 'Sports', 'Award Show', 'Variety', 'Panel Show')";
const movies = db.prepare(`SELECT * FROM titles WHERE type = 'movie' AND overview IS NOT NULL AND date <= ? ORDER BY popularity DESC, awards DESC LIMIT ?`).all(today, opt('movies', 400));
const upcoming = db.prepare(`SELECT * FROM titles WHERE type = 'movie' AND date > ? ORDER BY popularity DESC LIMIT 24`).all(today);
// Films out in the last 18 months: what "Trending now" (recent Wikipedia pageviews) mostly shows.
const since = new Date(Date.now() - 548 * 864e5).toISOString().slice(0, 10);
const recentFilms = db.prepare(`SELECT * FROM titles WHERE type = 'movie' AND overview IS NOT NULL AND date > ? AND date <= ? ORDER BY popularity DESC LIMIT ?`).all(since, today, opt('recent', 150));
const shows = db.prepare(`SELECT * FROM titles WHERE type = 'tv' AND overview IS NOT NULL AND ${SERIES} ORDER BY popularity DESC, rating DESC LIMIT ?`).all(opt('shows', 150));

const srcStmt = db.prepare('SELECT source, url FROM sources WHERE title_id = ?');
// Wikimedia serves the same thumbnails from upload.wikimedia.org; use that one host everywhere.
const img = (u) => (u ? u.replace('//thumb.wikimedia.org/', '//upload.wikimedia.org/') : undefined);
const trim = (text, n) => (text && text.length > n ? text.slice(0, text.lastIndexOf(' ', n)) + '…' : text || '');

// The best-known people always make it in, with their six best-known titles so their pages have a filmography
// (six, not four: voice roles in big animated films would otherwise crowd out live-action work).
db.exec(PEOPLE_SCHEMA);
const stars = db.prepare('SELECT id FROM people WHERE photo IS NOT NULL OR description IS NOT NULL ORDER BY score DESC LIMIT ?').all(opt('stars', 300)).map((r) => r.id);
const starSet = new Set(stars);
const picked = new Set([...movies, ...upcoming, ...shows].map((r) => r.id));
const recent = recentFilms.filter((r) => !picked.has(r.id) && picked.add(r.id));
const starTitles = db.prepare(`SELECT t.* FROM credits c JOIN titles t ON t.id = c.title_id
  WHERE c.person_id = ? AND t.overview IS NOT NULL AND t.date <= ? GROUP BY t.id ORDER BY t.popularity DESC, t.awards DESC LIMIT 6`);
const extraTitles = [];
for (const id of stars) for (const r of starTitles.all(id, today)) if (!picked.has(r.id)) { picked.add(r.id); extraTitles.push(r); }
// Leads plus any stars; voice casts of animated films are kept whole (up to 14), they're the whole cast.
const castOf = (r) => JSON.parse(r.cast_json || '[]').filter((c, i) => i < 8 || (c.voice && i < 14) || starSet.has(personId(c.name, JSON.parse(r.extra || '{}').who))).slice(0, 14);

const titles = [...movies, ...upcoming, ...recent, ...shows, ...extraTitles].map((r) => ({
  id: r.id, type: r.type, title: r.title, originalTitle: r.original_title || undefined, year: r.year, date: r.date || undefined,
  overview: trim(r.overview || r.description, 700), genres: JSON.parse(r.genres || '[]'), subgenres: r.subgenres ? JSON.parse(r.subgenres) : undefined, director: r.director || undefined,
  cast: castOf(r).map(({ name, character, voice }) => ({ name, character, ...(voice ? { voice: true } : {}) })),
  runtime: r.runtime || undefined, episodes: r.episodes || undefined, seasons: r.seasons || undefined,
  seasonList: r.season_json ? JSON.parse(r.season_json) : undefined,
  status: r.status || undefined, network: r.network || undefined, rating: r.rating || undefined, awards: r.awards || undefined,
  popularity: r.popularity, poster: img(r.poster), posterCredit: r.poster_credit || undefined, backdrop: r.backdrop || undefined,
  imdbId: r.imdb_id || undefined, tmdbId: r.tmdb_id || undefined, enwiki: r.enwiki || undefined, wikidataId: r.wikidata_id || undefined, tvmazeId: r.tvmaze_id || undefined,
  sources: srcStmt.all(r.id).map((s) => [s.source, s.url]),
  ...(() => {
    const x = r.extra ? JSON.parse(r.extra) : {};
    const list = (a, n) => (a?.length ? a.slice(0, n) : undefined);
    // Title-page facts from the extended pass, kept compact (lists capped, empty fields left out).
    const ext = Object.fromEntries(Object.entries({
      reviews: x.reviews && (x.reviews.rottenTomatoes != null || x.reviews.metacritic != null) ? x.reviews : undefined,
      studios: list(x.studios, 4), settings: list(x.settings, 4), source: list(x.source, 2), countries: list(x.countries, 3),
      languages: list(x.languages, 3), staff: list(x.staff, 10), series: x.series || undefined, prequel: x.prequel || undefined,
      sequel: x.sequel || undefined, rating: x.rating || undefined, budget: x.budget || undefined, boxOffice: x.boxOffice || undefined,
      website: x.website || undefined, nominations: x.nominations || undefined, who: x.who,
    }).filter(([, v]) => v !== undefined));
    return {
      also: list(x.altTitles, 5), trailer: x.trailer || undefined, watch: x.watch?.length ? x.watch : undefined, freeVideo: x.freeVideo || undefined,
      ext: Object.keys(ext).length ? ext : undefined,
      ratingSource: r.type === 'movie' && r.rating ? (x.reviews?.metacritic != null ? 'Metacritic' : 'Critics') : undefined,
    };
  })(),
}));

// Enriched details for everyone credited in these titles (photos, dates, bios), most popular first.
const ids = [...new Set(titles.flatMap((t) => [...(t.cast || []).map((c) => c.name), ...(t.director || '').split(', ')].filter(Boolean).map((n) => personId(n, t.ext?.who))))];
const pstmt = db.prepare('SELECT * FROM people WHERE id = ? AND (photo IS NOT NULL OR description IS NOT NULL)');
const people = ids.map((id) => pstmt.get(id)).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, opt('people', 5000)).map((p) => ({
  id: p.id, photo: img(p.photo), photoCredit: p.photo_credit || undefined, description: p.description || undefined,
  born: p.born || undefined, died: p.died || undefined, birthplace: p.birthplace || undefined,
  occupations: p.occupations ? JSON.parse(p.occupations) : undefined, bio: p.bio ? trim(p.bio, 380) : undefined,
  enwiki: p.enwiki || undefined, qid: p.qid || undefined,
}));

mkdirSync('web/data', { recursive: true });
const out = { builtAt: getMeta(db, 'built_at'), exportedAt: new Date().toISOString(), licenses: LICENSES, subgenres: SUBGENRE_NAMES, titles, people };
writeFileSync('web/data/snapshot.json', JSON.stringify(out));
console.log(`web/data/snapshot.json: ${titles.filter((t) => t.type === 'movie').length} movies, ${titles.filter((t) => t.type === 'tv').length} shows, ${people.length} people, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
