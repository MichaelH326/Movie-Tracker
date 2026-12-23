import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, upsertTitle } from '../server/db.mjs';
import { countReaders, popularityOf, suggestable } from '../scripts/ingest/views.mjs';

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
