// The daily addition of new films (scripts/fresh.mjs): what it sends to the live tables, which web/api/install.php runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, upsertTitle, recordSource } from '../server/db.mjs';
import { buildPeople } from '../server/people.mjs';
import { statements, UPDATES } from '../scripts/fresh.mjs';
import { eachTitle } from '../scripts/fill-summaries.mjs';
import { COLUMNS, inserts, rowsOf } from '../scripts/mysql-rows.mjs';
import { allDates } from '../scripts/ingest/wikidata.mjs';

test('a new film goes in whole, and one that is there already keeps what only the full build knows', () => {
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
  for (const column of ['extra', 'awards', 'rating', 'backdrop', 'genres']) assert.ok(!UPDATES.titles.includes(`${column} =`), column);
});

test('a film back in cinemas keeps its first release', async (t) => {
  const row = (date) => ({ film: { value: 'http://www.wikidata.org/entity/Q23781155' }, date: { value: `${date}T00:00:00Z` } });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: { bindings: [row('2019-04-24'), row('2026-09-24')] } }));
  const films = new Map([['Q23781155', { dates: new Set(['2026-09-24']) }]]);
  await allDates(films);
  assert.equal([...films.get('Q23781155').dates].sort()[0], '2019-04-24');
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
