// Film series for the Series pages (web/js/series.js): which catalog films belong together, in the order they came out.
// Wikidata lists both a series' films and each film's series; the two are joined, cut down to films in the catalog
// (catalog/mysql/), and tidied: studio lists and sagas inside a bigger one aren't something people watch in order.
// Writes web/data/series.json: [[id, name, [film, …]], …], best known first, with "movie:Q" left off the films.
// Run it after a new catalog is exported, and commit the result.
//   node scripts/series.mjs
import { writeFileSync } from 'node:fs';
import { ask, q, films } from './film-data.mjs';

const OUT = 'web/data/series.json';
const FILM_SERIES = '?s wdt:P31/wdt:P279* wd:Q24856 .';
// ---------- Wikidata ----------
const members = await ask(`SELECT ?s ?f WHERE { ${FILM_SERIES} ?f wdt:P179 ?s }`);
const parts = await ask(`SELECT ?s ?f WHERE { ${FILM_SERIES} ?s wdt:P527 ?f }`);
const labels = await ask(`SELECT ?s ?n (LANG(?n) AS ?l) WHERE { ${FILM_SERIES} ?s rdfs:label ?n FILTER(LANG(?n) IN ("en", "mul")) }`);
const names = new Map();
for (const b of labels) if (b.l.value === 'en' || !names.has(q(b.s))) names.set(q(b.s), b.n.value);
const series = new Map();
for (const b of [...members, ...parts]) {
  const f = q(b.f);
  if (films.has(f)) (series.get(q(b.s)) || series.set(q(b.s), new Set()).get(q(b.s))).add(f);
}

// ---------- tidying ----------
const RENAME = { Q26214973: 'Middle-earth', Q2532722: 'Barbie', Q868683: 'Bourne', Q652599: 'Twilight', Q2111133: 'Batman (all films)', Q18914861: 'Batman (1989–1997)',
  Q125153227: 'Super Mario', Q136555700: 'DC Universe', Q123436631: 'The Butterfly Effect', Q6807857: 'Meet the Parents', Q61045558: 'Godzilla (anime)', Q65996315: 'The Amazing Spider-Man (1977–1981)' };
const NOT_A_SERIES = /^list of (?!Barbie)|^production of|\bOur Series\b|feature films?$|Original Movies$|\bPhase (One|Two|Three|Four|Five|Six)\b|\b(Infinity|Multiverse) Saga\b|comedies$|spin-offs?$|westerns with|^Baltimore Films$|^Warner Bros\. Animation|\bproductions?$/i;
const tidy = (name) => (name === 'The Divergent Series' ? 'Divergent' : name).replace(/^(\S.*?) in film$/, '$1').replace(/\s+\(?(film series|film franchise|films|franchise|series)\)?$/i, '').trim();

let list = [...series].map(([id, set]) => ({ id, raw: names.get(id) || '', set }))
  .filter((s) => s.raw && s.set.size > 1 && !NOT_A_SERIES.test(s.raw))
  .sort((a, b) => b.set.size - a.set.size || Number(a.id.slice(1)) - Number(b.id.slice(1)));
// Nearly the same films under two names (James Bond, and the Eon films): the longer list stays.
list = list.filter((s, i) => !list.slice(0, i).some((o) => {
  const both = [...s.set].filter((f) => o.set.has(f)).length;
  return both / (s.set.size + o.set.size - both) > 0.7 || (s.set.size === 2 && both === 2); // or two films out of a longer one
}));
// Nor a series nothing should suggest (see scripts/ingest/views.mjs).
list = list.filter((s) => [...s.set].some((f) => films.get(f).popularity > 30) && s.raw !== 'Ilsa');
const out = list.map((s) => {
  const inOrder = [...s.set].sort((a, b) => films.get(a).date.localeCompare(films.get(b).date) || Number(a.slice(1)) - Number(b.slice(1)));
  const fame = inOrder.map((f) => films.get(f).popularity).sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0) / Math.min(3, inOrder.length);
  return { row: [s.id, RENAME[s.id] || tidy(s.raw), inOrder.map((f) => Number(f.slice(1)))], fame };
}).sort((a, b) => b.fame - a.fame);
// Series of the same name are told apart by their years: "Dracula (1958–1974)".
const yearOf = (n) => films.get(`Q${n}`).date.slice(0, 4);
const twice = out.filter((s) => out.some((o) => o !== s && o.row[1] === s.row[1]));
for (const { row } of twice) row[1] += ` (${yearOf(row[2][0])}–${yearOf(row[2].at(-1))})`;
if (out.length < 200) throw new Error(`Only ${out.length} series: keeping the old file`);
writeFileSync(OUT, `[\n${out.map((s) => JSON.stringify(s.row)).join(',\n')}\n]\n`);
console.log(`series: ${out.length}, with ${out.reduce((n, s) => n + s.row[2].length, 0)} films (catalog: ${films.size})`);
