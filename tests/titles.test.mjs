// Films whose title Wikidata has wrong: catalog/titles.json, and what puts them right (scripts/titles.mjs, mysql-rows.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { openDb, upsertTitle } from '../server/db.mjs';
import { COLUMNS, TITLES, corrected, inserts, rowsOf } from '../scripts/mysql-rows.mjs';
import { isNames, nameStatements, savedNames } from '../scripts/names.mjs';
import { allTitleStatements, titleStatements } from '../scripts/titles.mjs';

const known = { 'movie:Q1': { title: "It's Lockdown", also: 'Lock-in' }, 'movie:Q2': { title: 'Rabbit', original: 'Hase' } };

test('a wrong title is put right, with its original name and the films that point to it', () => {
  assert.deepEqual(corrected({ id: 'movie:Q2', title: 'Hase', original_title: null, extra: null }, known), { id: 'movie:Q2', title: 'Rabbit', original_title: 'Hase', extra: null });
  assert.equal(corrected({ id: 'movie:Q1', title: 'Lockdown', original_title: "It's Lockdown" }, known).original_title, null, 'nothing to add to the title');
  const extra = JSON.stringify({ studios: ['A'], sequel: { id: 'movie:Q1', title: 'Lockdown' } });
  assert.deepEqual(JSON.parse(corrected({ id: 'movie:Q3', title: 'Three', extra }, known).extra), { studios: ['A'], sequel: { id: 'movie:Q1', title: "It's Lockdown" } });
  const other = { id: 'movie:Q4', title: 'Four', original_title: null, extra: '{"studios":["A"]}' };
  assert.deepEqual(corrected(other, known), other);
});

test('the live site gets one statement for each title, which only fits the wrong one', () => {
  const db = openDb(':memory:');
  const film = { type: 'movie', genres: [], popularity: 9 };
  upsertTitle(db, { ...film, id: 'movie:Q1', title: 'Lockdown', director: 'Ana Ruiz' });
  upsertTitle(db, { ...film, id: 'movie:Q3', title: 'Three', extra: { prequel: { id: 'movie:Q1', title: 'Lockdown' } } });
  const sql = [...inserts('titles', COLUMNS.titles, rowsOf(db, 'titles'))].join('\n--;;\n') + '\n';
  assert.deepEqual(titleStatements(sql, known), [
    "UPDATE {P}titles SET search_title = CONCAT(' it s lockdown', SUBSTRING(search_title, 10)), search_text = CONCAT(CONCAT(' it s lockdown', SUBSTRING(search_text, 10)), '| lock in '), original_title = NULL, title = 'It\\'s Lockdown' WHERE id = 'movie:Q1' AND BINARY title = 'Lockdown'",
    `UPDATE {P}titles SET extra = REPLACE(extra, '{"id":"movie:Q1","title":"Lockdown"}', '{"id":"movie:Q1","title":"It\\'s Lockdown"}') WHERE id = 'movie:Q3'`,
  ]);
  assert.deepEqual(titleStatements(sql, {}), []);
});

test('every title in the list is one the site can show', () => {
  const all = Object.entries(TITLES);
  assert.ok(all.length > 500);
  for (const [id, t] of all) {
    assert.match(id, /^movie:Q\d+$/);
    assert.ok(t.title.trim() === t.title && t.title && !/_| \((\d{4} )?film\)$/.test(t.title), id);
    assert.ok(Object.keys(t).every((k) => ['title', 'original', 'also'].includes(k)) && t.also !== t.title && t.original !== t.title, id);
  }
  assert.equal(TITLES['movie:Q2892281'].title, 'The Turbo Charged Prelude for 2 Fast 2 Furious'); // it was "wassa"
  assert.ok(allTitleStatements().every((s) => !s.includes('\n--;;\n') && s.indexOf('{P}') === s.lastIndexOf('{P}')));
});

test('more names are added to the rows that are there, once', () => {
  const [sql, ...more] = nameStatements({ 'movie:Q1': ['Унесённые призраками', "L'Été"], 'tv:tvm2': ['Money Heist'] });
  assert.equal(more.length, 0);
  assert.ok(sql.startsWith("INSERT INTO {P}titles (id, type, title, genres, search_text) VALUES\n('movie:Q1','','','','| унесенные призраками | l ete ')"));
  assert.match(sql, /ON DUPLICATE KEY UPDATE search_text = IF\(LOCATE\(/);
  assert.ok(nameStatements({ a: ['x'], b: ['y'] }, 10).length === 2, 'split when long');
});

test('the names and titles in the catalog’s last chunks are the ones in the lists', () => {
  const { chunks } = JSON.parse(readFileSync('catalog/mysql/manifest.json', 'utf8'));
  const last = chunks.filter((c) => isNames(c.file));
  assert.deepEqual(chunks.slice(-last.length), last);
  const sql = last.map((c) => gunzipSync(readFileSync(`catalog/mysql/${c.file}`)).toString().trimEnd()).join('\n--;;\n');
  assert.equal(sql, [...allTitleStatements(), ...nameStatements(savedNames())].join('\n--;;\n'), 'run node scripts/names.mjs --chunk');
});
