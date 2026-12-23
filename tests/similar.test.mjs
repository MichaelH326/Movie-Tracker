import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { likeness, traits, GROWN, TONGUE, WEIGHT } from '../web/js/similar.js';

const film = (title, genres, subgenres, more = {}) => ({ title, genres, subgenres, year: 2000, popularity: 70, ...more });

test('what a film has in common counts, the rarer the more', () => {
  const superbad = traits(film('Superbad', ['Comedy'], ['Teen', 'Coming-of-Age'], { director: 'Greg Mottola', cast: [{ name: 'Jonah Hill' }] }));
  const order = [film('The Breakfast Club', ['Comedy', 'Drama'], ['Teen', 'Coming-of-Age']), film('Paul', ['Comedy', 'Science Fiction'], [], { director: 'Greg Mottola' }),
    film('Shrek', ['Comedy', 'Animation', 'Fantasy'], [], { popularity: 90 })].map((f) => [likeness(superbad, traits(f)), f.title]);
  assert.deepEqual([...order].sort((a, b) => b[0] - a[0]).map((x) => x[1]), ['The Breakfast Club', 'Paul', 'Shrek']);
  const row = traits({ genres: '["Comedy"]', subgenres: null, cast_json: '[{"name":"Jonah Hill"}]', director: null, year: 2000, popularity: 70 });
  assert.equal(likeness(superbad, row), 70 * 0.6 + 6 + 2);
});

test('a family film leads to others for families', () => {
  const elf = traits(film('Elf', ['Comedy', 'Family'], ['Christmas'])), to = (genres) => likeness(elf, traits(film('x', genres, ['Christmas'])));
  assert.ok(to(['Comedy', 'Family']) > to(['Comedy', 'Animation']) && to(['Comedy']) < to(['Comedy', 'Animation']) + 14);
  assert.equal(likeness(traits(film('Bad Santa', ['Comedy'], [])), elf), 70 * 0.6 + 6 - 0.4 * (9 + 10));
});

test('a film in the same language is a little more alike', () => {
  const korean = traits(film('Oldboy', ['Thriller'], []), 'Korean'), other = film('Mother', ['Thriller'], []);
  assert.equal(likeness(korean, traits(other, 'Korean')) - likeness(korean, traits(other, 'French')), TONGUE);
  assert.equal(likeness(traits(other), traits(other)), likeness(traits(other), traits(other, 'French')));
});

test('the PHP server weighs them the same', () => {
  assert.ok(readFileSync('web/api/lib.php', 'utf8').includes(`const TONGUE = ${TONGUE};\nconst GROWN = ${GROWN};`));
  const php = readFileSync('web/api/lib.php', 'utf8').match(/const KIND_WEIGHT = \[(.*?)\];/s)[1];
  assert.deepEqual(Object.fromEntries([...php.matchAll(/'([^']+)' => (\d+)/g)].map((m) => [m[1], Number(m[2])])), WEIGHT);
});
