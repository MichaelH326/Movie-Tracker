#!/usr/bin/env node
// Export the most popular titles from the catalog into web/data/snapshot.json, so the app has real data
// (summaries, genres, cast, recommendations) with no server: static hosting, the extension offline, previews.
//   npm run snapshot -- --movies 400 --shows 150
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
const shows = db.prepare(`SELECT * FROM titles WHERE type = 'tv' AND overview IS NOT NULL AND ${SERIES} ORDER BY popularity DESC, rating DESC LIMIT ?`).all(opt('shows', 150));

const srcStmt = db.prepare('SELECT source, url FROM sources WHERE title_id = ?');
const trim = (text, n) => (text && text.length > n ? text.slice(0, text.lastIndexOf(' ', n)) + '…' : text || '');

const titles = [...movies, ...upcoming, ...shows].map((r) => ({
  id: r.id, type: r.type, title: r.title, originalTitle: r.original_title || undefined, year: r.year, date: r.date || undefined,
  overview: trim(r.overview || r.description, 700), genres: JSON.parse(r.genres || '[]'), director: r.director || undefined,
  cast: JSON.parse(r.cast_json || '[]').slice(0, 8).map(({ name, character }) => ({ name, character })),
  runtime: r.runtime || undefined, episodes: r.episodes || undefined, seasons: r.seasons || undefined,
  seasonList: r.season_json ? JSON.parse(r.season_json) : undefined,
  status: r.status || undefined, network: r.network || undefined, rating: r.rating || undefined, awards: r.awards || undefined,
  popularity: r.popularity, poster: r.poster || undefined, posterCredit: r.poster_credit || undefined, backdrop: r.backdrop || undefined,
  imdbId: r.imdb_id || undefined, tmdbId: r.tmdb_id || undefined, enwiki: r.enwiki || undefined, wikidataId: r.wikidata_id || undefined, tvmazeId: r.tvmaze_id || undefined,
  sources: srcStmt.all(r.id).map((s) => [s.source, s.url]),
  ...(() => { const x = r.extra ? JSON.parse(r.extra) : {}; return { trailer: x.trailer || undefined, watch: x.watch?.length ? x.watch : undefined, freeVideo: x.freeVideo || undefined }; })(),
}));

// Enriched details for the people in these titles (photos, dates, bios), most popular first.
db.exec(PEOPLE_SCHEMA);
const ids = [...new Set(titles.flatMap((t) => [...(t.cast || []).map((c) => c.name), ...(t.director || '').split(', ')]).filter(Boolean).map(personId))];
const pstmt = db.prepare('SELECT * FROM people WHERE id = ? AND (photo IS NOT NULL OR description IS NOT NULL)');
const people = ids.map((id) => pstmt.get(id)).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 600).map((p) => ({
  id: p.id, photo: p.photo || undefined, photoCredit: p.photo_credit || undefined, description: p.description || undefined,
  born: p.born || undefined, died: p.died || undefined, birthplace: p.birthplace || undefined,
  occupations: p.occupations ? JSON.parse(p.occupations) : undefined, bio: p.bio ? trim(p.bio, 380) : undefined,
  enwiki: p.enwiki || undefined, qid: p.qid || undefined,
}));

mkdirSync('web/data', { recursive: true });
const out = { builtAt: getMeta(db, 'built_at'), exportedAt: new Date().toISOString(), licenses: LICENSES, titles, people };
writeFileSync('web/data/snapshot.json', JSON.stringify(out));
console.log(`web/data/snapshot.json: ${movies.length + upcoming.length} movies, ${shows.length} shows, ${people.length} people, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
