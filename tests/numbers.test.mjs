import test from 'node:test';
import assert from 'node:assert/strict';
import { numbered, bare, pickNumber, otherWording, writtenOut } from '../web/js/numbers.js';

const films = (...titles) => titles.map((title) => ({ title }));

test('a number at the end names a film in a series', () => {
  assert.deepEqual(numbered('The Godfather Part 2'), { name: 'godfather', n: 2 });
  assert.deepEqual(numbered('fast furious 7'), { name: bare('Fast & Furious'), n: 7 });
  assert.deepEqual(numbered('dune part two'), { name: 'dune', n: 2 });
  assert.equal(numbered('1917'), null);
  assert.equal(numbered('blade runner 2049'), null);
  assert.equal(numbered('seven'), null);
});

test('the number in a title wins over the order', () => {
  const wars = films('Star Wars: Episode IV – A New Hope', 'Star Wars: Episode V – The Empire Strikes Back', 'Star Wars: Episode VI – Return of the Jedi', 'Star Wars: Episode I – The Phantom Menace');
  assert.match(pickNumber(wars, 5).title, /Empire/);
  const potter = films('Harry Potter and the Philosopher’s Stone', 'Harry Potter and the Chamber of Secrets', 'Harry Potter and the Prisoner of Azkaban');
  assert.match(pickNumber(potter, 3).title, /Azkaban/);
  assert.equal(pickNumber(potter, 9), null);
  assert.equal(pickNumber(films('X-Men', 'X2', 'Deadpool 2'), 2, 'x men').title, 'X2');
  assert.equal(pickNumber(films('The Fast and the Furious', 'Furious 7'), 7, 'fast furious').title, 'Furious 7');
  assert.equal(pickNumber([{ title: 'Ocean’s 11', popularity: 73 }, { title: 'Ocean’s Eleven', popularity: 85 }], 11).title, 'Ocean’s Eleven');
});

test('another way to write a search', () => {
  assert.equal(otherWording('oceans 11'), 'oceans eleven');
  assert.equal(otherWording('twelve angry men'), '12 angry men');
  assert.equal(otherWording('nolan movies'), 'nolan');
  assert.equal(otherWording('heat'), '');
});

test('what people call things for short', () => {
  assert.equal(writtenOut('HIMYM'), 'how i met your mother');
  assert.equal(writtenOut('lotr 2'), 'the lord of the rings 2');
  assert.equal(writtenOut('got to believe'), '');
  assert.equal(writtenOut('constructor'), '');
});

test('brothers and sisters who work together are found by their surname', () => {
  assert.deepEqual(['the coen brothers', 'Wachowskis', 'Duffer Bros'].map(writtenOut), ['coen', 'wachowski', 'duffer']);
  assert.deepEqual(['coen', 'blood brothers', 'the brothers grimm'].map(writtenOut), ['', '', '']);
});
