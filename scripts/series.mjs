// Film series for the Series pages (web/js/series.js): which catalog films belong together, in the order they came out.
// Wikidata lists both a series' films and each film's series; the two are joined, cut down to films in the catalog
// (catalog/mysql/), and tidied: studio lists and sagas inside a bigger one aren't something people watch in order.
// Writes web/data/series.json: [[id, name, [film, …]], …], best known first, with "movie:Q" left off the films.
// Run it after a new catalog is exported, and commit the result.
//   node scripts/series.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const OUT = 'web/data/series.json';
const FILM_SERIES = '?s wdt:P31/wdt:P279* wd:Q24856 .';
async function ask(query, tries = 4) {
  const res = await fetch(`https://query.wikidata.org/sparql?query=${encodeURIComponent(query)}`,
    { headers: { accept: 'application/sparql-results+json', 'user-agent': 'KinoraCatalog/0.2 (https://github.com/MichaelH326/Movie-Tracker)' } });
  if (res.status === 429 && tries > 1) { // asked too often: it says how long to wait
    await new Promise((done) => { setTimeout(done, 1000 * Math.min(90, Number(res.headers.get('retry-after')) || 15)); });
    return ask(query, tries - 1);
  }
  if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
  return (await res.json()).results.bindings;
}
const q = (v) => v.value.split('/').pop();

// ---------- the catalog's films: id → { date, popularity } ----------
/** The values of one "(…)" row of an INSERT, from where it opens. Quotes are escaped with a backslash (export-mysql.mjs). */
function rowAt(sql, i) {
  const out = [];
  while (sql[i] !== ')') {
    i++;
    if (sql[i] === "'") {
      let j = i + 1;
      while (sql[j] !== "'") j += sql[j] === '\\' ? 2 : 1;
      out.push(sql.slice(i + 1, j));
      i = j + 1;
    } else {
      let j = i;
      while (sql[j] !== ',' && sql[j] !== ')') j++;
      out.push(sql.slice(i, j));
      i = j;
    }
  }
  return out;
}
const films = new Map();
for (const f of readdirSync('catalog/mysql').filter((x) => x.endsWith('.gz')).sort()) {
  const sql = gunzipSync(readFileSync(`catalog/mysql/${f}`)).toString();
  for (const part of sql.split('\n--;;\n')) {
    const head = part.match(/^INSERT IGNORE INTO \{P\}titles \(([^)]*)\) VALUES\n/);
    if (!head) continue;
    const at = Object.fromEntries(head[1].split(', ').map((name, i) => [name, i]));
    for (const m of part.matchAll(/(?<=^|\n)\('movie:/g)) {
      const r = rowAt(part, m.index);
      films.set(r[at.id].slice(6), { date: r[at.date] === 'NULL' ? '9999' : r[at.date], popularity: Number(r[at.popularity]) });
    }
  }
}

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
const RENAME = { Q26214973: 'Middle-earth', Q2532722: 'Barbie', Q868683: 'Bourne', Q652599: 'Twilight', Q2111133: 'Batman (all films)', Q18914861: 'Batman (1989–1997)' };
const NOT_A_SERIES = /^list of (?!Barbie)|^production of|Our Series$|feature films?$|Original Movies$|\bPhase (One|Two|Three|Four|Five|Six)\b|\b(Infinity|Multiverse) Saga\b|comedies$|spin-offs?$|westerns with|^Baltimore Films$|\bproductions?$/i;
const tidy = (name) => (name === 'The Divergent Series' ? 'Divergent' : name).replace(/^(\S.*?) in film$/, '$1').replace(/\s+\(?(film series|film franchise|films|franchise|series)\)?$/i, '').trim();

let list = [...series].map(([id, set]) => ({ id, raw: names.get(id) || '', set }))
  .filter((s) => s.raw && s.set.size > 1 && !NOT_A_SERIES.test(s.raw))
  .sort((a, b) => b.set.size - a.set.size || Number(a.id.slice(1)) - Number(b.id.slice(1)));
// Nearly the same films under two names (James Bond, and the Eon films): the longer list stays.
list = list.filter((s, i) => !list.slice(0, i).some((o) => {
  const both = [...s.set].filter((f) => o.set.has(f)).length;
  return both / (s.set.size + o.set.size - both) > 0.7 || (s.set.size === 2 && both === 2); // or two films out of a longer one
}));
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
