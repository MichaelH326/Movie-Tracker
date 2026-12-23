// Shared links and film series: what a link's address holds, and that the series file is sound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ??= { addEventListener() {} };
globalThis.location ??= new URL('https://kinora.example/');
const { filmLink, listLink, pollLink, readList, shareable, matchLink, readMatch, MOST } = await import('../web/js/share.js');

const query = (url) => Object.fromEntries(new URL(url.replace('#/', '')).searchParams);

test('a shared list comes back as it was sent', () => {
  const ids = ['movie:Q44578', 'tv:tvm82', 'movie:Q47703'];
  assert.deepEqual(readList(query(listLink('Tom & Jo’s #1 films?', ids))), { name: 'Tom & Jo’s #1 films?', ids });
  assert.match(filmLink(ids[0]), /Q44578$/);
  assert.match(pollLink('ABCD2345'), /poll\/ABCD2345$/);
});

test('a shared list only holds titles that others can open, and not too many', () => {
  assert.equal(shareable('movie:Q1'), true);
  assert.equal(shareable('movie:603'), false); // TMDB's
  const many = Array.from({ length: MOST + 20 }, (_, i) => `movie:Q${i + 1}`);
  assert.equal(readList(query(listLink('Many', ['movie:603', ...many]))).ids.length, MOST);
  assert.deepEqual(readList({ n: 'x', f: '<script>' }).ids, []);
  assert.deepEqual(readList({ n: 'x', f: '1.t2.<script>.' }).ids, ['movie:Q1', 'tv:tvm2'], 'a link cut short, or with a full stop behind it, keeps its films');
  assert.deepEqual(readList({}), { name: '', ids: [] });
});

test('ratings come through a taste match link, rounded to whole points', () => {
  const ratings = new Map([['movie:Q44578', 100], ['movie:Q47703', 74], ['movie:Q83495', 4], ['movie:Q1', 0], ['movie:603', 90]]);
  const { name, ratings: back } = readMatch(query(matchLink('Ana & Bo', ratings)));
  assert.equal(name, 'Ana & Bo');
  assert.deepEqual(new Map([...back].sort()), new Map([['movie:Q44578', 100], ['movie:Q47703', 70], ['movie:Q83495', 10]]));
  const many = new Map(Array.from({ length: 400 }, (_, i) => [`movie:Q${1e8 + i}`, 10 * (1 + (i % 10))]));
  assert.ok(matchLink('x', many).length < 2200);
  assert.equal(readMatch({ r: '<script>' }).ratings.size, 0);
});

test('checklists and puzzles are made of whole, different films', () => {
  const read = (name) => JSON.parse(readFileSync(new URL(`../web/data/${name}`, import.meta.url), 'utf8'));
  for (const [id, name, films] of read('checklists.json')) {
    assert.match(id, /^[a-z-]+$/);
    assert.ok(films.length > 20 && new Set(films).size === films.length && films.every(Number.isInteger), name);
  }
  const puzzles = read('puzzle.json');
  assert.ok(puzzles.length >= 365 && new Set(puzzles).size === puzzles.length && puzzles.every(Number.isInteger));
});

test('every series has a name of its own and at least two different films', () => {
  const rows = JSON.parse(readFileSync(new URL('../web/data/series.json', import.meta.url), 'utf8'));
  assert.ok(rows.length > 300);
  assert.equal(new Set(rows.map(([id]) => id)).size, rows.length);
  assert.equal(new Set(rows.map(([, name]) => name)).size, rows.length);
  for (const [id, name, films] of rows) {
    assert.match(id, /^Q\d+$/);
    assert.ok(films.length >= 2 && new Set(films).size === films.length && films.every(Number.isInteger), name);
  }
});
