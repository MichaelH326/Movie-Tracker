// Search: what people type versus what a title is called, over the bundled catalog, plus the PHP version of the same rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { aliasesOf } from '../scripts/ingest/aliases.mjs';
import { titleDoc, personDoc, searchDocs, isNameSearch, edits, fit } from '../web/js/match.js';

const snap = JSON.parse(readFileSync(new URL('../web/data/snapshot.json', import.meta.url)));
const cast = (t) => [t.director || '', ...(t.cast || []).map((c) => c.name)];
const movies = snap.titles.filter((t) => t.type === 'movie').map((t) => titleDoc(t, cast(t)));
const faces = [...new Set(snap.titles.flatMap((t) => cast(t).flatMap((n) => n.split(', '))).filter(Boolean))].map((name) => personDoc({ name }));
const search = (q, opts) => searchDocs(q, movies, faces, opts);
const first = (q) => search(q).items[0]?.title;

test('search: spacing, punctuation and accents don’t matter', () => {
  const names = (q) => search(q).items.map((t) => t.title);
  assert.equal(names('spider-man')[0], 'Spider-Man');
  for (const q of ['spiderman', 'spider man', 'Spider-Man', 'SPIDERMAN']) assert.deepEqual(names(q), names('spider-man'), q);
  assert.equal(search('spiderman').close, false);
  assert.equal(first('god father'), 'The Godfather');
  assert.equal(first('xmen'), 'X-Men');
  assert.equal(first('walle'), 'WALL-E');
  assert.equal(first('schindlers list'), 'Schindler\'s List');
});

test('search: typos find the closest titles, and say so', () => {
  for (const [q, title] of [['godfathr', 'The Godfather'], ['inceptoin', 'Inception'], ['shawshenk redemtion', 'The Shawshank Redemption'], ['spidermn', 'Spider-Man'], ['teh godfather', 'The Godfather']]) {
    assert.equal(first(q), title, q);
    assert.equal(search(q).close, true, q);
  }
  assert.deepEqual(search('godfathr', { typos: false }).items, []);
  assert.equal(search('leonardo dicapro').people[0].name, 'Leonardo DiCaprio');
});

test('search: a year picks the release, unless it is part of the title', () => {
  assert.deepEqual(search('godfather 1972').items.map((t) => [t.title, t.year]), [['The Godfather', 1972]]);
  assert.equal(first('the godfather (1990)'), 'The Godfather Part III');
  assert.equal(first('godfather 2005'), 'The Godfather'); // wrong year: still finds it
  assert.equal(first('1917'), '1917');
  assert.equal(first('2001 a space odyssey'), '2001: A Space Odyssey');
});

test('search: titles named by the words come before people and passing matches', () => {
  const star = search('star');
  assert.match(star.items[0].title, /^Star Wars/);
  assert.equal(isNameSearch('star', star.items, star.people), false);
  const hanks = search('tom hanks');
  assert.equal(hanks.people[0].name, 'Tom Hanks');
  assert.equal(isNameSearch('tom hanks', hanks.items, hanks.people), true);
  const lee = [{ name: 'Bruce Lee' }];
  assert.equal(isNameSearch('bruce lee', [{ title: 'Bruce Lee', popularity: 44 }], lee), true); // the biopic comes after the man
  assert.equal(isNameSearch('malcolm x', [{ title: 'Malcolm X', popularity: 74 }], [{ name: 'Malcolm X' }]), false);
  const kubrick = [{ name: 'Stanley Kubrick', credits: 16 }];
  assert.equal(isNameSearch('kubrick', [{ title: 'Colour Me Kubrick', popularity: 48 }], kubrick), true);
  assert.equal(isNameSearch('king', [{ title: 'King Kong', popularity: 85 }], [{ name: 'Regina King', credits: 40 }]), false);
  assert.equal(isNameSearch('bruce', [{ title: 'Bruce Almighty', popularity: 80 }], lee), false);
  assert.equal(first('up'), 'Up');
  assert.equal(first('her'), 'Her');
});

// Other names a film goes by, which the catalog has and the test needs whatever is in the snapshot.
const ALSO = { Zootopia: ['Zootropolis', 'Zoomania', 'Zveropolis', 'Зверополис', 'Zootopie', 'Zwierzogrod', 'Zooutopia', 'Zveropolisas', 'Zoo a', 'Megapolis', '疯狂动物城'], 'Edge of Tomorrow': ['Live Die Repeat'] };
const also = (t) => ALSO[t.title] || [];
test('search: a film is found by the other names it goes by', () => {
  const docs = [...movies, titleDoc({ title: 'Zootopia', year: 2016, popularity: 80 }, [], ['Zootropolis'])];
  assert.equal(searchDocs('zootropolis', docs).items[0].title, 'Zootopia');
  assert.equal(searchDocs('zootropolis', docs).close, false);
  assert.equal(searchDocs('zootropolos', docs).items[0].title, 'Zootopia');
});

test('search: "the" counts when it is typed', () => {
  const docs = [titleDoc({ title: 'Room', year: 2015, popularity: 84 }), titleDoc({ title: 'The Room', year: 2003, popularity: 79 })];
  assert.equal(searchDocs('the room', docs).items[0].title, 'The Room');
  assert.equal(searchDocs('room', docs).items[0].title, 'Room');
});

test('search: nonsense and punctuation find nothing', () => {
  for (const q of ['zzzzqq', '!!!', '', '   ']) assert.deepEqual(search(q), { items: [], people: [], close: false, totalPages: 1 }, q);
});

test('search: more titles come page by page, each once and best first', () => {
  const docs = Array.from({ length: 95 }, (_, i) => titleDoc({ title: `Love ${i}`, year: 2000, popularity: 95 - i }));
  const pages = [1, 2, 3, 4].map((page) => searchDocs('love', docs, [], { page }));
  assert.deepEqual(pages.map((p) => p.items.length), [40, 40, 15, 0]);
  assert.ok(pages.every((p) => p.totalPages === 3 && !p.close));
  assert.deepEqual(pages.flatMap((p) => p.items.map((t) => t.title)), docs.map((d) => d.ref.title));
});

test('search: edits counts a swap of neighbours as one', () => {
  assert.equal(edits('teh', 'the'), 1);
  assert.equal(edits('godfathr', 'godfather'), 1);
  assert.equal(edits('spidermn', 'spidermanhomecoming', true), 1);
});

const php = spawnSync('php', ['-r', 'exit(extension_loaded("mysqli") && extension_loaded("mbstring") && extension_loaded("intl") ? 0 : 1);']);
test('search: the PHP API scores every title the same', { skip: php.status !== 0 && 'needs PHP with mysqli, mbstring and intl' }, () => {
  const queries = ['spiderman', 'spider-man', 'godfathr', 'godfather 1972', 'godfather 1973', 'star', 'the star', 'the up', 'tom hanks', 'leonardo dicapro', 'teh godfather',
    'shawshenk redemtion', 'wall e', 'et', 'it', 'up', 'amélie', 'fast & furious', 'jwas', 'blade runner 2049', 'miyazki', 'nolan inception', '千と千尋', 'zootropolis', 'live die repeat', 'zotropolis', 'зверополис', 'звереполис', 'megapolls'];
  const titles = snap.titles.map((t) => ({ id: t.id, title: t.title, original_title: t.originalTitle || null, year: t.year, people: cast(t).join(' '), also: also(t) }));
  const run = spawnSync('php', [new URL('./php-fit.php', import.meta.url).pathname], { input: JSON.stringify({ queries, titles }), maxBuffer: 1 << 28, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const theirs = JSON.parse(run.stdout);
  const docs = snap.titles.map((t) => titleDoc(t, cast(t), also(t)));
  queries.forEach((q, i) => docs.forEach((d, j) => {
    const f = fit(q, d);
    assert.deepEqual(theirs[i][j], [f.strict, f.close], `“${q}” against ${titles[j].title}`);
  }));
});

test('search: the PHP API’s first look for typos misses none', { skip: php.status !== 0 && 'needs PHP with mysqli, mbstring and intl' }, () => {
  const words = ['jaws', 'alien', 'matrix', 'godfather', 'spiderman', 'shawshankredemption', 'lordoftherings', 'dicaprio', 'шрек', 'миядзаки', 'унесенныепризраками', 'amelie'];
  const run = spawnSync('php', [new URL('./php-near.php', import.meta.url).pathname], { input: JSON.stringify(words), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.deepEqual(JSON.parse(run.stdout), []);
});

test('aliases: other names, not the same one again', () => {
  assert.deepEqual(aliasesOf('Zootopia', null, [{ kind: 'de', name: 'Zoomania' }, { kind: 'a', name: 'Zootropolis' }, { kind: 'fr', name: 'Zootopie' }, { kind: 'es', name: 'Zootopia' }]), ['Zootropolis', 'Zoomania', 'Zootopie']);
  assert.deepEqual(aliasesOf('Spirited Away', '千と千尋の神隠し', [{ kind: 'r', name: 'Sen to Chihiro no Kamikakushi' }, { kind: 'o', name: '千と千尋の神隠し' }]), ['Sen to Chihiro no Kamikakushi']);
  assert.deepEqual(aliasesOf('Spirited Away', null, [{ kind: 'ru', name: 'Унесённые призраками' }, { kind: 'hi', name: 'स्पिरिटेड अवे' }, { kind: 'w', name: 'Chihiro' }]), ['Chihiro', 'Унесённые призраками'], 'in letters search can read');
  assert.deepEqual(aliasesOf('Heat', null, [{ kind: 'de', name: 'Heat (Film)' }]), []);
  // Notes that tell articles or seasons apart aren't part of a name, but what else is in brackets may be.
  assert.deepEqual(aliasesOf('The Fury', null, [{ kind: 'fa', name: 'خشم (فیلم ۱۹۷۸)' }, { kind: 'pt', name: 'A Fúria (filme de 1978)' }, { kind: 'ja', name: 'フューリー (映画)' }, { kind: 'ko', name: '더 퓨리 시즌 1' }, { kind: 'it', name: 'Fury (il ritorno)' }]),
    ['Fury (il ritorno)', 'A Fúria', 'خشم', 'フューリー', '더 퓨리']);
  assert.deepEqual(aliasesOf('Spectre', null, [{ kind: 'vi', name: 'Ma' }]), []);
});
