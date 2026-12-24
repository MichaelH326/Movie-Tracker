import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { withPhotos } from '../scripts/people-photos.mjs';
import { BETWEEN, COLUMNS, inserts, img, unesc, valuesIn } from '../scripts/mysql-rows.mjs';

const at = Object.fromEntries(COLUMNS.people.map((c, i) => [c, i]));
const rows = (sql) => sql.split(BETWEEN).filter((s) => s.startsWith('INSERT IGNORE INTO {P}people (')).flatMap((s) => s.split('\n').filter((l) => l[0] === '('))
  .map((l) => { const v = valuesIn(l); return Object.fromEntries(['id', 'name', 'photo', 'photo_credit', 'bio'].map((c) => [c, unesc(l.slice(...v[at[c]]))])); });

test('people without a photo get one, and nothing else changes', () => {
  const people = [
    { id: 'person:a', name: "A (O'Hara, 'b')", bio: 'One.\n(Two)', photo_credit: 'none' },
    { id: 'person:b', name: 'B', photo: 'https://static.tvmaze.com/b.jpg', photo_credit: 'none' },
    { id: 'person:c', name: 'C', photo_credit: 'none' },
    { id: 'person:constructor', name: 'D' },
  ];
  const sql = [...inserts('titles', ['id'], [{ id: 'person:a' }]), ...inserts('people', COLUMNS.people, people)].join(BETWEEN) + '\n', added = [];
  const out = withPhotos(sql, { 'person:a': ['https://upload.wikimedia.org/A.jpg', "Ann's · CC0"], 'person:b': ['https://upload.wikimedia.org/B.jpg', 'x'] }, added);
  assert.deepEqual(added, ['person:a']);
  assert.deepEqual(rows(out).map((p) => [p.id, p.name, p.photo, p.photo_credit, p.bio]), [
    ['person:a', "A (O'Hara, 'b')", 'https://upload.wikimedia.org/A.jpg', "Ann's · CC0", 'One.\n(Two)'],
    ['person:b', 'B', 'https://static.tvmaze.com/b.jpg', '', ''],
    ['person:c', 'C', '', '', ''],
    ['person:constructor', 'D', '', '', '']]);
  assert.equal(withPhotos(out, {}), out);
});

test('with swap, a photo that is not free makes way for one that is, or for none', () => {
  const kept = ['https://upload.wikimedia.org/wikipedia/commons/a/ab/C.jpg', '© Cee · CC BY 2.0 · via Wikimedia Commons'];
  const people = [['a', 'https://static.tvmaze.com/a.jpg', null], ['b', 'https://upload.wikimedia.org/wikipedia/en/a/ab/B.jpg', '© its copyright holder · via Wikipedia'], ['c', ...kept], ['d', 'https://static.tvmaze.com/d.jpg', null], ['e', null, null]]
    .map(([id, photo, photo_credit]) => ({ id, name: id, photo, photo_credit }));
  const sql = [...inserts('people', COLUMNS.people, people)].join(BETWEEN) + '\n', added = [], free = ['https://upload.wikimedia.org/wikipedia/commons/a/ab/New.jpg', 'N · CC0'];
  const out = withPhotos(sql, { a: free, b: null, c: free, e: free }, added, true);
  assert.deepEqual(rows(out).map((p) => [p.id, p.photo, p.photo_credit]), [['a', ...free], ['b', '', ''], ['c', ...kept], ['d', 'https://static.tvmaze.com/d.jpg', ''], ['e', ...free]]);
  assert.deepEqual(added, ['a', 'b', 'e']);
});

test("the catalog's photos come from the two hosts the site allows, in sizes they have", () => {
  const people = readdirSync('catalog/mysql').filter((f) => f.endsWith('.gz')).flatMap((f) => rows(gunzipSync(readFileSync(`catalog/mysql/${f}`)).toString()));
  const { counts } = JSON.parse(readFileSync('catalog/mysql/manifest.json', 'utf8'));
  assert.equal(people.length, counts.people);
  const shown = people.filter((p) => p.photo);
  assert.ok(shown.length > 77000, `${shown.length} with a photo`);
  for (const p of people) {
    assert.notEqual(p.photo_credit, 'none', p.id);
    if (!p.photo) continue;
    assert.match(p.photo, /^https:\/\/(static\.tvmaze\.com|upload\.wikimedia\.org)\/\S+$/, p.id);
    assert.equal(img(p.photo), p.photo, p.id);
    assert.doesNotMatch(p.photo_credit, /^© its copyright holder/, p.id);
  }
});
