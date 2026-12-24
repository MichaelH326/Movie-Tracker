import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { credit, withPhotos } from '../scripts/people-photos.mjs';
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
    { id: 'person:e', name: 'E', photo: 'https://upload.wikimedia.org/E.jpg', photo_credit: 'Unknown authorUnknown author · CC0' },
  ];
  const sql = [...inserts('titles', ['id'], [{ id: 'person:a' }]), ...inserts('people', COLUMNS.people, people)].join(BETWEEN) + '\n', added = [];
  const out = withPhotos(sql, { 'person:a': ['https://upload.wikimedia.org/A.jpg', "Ann's · CC0"], 'person:b': ['https://upload.wikimedia.org/B.jpg', 'x'] }, added);
  assert.deepEqual(added, ['person:a']);
  assert.deepEqual(rows(out).map((p) => [p.id, p.name, p.photo, p.photo_credit, p.bio]), [
    ['person:a', "A (O'Hara, 'b')", 'https://upload.wikimedia.org/A.jpg', "Ann's · CC0", 'One.\n(Two)'],
    ['person:b', 'B', 'https://static.tvmaze.com/b.jpg', '', ''],
    ['person:c', 'C', '', '', ''],
    ['person:constructor', 'D', '', '', ''],
    ['person:e', 'E', 'https://upload.wikimedia.org/E.jpg', 'Unknown author · CC0', '']]);
  assert.equal(withPhotos(out, {}), out);
});

test("the catalog's photos come from the two hosts the site allows, in sizes they have, or from web/people", () => {
  const people = readdirSync('catalog/mysql').filter((f) => f.endsWith('.gz')).flatMap((f) => rows(gunzipSync(readFileSync(`catalog/mysql/${f}`)).toString()));
  const { counts } = JSON.parse(readFileSync('catalog/mysql/manifest.json', 'utf8'));
  assert.equal(people.length, counts.people);
  const shown = people.filter((p) => p.photo);
  assert.ok(shown.length > 77000, `${shown.length} with a photo`);
  for (const p of people) {
    assert.equal(credit(p.photo_credit), p.photo_credit, p.id);
    if (!p.photo) continue;
    if (p.photo.startsWith('people/')) { assert.ok(existsSync(`web/${p.photo}`), p.photo); assert.ok(p.photo_credit, p.id); continue; }
    assert.match(p.photo, /^https:\/\/(static\.tvmaze\.com|upload\.wikimedia\.org)\/\S+$/, p.id);
    assert.equal(img(p.photo), p.photo, p.id);
  }
});
