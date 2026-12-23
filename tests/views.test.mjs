import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, upsertTitle } from '../server/db.mjs';
import { buildPeople } from '../server/people.mjs';
import { countPeopleReaders, countReaders, keepRead, popularityOf, suggestable } from '../scripts/ingest/views.mjs';

test('popularity counts readers as well as Wikipedias', async () => {
  assert.ok(popularityOf(92, 8450) > popularityOf(98, 700), 'Interstellar before The Fox and the Hound');
  assert.ok(popularityOf(96, 33) < 75, 'Bad Cat is in every Wikipedia and hardly read');
  assert.ok(popularityOf(100, 1e6) <= 100);

  assert.equal(suggestable('Deep Throat is a 1972 American pornographic film directed by Gerard Damiano.'), false);
  assert.equal(suggestable('Boogie Nights is a 1997 American period comedy-drama film about the pornographic film industry.'), true);
  assert.equal(suggestable(null), true);

  const db = openDb(':memory:');
  const film = { type: 'movie', genres: [], year: 2000 };
  upsertTitle(db, { ...film, id: 'movie:Q1', title: 'Read', enwiki: 'Read', popularity: 80 });
  upsertTitle(db, { ...film, id: 'movie:Q2', title: 'Unread', popularity: 80 });
  upsertTitle(db, { ...film, id: 'tv:tvm1', type: 'tv', title: 'Show', popularity: 80 });
  const now = () => db.prepare('SELECT popularity AS p FROM titles ORDER BY id').all().map((r) => r.p);
  await countReaders(db, { 'movie:Q1': 6000 });
  assert.deepEqual(now(), [90, 40, 40]);
  await countReaders(db, { 'movie:Q1': 6000 });
  assert.deepEqual(now(), [90, 40, 40], 'only once');
});

test('people: someone looked up goes before someone with a few more films', async () => {
  const db = openDb(':memory:');
  const film = { type: 'movie', genres: [], year: 2000, popularity: 80 };
  upsertTitle(db, { ...film, id: 'movie:Q1', title: 'One', director: 'Ann Known' });
  upsertTitle(db, { ...film, id: 'movie:Q2', title: 'Two', director: 'Bo Busy' });
  upsertTitle(db, { ...film, id: 'movie:Q3', title: 'Three', director: 'Bo Busy' });
  const scores = () => Object.fromEntries(db.prepare('SELECT id, score FROM people').all().map((p) => [p.id, p.score]));
  buildPeople(db);
  await countPeopleReaders(db, { 'person:ann-known': 8000 });
  const first = scores();
  assert.ok(first['person:ann-known'] > first['person:bo-busy']);
  buildPeople(db);
  await countPeopleReaders(db);
  assert.deepEqual(scores(), first, 'the same the next time, from the kept answers');
});

test('a film with few Wikipedias stays if people read about it', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ query: { pages: [{ title: 'Stree 2', pageviews: { a: 1500, b: 1500, c: null } }, { title: 'Obscure', pageviews: { a: 2 } }] } }));
  const films = new Map([['Q1', { qid: 'Q1', sitelinks: 40 }], ['Q2', { qid: 'Q2', sitelinks: 9, enwiki: 'Stree 2' }], ['Q3', { qid: 'Q3', sitelinks: 9, enwiki: 'Obscure' }], ['Q4', { qid: 'Q4', sitelinks: 9 }]]);
  await keepRead(films, 12, 30);
  assert.deepEqual([...films.keys()], ['Q1', 'Q2']);
});
