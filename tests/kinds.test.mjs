import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showGenres } from '../scripts/ingest/genres.mjs';
import { kindOf, kindName } from '../web/js/kinds.js';

const GENRES = ['Game Show', 'Reality', 'Action', 'Animation', 'Christmas', 'Comedy', 'Crime', 'Family', 'Horror', 'Romance', 'Romantic Comedy', 'Science Fiction', 'War', 'Western'];
const name = (q) => { const k = kindOf(q, GENRES); return k && kindName(k); };

test('words for a kind of film are understood', () => {
  assert.equal(name('horror movies'), 'Horror films');
  assert.equal(name('best sci-fi movies'), 'Best Science Fiction films');
  assert.equal(name('90s comedies'), 'Comedy films from the 1990s');
  assert.equal(name('romantic comedies'), 'Romantic Comedy films');
  assert.equal(name('best movies of 1994'), 'Best films from 1994');
  assert.equal(name('new horror films'), 'New Horror films');
  assert.equal(name('westerns'), 'Western films');
  assert.equal(name('new movies'), 'New films');
  assert.equal(name('best tv shows'), 'Best shows');
  assert.equal(name('crime series from the 80s'), 'Crime shows from the 1980s');
});

test('a name stays a name', () => {
  for (const q of ['the horror of dracula', 'movie 43', 'love actually', 'new york', 'the best man', 'new', 'classic', 'tom hanks movies', 'scary movie 2', '', 'all of us', 'the show', 'series 7']) assert.equal(name(q), null, q);
  // These could be either, so the title comes first and the kind is only a link.
  for (const q of ['war', '2012', 'horror', 'a christmas']) assert.equal(kindOf(q, GENRES).sure, false, q);
});

test('shows count as what they are, not only as what they are about', () => {
  assert.deepEqual(showGenres(['Comedy', 'Family'], 'Animation'), ['Animation', 'Comedy', 'Family']); // The Simpsons
  assert.deepEqual(showGenres([], 'Reality'), ['Reality']); // The Great British Bake Off
  assert.deepEqual(showGenres(['Comedy'], 'Panel Show'), ['Game Show', 'Comedy']);
  assert.deepEqual(showGenres(['Drama'], 'Scripted'), ['Drama']);
  assert.equal(kindOf('reality tv', GENRES).genre, 'Reality');
  assert.equal(kindOf('game shows', GENRES).genre, 'Game Show');
});
