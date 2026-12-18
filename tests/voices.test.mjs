// Voice actors: merged into cast lists, with same-character dubs dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeVoices, dropDubs } from '../scripts/ingest/voices.mjs';
import { buildPeople } from '../server/people.mjs';
import { DatabaseSync } from 'node:sqlite';

test('mergeVoices flags people already in the cast and appends the rest', () => {
  const cast = [{ name: 'Chris Pratt', character: 'Peter Quill' }, { name: 'Vin Diesel', character: '' }];
  const changed = mergeVoices(cast, [{ name: 'Vin Diesel', character: 'Groot' }, { name: 'Bradley Cooper', character: 'Rocket' }]);
  assert.equal(changed, true);
  assert.deepEqual(cast, [
    { name: 'Chris Pratt', character: 'Peter Quill' },
    { name: 'Vin Diesel', character: 'Groot', voice: true },
    { name: 'Bradley Cooper', character: 'Rocket', voice: true },
  ]);
  assert.equal(mergeVoices(cast, [{ name: 'Vin Diesel', character: 'Groot' }]), false, 'running twice changes nothing');
});

test('dropDubs removes a foreign dub of the same character but keeps every other role', () => {
  const kept = dropDubs([
    { name: 'Mike Myers', character: 'Shrek', local: true },
    { name: 'Alain Chabat', character: 'Shrek', local: false },
    { name: 'Vincent Cassel', character: 'Monsieur Hood', local: false },
    { name: 'Jeremy Irons', character: 'Scar', local: true },
    { name: 'Jim Cummings', character: 'Scar', local: true },
  ]).map((v) => v.name);
  assert.deepEqual(kept, ['Mike Myers', 'Vincent Cassel', 'Jeremy Irons', 'Jim Cummings']);
});

test('buildPeople files voice roles under Voice', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE titles (id TEXT PRIMARY KEY, type TEXT, popularity INTEGER, cast_json TEXT, director TEXT, extra TEXT)`);
  db.prepare('INSERT INTO titles VALUES (?, ?, ?, ?, ?, ?)').run('movie:Q171048', 'movie', 90,
    JSON.stringify([{ name: 'Tom Hanks', character: 'Woody', voice: true }, { name: 'Tim Allen', character: 'Buzz Lightyear', voice: true }]), 'John Lasseter', null);
  buildPeople(db);
  const row = db.prepare("SELECT role, character FROM credits WHERE person_id = 'person:tom-hanks'").get();
  assert.equal(row.role, 'Voice');
  assert.equal(row.character, 'Woody');
  assert.equal(db.prepare("SELECT department FROM people WHERE id = 'person:tim-allen'").get().department, 'Voice');
});
