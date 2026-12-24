// Films by the names other sites' lists give them (server/find.mjs; web/api/find.php does the same).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, upsertTitle } from '../server/db.mjs';
import { openFind } from '../server/find.mjs';

const db = openDb(':memory:');
const film = (id, title, year, popularity, also = []) => {
  upsertTitle(db, { id: `movie:${id}`, type: 'movie', title, year, genres: [], popularity });
  db.prepare('UPDATE titles SET extra = ? WHERE id = ?').run(JSON.stringify({ altTitles: also }), `movie:${id}`);
};
film('Q1', 'Star Wars: Episode V – The Empire Strikes Back', 1980, 95);
film('Q2', 'Seven', 1995, 92, ['Se7en']);
film('Q3', 'Glass Onion: A Knives Out Mystery', 2022, 80);
film('Q4', 'Kill Bill: Volume 1', 2003, 90);
film('Q5', 'A Silent Voice', 2016, 80);
film('Q6', 'The Thing', 1982, 88);
film('Q7', 'The Thing', 2011, 60);
film('Q8', 'Heat', 1995, 90);
film('Q9', 'Mann: Heat', 1996, 95, ['Heat']);
film('Q10', 'Alien 3', 1992, 80);
const find = openFind(db, (r) => r);
const id = (title, year) => find(JSON.stringify({ titles: [{ title, year, type: 'movie' }] }))[1].items[0]?.id.slice(6) || null;

test('lists name films their own way', () => {
  assert.equal(id('The Empire Strikes Back', 1980), 'Q1');
  assert.equal(id('Star Wars: The Empire Strikes Back', 1980), 'Q1');
  assert.equal(id('Se7en', 1995), 'Q2');
  assert.equal(id('Glass Onion', 2022), 'Q3');
  assert.equal(id('Kill Bill: Vol. 1', 2003), 'Q4');
  assert.equal(id('Kill Bill²: Volume 1', 2003), null);
  assert.equal(id('Alien³', 1992), 'Q10');
  assert.equal(id('A Silent Voice: The Movie', 2016), 'Q5');
});

test('a film’s own name comes before another’s other name, and a part of a name needs the year', () => {
  assert.equal(id('The Thing', 2011), 'Q7');
  assert.equal(id('The Thing', ''), 'Q6');
  assert.equal(id('Heat', 1996), 'Q8'); // a year off, but its own name
  assert.equal(id('Glass Onion', 2020), null);
  assert.equal(id('Glass Onion', ''), null);
  assert.equal(id('Kill Bill: The Whole Bloody Affair', 2011), null);
});
