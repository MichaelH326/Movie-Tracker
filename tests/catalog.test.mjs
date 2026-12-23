// Catalog tests: genre normalization, and the API server against a small fixture database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criticScore } from '../scripts/ingest/extended.mjs';
import { normalizeGenres, leadGenres, genresOf, isAnime } from '../scripts/ingest/genres.mjs';
import { openDb, upsertTitle, recordSource, rebuildSearch } from '../server/db.mjs';
import { buildPeople, personId } from '../server/people.mjs';

test('genres: fine-grained labels map to a short, distinctive list', () => {
  assert.deepEqual(
    normalizeGenres(['science fiction film', 'heist film', 'action film', 'thriller film', 'drama film', 'adventure film', 'mystery film']),
    ['Science Fiction', 'Crime', 'Mystery', 'Thriller'],
  );
  assert.deepEqual(normalizeGenres(['Science-Fiction', 'Drama']), ['Science Fiction', 'Drama']); // TVmaze spelling
  assert.deepEqual(normalizeGenres(['animated feature film', 'musical film']), ['Animation', 'Music']);
  assert.deepEqual(normalizeGenres([]), []);
});

const dir = mkdtempSync(join(tmpdir(), 'kinora-test-'));
const dbPath = join(dir, 'test.db');
const PORT = 18000 + Math.floor(Math.random() * 1000);
const base = `http://localhost:${PORT}/api`;
let server;

before(async () => {
  const db = openDb(dbPath);
  upsertTitle(db, { id: 'movie:Q25188', type: 'movie', title: 'Inception', year: 2010, date: '2010-07-08', runtime: 148,
    genres: ['Science Fiction', 'Thriller'], director: 'Christopher Nolan', cast: [{ name: 'Leonardo DiCaprio', character: 'Cobb' }],
    popularity: 93, awards: 7, imdb_id: 'tt1375666', wikidata_id: 'Q25188', enwiki: 'Inception' });
  upsertTitle(db, { id: 'movie:Q13417189', type: 'movie', title: 'Interstellar', year: 2014, date: '2014-10-26', runtime: 169,
    genres: ['Science Fiction', 'Drama'], director: 'Christopher Nolan', popularity: 90, wikidata_id: 'Q13417189' });
  upsertTitle(db, { id: 'movie:Q1', type: 'movie', title: 'Future Film', year: 2099, date: '2099-01-01', genres: ['Drama'], popularity: 10 });
  upsertTitle(db, { id: 'tv:tvm169', type: 'tv', title: 'Breaking Bad', year: 2008, date: '2008-01-20', runtime: 60, episodes: 62, seasons: 5,
    genres: ['Crime', 'Drama'], popularity: 99, rating: 92, status: 'Ended', imdb_id: 'tt0903747', tvmaze_id: 169 });
  recordSource(db, 'movie:Q25188', 'wikidata', 'Q25188', 'https://www.wikidata.org/wiki/Q25188');
  recordSource(db, 'movie:Q25188', 'wikipedia', '1', 'https://en.wikipedia.org/wiki/Inception');
  rebuildSearch(db);
  buildPeople(db);
  db.close();

  server = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, KINORA_DB: dbPath, PORT: String(PORT), NODE_NO_WARNINGS: '1' }, stdio: 'pipe' });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => d.toString().includes('http://localhost') && resolve());
    server.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
});

after(() => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
});

const match = async (body) => {
  const res = await fetch(base + '/match', { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

test('api: many titles are looked up at once, by IMDb id or by name and year', async () => {
  const { status, body } = await match({ titles: [
    { title: 'Inception', year: '2010', type: 'movie' }, { title: 'INCEPTION!', year: '2011', type: 'movie' }, { title: 'Inception', year: '2015', type: 'movie' },
    { imdb: 'tt0903747', title: 'Something else', year: '1990', type: 'tv' }, { title: 'The Interstellar' }, { title: 'Breaking Bad', type: 'movie' }, { title: '???' }, null,
  ] });
  assert.equal(status, 200);
  assert.deepEqual(body.items.map((m) => m?.id || null), ['movie:Q25188', 'movie:Q25188', null, 'tv:tvm169', 'movie:Q13417189', null, null, null]);
  assert.equal(body.items[0].title, 'Inception');
  assert.equal((await match({ titles: [] })).status, 400);
  assert.equal((await match({ titles: Array(201).fill({ title: 'x' }) })).status, 400);
});

const get = async (path) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json(), cors: res.headers.get('access-control-allow-origin') };
};

test('api: meta lists counts and licenses', async () => {
  const { body, cors } = await get('/meta');
  assert.deepEqual(body.counts, { movie: 3, tv: 1 });
  assert.ok(body.sources.some((s) => s.license === 'CC0 1.0'));
  assert.equal(cors, '*');
});

test('api: search matches prefixes and people, filtered by type', async () => {
  assert.deepEqual((await get('/search?q=incep')).body.items.map((i) => i.title), ['Inception']);
  assert.deepEqual((await get('/search?q=nolan')).body.items.map((i) => i.title).sort(), ['Inception', 'Interstellar']);
  assert.deepEqual((await get('/search?q=breaking')).body.items, []); // shows not requested
  assert.equal((await get('/search?q=breaking&types=movie,tv')).body.items[0].title, 'Breaking Bad');
});

test('api: sections split released and upcoming', async () => {
  const popular = (await get('/section/movie/popular')).body.items.map((i) => i.title);
  assert.deepEqual(popular, ['Inception', 'Interstellar']);
  assert.deepEqual((await get('/section/movie/upcoming')).body.items.map((i) => i.title), ['Future Film']);
});

test('api: title detail includes attribution and recommendations', async () => {
  const { body } = await get('/title/movie:Q25188');
  assert.equal(body.director, 'Christopher Nolan');
  assert.equal(body.links.imdb, 'https://www.imdb.com/title/tt1375666/');
  assert.deepEqual(body.sources.map((s) => s.key).sort(), ['wikidata', 'wikipedia']);
  assert.equal(body.recommendations[0].title, 'Interstellar');
  assert.equal((await get('/title/movie:Q999')).status, 404);
});

test('api: discover by genre and IMDb lookup', async () => {
  assert.deepEqual((await get('/discover/movie?genre=Thriller')).body.items.map((i) => i.title), ['Inception']);
  const about = async (words) => (await get(`/discover/movie?about=${encodeURIComponent(words)}`)).body.items.length;
  assert.deepEqual([await about('no such thing'), await about('.*'), await about('|')], [0, 0, 0]);
  assert.equal((await get('/find/imdb/tt0903747')).body.id, 'tv:tvm169');
});

test('people: ids are stable slugs', () => {
  assert.equal(personId('Christopher Nolan'), 'person:christopher-nolan');
  assert.equal(personId('Penélope Cruz'), 'person:penelope-cruz');
  assert.equal(personId("Lupita Nyong'o"), 'person:lupita-nyongo');
});

test('api: person page has filmography, known for and collaborators', async () => {
  const { body } = await get('/person/person:christopher-nolan');
  assert.equal(body.name, 'Christopher Nolan');
  assert.equal(body.department, 'Directing');
  assert.deepEqual(body.knownFor.map((m) => m.title), ['Inception', 'Interstellar']);
  assert.equal(body.credits.length, 2);
  assert.equal(body.credits[0].role, 'Director');
  assert.equal(body.stats.firstYear, 2010);
  const actor = await get('/person/person:leonardo-dicaprio');
  assert.equal(actor.body.credits[0].character, 'Cobb');
  assert.equal(actor.body.collaborators.length, 0); // only one shared title, below the threshold
  assert.equal((await get('/person/person:nobody')).status, 404);
});

test('api: search forgives typos, spacing and a year', async () => {
  const { body } = await get('/search?q=intersteler');
  assert.deepEqual([body.items.map((i) => i.title), body.close], [['Interstellar'], true]);
  assert.deepEqual((await get('/search?q=intersteler&typos=0')).body, { items: [], people: [], close: false, totalPages: 1 });
  assert.equal((await get('/search?q=inter+stellar')).body.items[0].title, 'Interstellar');
  assert.deepEqual((await get('/search?q=nolan+2010')).body.items.map((i) => i.title), ['Inception']);
});

test('api: people ranking, search, and person ids on title pages', async () => {
  const { body } = await get('/people');
  assert.equal(body.items[0].name, 'Christopher Nolan'); // two popular films outrank one
  assert.deepEqual((await get('/people?department=Acting')).body.items.map((p) => p.name), ['Leonardo DiCaprio']);
  assert.deepEqual((await get('/search?q=dicap')).body.people.map((p) => p.name), ['Leonardo DiCaprio']);
  const title = (await get('/title/movie:Q25188')).body;
  assert.equal(title.cast[0].personId, 'person:leonardo-dicaprio');
  assert.equal(title.crew[0].personId, 'person:christopher-nolan');
});

test('what a summary calls a film settles its genres', () => {
  const settle = (overview, listed) => genresOf(leadGenres(overview), listed);
  assert.deepEqual(settle('Alien is a 1979 science fiction horror film directed by Ridley Scott, a war of nerves.', ['Horror', 'Science Fiction', 'Thriller', 'Action']), ['Science Fiction', 'Horror', 'Thriller']);
  assert.deepEqual(settle('Monsters, Inc. is a 2001 American animated fantasy comedy film directed by Pete Docter.', ['Animation', 'Horror', 'Fantasy', 'Comedy']), ['Animation', 'Fantasy', 'Comedy']);
  assert.deepEqual(settle('Star Wars is a 1977 American epic space opera film written by George Lucas.', ['Science Fiction', 'Action', 'Adventure']), ['Science Fiction', 'Action', 'Adventure']);
  assert.deepEqual(settle('Presumed Innocent is a 1990 American legal thriller based on the 1987 romance novel.', ['Mystery']), ['Crime', 'Thriller', 'Mystery']);
  assert.deepEqual(settle('Up is a 2009 film directed by Pete Docter.', ['Adventure', 'Horror']), ['Adventure', 'Horror'], 'nothing said: as listed');
  assert.deepEqual(settle(null, ['Drama']), ['Drama']);
});

test('one score from two kinds of critics', () => {
  assert.equal(criticScore({ metacritic: 74, rottenTomatoes: 87 }), 74);
  assert.equal(criticScore({ rottenTomatoes: 100 }), 85);
  assert.equal(criticScore({ rottenTomatoes: 50 }), 50);
  assert.equal(criticScore({ rottenTomatoes: 0 }), 22);
  assert.equal(criticScore({}), null);
  assert.equal(criticScore(undefined), null);
});

test('an animated film in Japanese is anime, one that was drawn in Japan for someone else isn’t', () => {
  const film = (languages, overview = '') => ({ type: 'movie', genres: '["Animation"]', extra: JSON.stringify({ languages }), overview });
  assert.ok(isAnime(film(['Japanese'])));
  assert.ok(isAnime(film([], 'Akira is a 1988 Japanese adult animated cyberpunk action film.')));
  assert.ok(!isAnime(film(['English', 'Japanese'], 'The Animatrix is a 2003 anthology.')));
  assert.ok(!isAnime({ ...film(['Japanese']), genres: '["Drama"]' }));
});
