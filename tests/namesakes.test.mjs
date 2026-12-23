import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../server/db.mjs';
import { buildPeople, characterName, departmentOf, each, personDetail, personId } from '../server/people.mjs';
import { note, shared } from '../scripts/ingest/namesakes.mjs';

test('two people with one name keep their own pages', () => {
  const db = openDb(':memory:');
  const add = db.prepare("INSERT INTO titles (id, type, title, wikidata_id, popularity, cast_json, director, extra, updated_at) VALUES (?, 'movie', ?, ?, 10, ?, ?, ?, '2026-01-01')");
  add.run('m1', 'Bullitt', 'Q1', JSON.stringify([{ name: 'Steve McQueen', character: 'Bullitt' }]), 'Peter Yates', '{}');
  add.run('m3', 'Faster', 'Q3', '[]', 'George Tillman, Jr., Ann Other', '{}');
  add.run('m2', 'Hunger', 'Q2', '[]', 'Steve McQueen', JSON.stringify({ staff: [{ name: 'Steve McQueen', role: 'Screenplay' }], website: 'x' }));
  const known = new Map([['Steve McQueen', ['Q100', 'Q200']]]);
  const films = shared(db, known);
  assert.equal(films.length, 2);
  assert.equal(note(db, known, films.map((f) => ({ ...f, qids: f.film === 'Q1' ? ['Q100'] : ['Q200'] }))), 1);
  buildPeople(db);
  const of = (id) => db.prepare('SELECT title_id t FROM credits WHERE person_id = ? ORDER BY role').all(id).map((c) => c.t);
  assert.deepEqual(of('person:steve-mcqueen'), ['m1']);
  assert.deepEqual(of('person:steve-mcqueen-q200'), ['m2', 'm2']);
  assert.deepEqual([of('person:george-tillman-jr'), of('person:ann-other'), of('person:jr')], [['m3'], ['m3'], []]);
  assert.equal(JSON.parse(db.prepare("SELECT extra FROM titles WHERE id = 'm2'").get().extra).website, 'x');
  assert.equal(personId('Zoë Kravitz'), 'person:zoe-kravitz');
});

test('a director who also produces is a director', () => {
  assert.equal(departmentOf([['Production', 140], ['Directing', 36], ['Writing', 20]]), 'Directing'); // Steven Spielberg
  assert.equal(departmentOf([['Acting', 70], ['Directing', 6]]), 'Acting'); // Mel Gibson
  assert.equal(departmentOf([['Acting', 8], ['Directing', 3], ['Writing', 5]]), 'Acting'); // Bruce Lee
  assert.equal(departmentOf([['Production', 90], ['Writing', 2]]), 'Production');
});

test('a character is a name, not the story', () => {
  assert.equal(characterName('Komaram Bheem, a Gond tribal leader from Telangana who fought against the Nizam'), 'Komaram Bheem');
  assert.equal(characterName('Bhargav, a student who later turns her best friend.[3]'), 'Bhargav');
  assert.equal(characterName('Peter Parker / Spider-Man'), 'Peter Parker / Spider-Man');
});

test('companies in the credits are no people', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO titles (id, type, title, popularity, cast_json, director, extra, updated_at) VALUES ('t1', 'tv', 'Farscape', 10, ?, ?, ?, '2026-01-01')").run(
    JSON.stringify([{ name: 'Ben Browder' }, { name: 'Warner Baxter' }]), "Rockne S. O'Bannon, The Jim Henson Company",
    JSON.stringify({ staff: [{ name: 'HBO', role: 'Producer' }, { name: 'The Cinematic Orchestra', role: 'Music' }] }));
  buildPeople(db);
  assert.deepEqual(db.prepare('SELECT name FROM people ORDER BY name').all().map((p) => p.name), ['Ben Browder', "Rockne S. O'Bannon", 'The Cinematic Orchestra', 'Warner Baxter']);
  const t = db.prepare('SELECT director, extra FROM titles').get();
  assert.equal(t.director, "Rockne S. O'Bannon");
  assert.deepEqual(JSON.parse(t.extra).staff.map((s) => s.name), ['The Cinematic Orchestra']);
});

test('old links to someone now spelled another way still open', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO titles (id, type, title, popularity, cast_json, updated_at) VALUES ('m1', 'movie', 'Boogie Nights', 10, ?, '2026-01-01')").run(JSON.stringify([{ name: 'Luis Guzmán' }]));
  buildPeople(db);
  assert.equal(personDetail(db, 'person:luis-gomez', (r) => r).name, 'Luis Guzmán');
  assert.equal(personDetail(db, 'person:nobody', (r) => r), null);
  const moved = JSON.parse(readFileSync(new URL('../web/api/moved-people.json', import.meta.url), 'utf8'));
  for (const to of Object.values(moved)) assert.ok(!moved[to], `${to} leads on, maybe in a circle`);
});

test('two people credited under one name are two people', () => {
  assert.deepEqual(each('Phil Lord and Christopher Miller'), ['Phil Lord', 'Christopher Miller']);
  assert.deepEqual(each('Paolo and Vittorio Taviani'), ['Paolo Taviani', 'Vittorio Taviani']);
  assert.deepEqual(each('Guido and Maurizio De Angelis'), ['Guido De Angelis', 'Maurizio De Angelis']);
  assert.deepEqual(each('Coen brothers'), ['Joel Coen', 'Ethan Coen']);
  for (const one of ['Huey Lewis and the News', 'Louis Cato and The Late Show Band!', 'Sly and Robbie', 'Siegfried & Roy', 'Princess Theodora of Greece and Denmark', '4 Poofs and a Piano', 'Ferdinand']) assert.deepEqual(each(one), [one]);
});
