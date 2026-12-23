// What a Letterboxd or IMDb export says, before it's matched with the catalog (web/js/importer.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { addEventListener() {} };
globalThis.location = { hash: '', pathname: '/', search: '', href: 'http://localhost/', origin: 'http://localhost', hostname: 'localhost' };
const { historyIn } = await import('../web/js/importer.js');

const URI = 'https://boxd.it/x';
const letterboxd = [
  { name: 'watched.csv', text: `Date,Name,Year,Letterboxd URI\n2024-01-05,Heat,1995,${URI}\n2024-02-01,Alien,1979,${URI}\n${Array.from({ length: 12 }, (_, i) => `2024-03-01,Film ${i},2000,${URI}`).join('\n')}` },
  { name: 'diary.csv', text: `Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2024-01-05,Heat,1995,${URI},4.5,,,2024-01-03\n2024-06-02,Heat,1995,${URI},5,Yes,,2024-06-01\n2024-07-01,Jaws,1975,${URI},4,Yes,,2024-07-01` },
  { name: 'reviews.csv', text: `Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date\n2024-01-05,Heat,1995,${URI},4.5,,"The <i>diner</i>, of course.<br>Again soon.",,2024-01-03` },
  { name: 'watchlist.csv', text: `Date,Name,Year,Letterboxd URI\n2024-05-05,Ran,1985,${URI}\n2024-05-05,Alien,1979,${URI}` },
  { name: 'likes/films.csv', text: `Date,Name,Year,Letterboxd URI\n2024-01-05,Alien,1979,${URI}` },
  { name: 'likes/reviews.csv', text: `Date,Name,Year,Letterboxd URI\n2024-01-05,Someone else’s,1979,${URI}` },
];

test('letterboxd: days, ratings, rewatches, reviews and hearts come along', () => {
  const { items } = historyIn(letterboxd), get = (title) => items.find((r) => r.title === title);
  const heat = get('Heat');
  assert.deepEqual([heat.date, heat.score, heat.rewatches, heat.notes], ['2024-06-01', 100, 1, 'The diner, of course.\nAgain soon.']);
  assert.equal(get('Jaws').rewatches, 1); // seen before they kept a diary
  assert.deepEqual([get('Alien').status, get('Alien').date, get('Alien').favorite], ['completed', '2024-02-01', true]);
  assert.deepEqual([get('Ran').status, get('Ran').date], ['planning', '']);
  assert.equal(get('Someone else’s'), undefined);
});

test('letterboxd: the rating a film has now beats the ones in the diary', () => {
  const ratings = { name: 'ratings.csv', text: `Date,Name,Year,Letterboxd URI,Rating\n2024-01-05,Heat,1995,${URI},3` };
  assert.equal(historyIn([ratings, ...letterboxd]).items.find((r) => r.title === 'Heat').score, 60);
  assert.equal(historyIn([...letterboxd, ratings]).items.find((r) => r.title === 'Heat').score, 60);
});

test('letterboxd: marking a dozen films in one evening isn’t watching them that day', () => {
  assert.equal(historyIn(letterboxd).items.find((r) => r.title === 'Film 3').date, '');
});

test('imdb: ratings with their day, and shows as shows', () => {
  const { items } = historyIn([{ name: 'ratings.csv', text: 'Const,Your Rating,Date Rated,Title,Title Type,Year\ntt0903747,10,2024-02-03,Breaking Bad,TV Series,2008\ntt0113277,9,2024-02-04,Heat,Movie,1995' }]);
  assert.deepEqual(items.map((r) => [r.imdb, r.type, r.score, r.date]), [['tt0903747', 'tv', 100, '2024-02-03'], ['tt0113277', 'movie', 90, '2024-02-04']]);
});
