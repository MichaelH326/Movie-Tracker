// The daily addition of new films (scripts/fresh.mjs): what it sends to the live tables, which web/api/install.php runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb, upsertTitle, recordSource } from '../server/db.mjs';
import { buildPeople } from '../server/people.mjs';
import { farewells, statements, unDouble, UPDATES } from '../scripts/fresh.mjs';
import { eachTitle } from '../scripts/fill-summaries.mjs';
import { isPoster, posterStatement, withoutPoster } from '../scripts/posters-missing.mjs';
import { COLUMNS, img, inserts, rowsOf } from '../scripts/mysql-rows.mjs';
import { allDates, dropOthers, firstDate } from '../scripts/ingest/wikidata.mjs';

test('a new film goes in whole, and one that is there already keeps what this one doesn’t have', () => {
  const db = openDb(':memory:');
  upsertTitle(db, { id: 'movie:Q1', type: 'movie', title: "It's {P} new\\", year: 2027, date: '2027-01-02', overview: 'One.\n--;;\nTwo.', genres: ['Drama'], director: 'Ana Ruiz', cast: [{ name: 'Zoë Q.', character: 'Her' }], popularity: 40 });
  recordSource(db, 'movie:Q1', 'wikidata', 'Q1', 'https://www.wikidata.org/wiki/Q1');
  buildPeople(db);
  const all = [...statements(db)];
  assert.deepEqual(all.map((s) => s.match(/INTO \{P\}(\w+)/)[1]), ['titles', 'title_genres', 'people', 'credits', 'sources']);
  const [titles, ...others] = all;
  assert.ok(titles.startsWith('INSERT INTO {P}titles') && titles.includes('ON DUPLICATE KEY UPDATE'));
  assert.ok(titles.includes("'It\\'s {P} new\\\\'"), 'quotes and backslashes are escaped');
  assert.ok(!titles.includes('\n--;;\n'), 'a summary can’t end its statement');
  assert.ok(titles.includes('person:zoe-q') && others.join().includes('person:ana-ruiz'));
  assert.ok(others.every((s) => s.startsWith('INSERT IGNORE')), 'people who are there keep their photo and biography');
  for (const column of ['awards', 'backdrop', 'genres']) assert.ok(!UPDATES.titles.includes(`${column} =`), column);
});

test('a film back in cinemas keeps its first release', async (t) => {
  const row = (date, exact = 11) => ({ film: { value: 'http://www.wikidata.org/entity/Q23781155' }, date: { value: `${date}T00:00:00Z` }, exact: { value: String(exact) } });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: { bindings: [row('2019-04-24'), row('2026-09-24')] } }));
  const films = new Map([['Q23781155', { dates: new Set(['2026-09-24']) }]]);
  await allDates(films);
  assert.equal(firstDate(films.get('Q23781155').dates), '2019-04-24');

  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: { bindings: [row('1982-01-01', 9), row('1982-09-01', 10), row('1982-06-25'), row('1990-01-01')] } }));
  await allDates(films);
  assert.equal(firstDate(films.get('Q23781155').dates), '1982-06-25', 'not January 1, which only stands for the year');
  assert.equal(firstDate(['1982', '1982-09', '1983-01-04']), '1982-09');
  assert.equal(firstDate(['1982']), '1982');
  assert.equal(firstDate([]), null);
});

test('a film that Wikidata has twice is there once', () => {
  const db = openDb(':memory:');
  const film = { type: 'movie', title: 'Maatrubhumi', genres: [], imdb_id: 'tt1' };
  upsertTitle(db, { ...film, id: 'movie:Q1', popularity: 60 });
  upsertTitle(db, { ...film, id: 'movie:Q2', popularity: 66 });
  upsertTitle(db, { ...film, id: 'movie:Q3', imdb_id: null, popularity: 1 });
  const [sql] = unDouble(db);
  assert.deepEqual(db.prepare('SELECT id FROM titles ORDER BY id').all().map((r) => r.id), ['movie:Q2', 'movie:Q3']);
  assert.match(sql, /^DELETE n FROM .* WHERE n\.id IN \('movie:Q2'\)$/);
});

test('someone who died: their dates and biography, and nobody else’s', () => {
  assert.deepEqual(farewells([{ qid: 'Q1', article: "Ann O'Dea (actor)", died: '2026-12-01', description: null, bio: "Ann O'Dea was an actor." }]),
    ["UPDATE {P}people SET died = '2026-12-01', description = IFNULL(NULL, description), bio = 'Ann O\\'Dea was an actor.'\n   WHERE id IN ('person:ann-odea', 'person:ann-odea-q1') AND qid = 'Q1'"]);
});

test('a missing summary is filled in, and nothing else in the file changes', () => {
  const db = openDb(':memory:');
  const film = { type: 'movie', genres: [], popularity: 9 };
  upsertTitle(db, { ...film, id: 'movie:Q1', title: "It's (a, 'b')", description: 'x\\', enwiki: "It's" });
  upsertTitle(db, { ...film, id: 'movie:Q2', title: 'Two', overview: 'Has one.', enwiki: 'Two', popularity: 5 });
  const before = [...inserts('titles', COLUMNS.titles, rowsOf(db, 'titles'))].join('\n--;;\n') + '\n';
  const seen = [];
  assert.equal(eachTitle(before, (t) => { seen.push(t); return ''; }), before);
  assert.deepEqual(seen, [{ id: 'movie:Q1', enwiki: "It's", overview: '' }, { id: 'movie:Q2', enwiki: 'Two', overview: 'Has one.' }]);
  const after = eachTitle(before, (t) => (t.overview ? '' : "The film's\nstory."));
  db.prepare('UPDATE titles SET overview = ? WHERE id = ?').run("The film's\nstory.", 'movie:Q1');
  assert.equal(after, [...inserts('titles', COLUMNS.titles, rowsOf(db, 'titles'))].join('\n--;;\n') + '\n');
});

test('a television special isn’t a film when Wikipedia says it’s an episode', () => {
  const db = openDb(':memory:');
  const film = (id, title, overview) => upsertTitle(db, { id, type: 'movie', title, year: 2000, genres: ['Comedy'], overview });
  film('movie:Q1', 'Treehouse of Horror', '"Treehouse of Horror" is the third episode of the second season of The Simpsons.');
  film('movie:Q2', 'A Charlie Brown Christmas', 'A Charlie Brown Christmas is a 1965 animated television special.');
  film('movie:Q3', 'Hysteria', 'Def Leppard are an English rock band formed in Sheffield in 1976.');
  film('movie:Q4', 'This Is Spinal Tap', 'This Is Spinal Tap is a 1984 mockumentary film about a fictional rock band.');
  assert.equal(dropOthers(db), 2);
  assert.deepEqual(db.prepare('SELECT title FROM titles ORDER BY id').all().map((r) => r.title), ['A Charlie Brown Christmas', 'This Is Spinal Tap']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM title_genres').get().n, 2);
});

test('titles without a poster are found, and only those get one', () => {
  const db = openDb(':memory:');
  const film = { type: 'movie', genres: [], popularity: 9 };
  upsertTitle(db, { ...film, id: 'movie:Q1', title: "It's (a, 'b')", enwiki: "It's" });
  upsertTitle(db, { ...film, id: 'movie:Q2', title: 'Two', enwiki: 'Two', poster: 'https://upload.wikimedia.org/two.jpg' });
  upsertTitle(db, { ...film, id: 'tv:tvm3', type: 'tv', title: 'Three' });
  const sql = [...inserts('titles', COLUMNS.titles, rowsOf(db, 'titles'))].join('\n--;;\n') + '\n';
  assert.deepEqual(withoutPoster(sql).sort((a, b) => a.id.localeCompare(b.id)), [{ id: 'movie:Q1', enwiki: "It's" }, { id: 'tv:tvm3', enwiki: '' }]);
  assert.equal(posterStatement({ id: 'movie:Q1', poster: "https://upload.wikimedia.org/It's.jpg", credit: 'c' }),
    "UPDATE {P}titles SET poster = 'https://upload.wikimedia.org/It\\'s.jpg', poster_credit = 'c' WHERE id = 'movie:Q1' AND (poster IS NULL OR poster = '')");
  assert.ok(isPoster('https://upload.wikimedia.org/wikipedia/en/a/ab/ID_dvd_cover.jpg') && isPoster('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Title.png/500px-Title.png'));
  assert.ok(!isPoster('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/The_director.jpg/500px-The_director.jpg'), 'a portrait');
});

test('the posters from other Wikipedias are links Kinora can show, each with its credit', () => {
  const known = Object.entries(JSON.parse(readFileSync('catalog/posters.json', 'utf8')));
  assert.ok(known.length > 200);
  for (const [id, [poster, credit]] of known) {
    assert.match(id, /^(movie:Q|tv:tvm)\d+$/);
    assert.equal(img(poster), poster, id); // the one host the site allows, in a size it draws
    assert.match(poster, /^https:\/\/upload\.wikimedia\.org\/wikipedia\/[a-z]+\/\S+$/);
    assert.match(credit, /Wiki/);
  }
});
