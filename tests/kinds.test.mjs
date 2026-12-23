import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LANGUAGES, languageOf, SUBGENRE_NAMES, showGenres } from '../scripts/ingest/genres.mjs';
import { onlyAdult } from '../scripts/ingest/tvmaze.mjs';
import { askedFor, kindOf, kindName, pageOf, topicOf, wordsFor } from '../web/js/kinds.js';

const GENRES = ['Game Show', 'Reality', 'Action', 'Animation', 'Christmas', 'Comedy', 'Crime', 'Family', 'Horror', 'Romance', 'Romantic Comedy', 'Science Fiction', 'War', 'Western'];
const name = (q) => { const k = kindOf(q, GENRES); return k && kindName(k); };

test('words for a kind of film are understood', () => {
  assert.equal(name('horror movies'), 'Horror films');
  assert.equal(name('best sci-fi movies'), 'Best science fiction films');
  assert.equal(name('90s comedies'), 'Comedy films from the 1990s');
  assert.equal(name('romantic comedies'), 'Romantic comedy films');
  assert.equal(name('best movies of 1994'), 'Best films from 1994');
  assert.equal(name('new horror films'), 'New horror films');
  assert.equal(name('westerns'), 'Western films');
  assert.equal(name('new movies'), 'New films');
  assert.equal(name('best tv shows'), 'Best shows');
  assert.equal(name('crime series from the 80s'), 'Crime shows from the 1980s');
});

test('questions about someone, or for more of the same', () => {
  for (const q of ['movies with Tom Hanks', 'films by Tom Hanks', 'starring tom hanks', "Tom Hanks' movies"]) assert.equal(askedFor(q).who.toLowerCase(), 'tom hanks', q);
  assert.equal(askedFor('movies directed by spielberg').who, 'spielberg');
  assert.equal(askedFor('Movies like Inception').like, 'Inception');
  assert.equal(askedFor('similar to the matrix').like, 'the matrix');
  for (const q of ['like water for chocolate', 'some like it hot', 'by the sea', 'gone with the wind', 'tom hanks movies', 'movies from 1994', 'death at a funeral']) assert.deepEqual(askedFor(q), {}, q);
});

test('films in a language', () => {
  const said = (q) => { const k = kindOf(q, GENRES, ['Korean', 'French', 'Hindi']); return k && kindName(k); };
  assert.equal(said('korean movies'), 'Korean films');
  assert.equal(said('korean horror'), 'Korean horror films');
  assert.equal(said('best french comedies'), 'Best French comedy films');
  assert.equal(said('k-dramas'), 'Korean shows');
  assert.equal(said('bollywood'), 'Hindi films');
  for (const q of ['the french dispatch', 'french exit', 'the french connection']) assert.equal(said(q), null, q);
});

test('the language a film is in', () => {
  const of = (languages, countries, overview = '') => languageOf({ extra: JSON.stringify({ languages, countries }), overview });
  assert.equal(of(['Korean'], ['South Korea']), 'Korean');
  assert.equal(of(['Cantonese', 'English'], ['Hong Kong']), 'Chinese');
  assert.equal(of(['Italian', 'French'], ['France'], 'Irréversible is a 2002 French art thriller film.'), 'French');
  assert.equal(of(['French', 'English'], ['United States']), null); // Ratatouille
  assert.equal(of(['English'], ['United Kingdom']), null);
  assert.equal(languageOf({ language: 'Korean', extra: null }), 'Korean'); // a show
});

test('the PHP API knows the same genres and languages', () => {
  const php = readFileSync(new URL('../web/api/lib.php', import.meta.url), 'utf8');
  const list = (name) => [...php.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`))[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(list('SUBGENRES'), SUBGENRE_NAMES);
  assert.deepEqual(list('LANGUAGES'), LANGUAGES);
});

test('shows for children', () => {
  const k = (q) => kindOf(q, [...GENRES, 'Family', 'Kids'])?.genre;
  assert.equal(k('kids shows'), 'Kids');
  assert.equal(k('family shows'), 'Family');
  assert.equal(k('kids movies'), 'Family');
});

test('what TVmaze calls adult is only held back when it is nothing else', () => {
  assert.ok(onlyAdult(['Adult']) && onlyAdult(['Romance', 'Adult']));
  assert.ok(!onlyAdult(['Action', 'Fantasy', 'Adult']) && !onlyAdult(['Romance']) && !onlyAdult());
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

test('what a film is about', () => {
  assert.deepEqual(topicOf('movies about the ocean'), { topic: 'ocean', told: true });
  assert.deepEqual(topicOf('films set in Paris'), { topic: 'Paris', told: true });
  assert.deepEqual(topicOf('documentaries about space'), { topic: 'space', told: true, of: 'documentaries' });
  assert.deepEqual(topicOf('horror movies set in space'), { topic: 'space', told: true, of: 'horror movies' });
  assert.deepEqual(topicOf('TV shows about lawyers'), { topic: 'lawyers', told: true });
  assert.deepEqual(topicOf('dinosaur movies'), { topic: 'dinosaur', told: false });
  for (const q of ['dinosaur', 'the story of film', 'movies', 'about time', 'x movies']) assert.equal(topicOf(q), null, q);
  assert.equal(wordsFor('witches'), 'witches,witch');
  assert.equal(wordsFor('Spies'), 'spies,spy');
  assert.equal(wordsFor('dinosaur'), 'dinosaur,dinosaurs');
  assert.ok(wordsFor('ww2').includes('World War II') && wordsFor('robots').includes('android'));
  assert.equal(wordsFor('a|(.*'), '');
});

test('the pages people search for', () => {
  const page = (q) => pageOf(q)?.name;
  for (const q of ['coming soon', 'Upcoming movies']) assert.equal(page(q), 'Coming soon', q);
  for (const q of ['movies in theaters', 'now playing', 'in cinemas', 'new releases', 'What’s new']) assert.equal(page(q), 'New releases', q);
  for (const q of ['top 100', 'imdb top 250', 'best movies of all time', 'top rated movies']) assert.equal(page(q), 'Top 100', q);
  assert.equal(page('popular tv shows'), 'Popular shows');
  for (const q of ['what to watch', 'what should I watch tonight', 'random movie']) assert.equal(page(q), 'Pick for me', q);
  for (const q of ['top gun', 'in the heights', 'the watch', 'new', 'at the movies with me', 'theater camp', 'popular', 'the top', 'top 5']) assert.equal(page(q), undefined, q);
});
