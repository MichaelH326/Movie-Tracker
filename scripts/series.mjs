// Film series for the Series pages (web/js/series.js): which catalog films belong together, in the order they came out.
// Wikidata lists both a series' films and each film's series; the two are joined, cut down to films in the catalog
// (catalog/mysql/), and tidied: studio lists and sagas inside a bigger one aren't something people watch in order.
// Films that only name the one before or after them are joined up as well.
// Writes web/data/series.json: [[id, name, [film, …]], …], best known first, with "movie:Q" left off the films.
// Run it after a new catalog is exported, and commit the result.
//   node scripts/series.mjs
import { writeFileSync } from 'node:fs';
import { ask, q, films } from './film-data.mjs';
import { norm } from '../web/js/match.js';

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

// ---------- a film and its sequels ----------
// Most aren't a series to Wikidata: Gladiator, Moana and Beetlejuice only say what comes next. "Next" there can also be
// the studio's or the director's next film, so the names have to have something in common, or be here.
const TOGETHER = {
  'Hannibal Lecter': ['Q886719', 'Q133654', 'Q722682', 'Q9125658', 'Q3114616'], 'Robert Langdon': ['Q160560', 'Q192934', 'Q18192306'], 'The Shining': ['Q186341', 'Q56881169'],
  'Rosemary’s Baby': ['Q607179', 'Q112865585'], Riddick: ['Q429934', 'Q471976', 'Q1960913'], 'View Askewniverse': ['Q747877', 'Q39999', 'Q40115', 'Q40187', 'Q832190', 'Q784514', 'Q55258972', 'Q107871488'],
  'The Hustler': ['Q1130084', 'Q470916'], Enchanted: ['Q490464', 'Q27121159'], 'Romancing the Stone': ['Q502629', 'Q759420'], Frozen: ['Q246283', 'Q24733929', 'Q116740642'], 'Knocked Up': ['Q222800', 'Q1090390'],
  Chinatown: ['Q644987', 'Q961829'], 'Saturday Night Fever': ['Q47654', 'Q155458'], 'The Fugitive': ['Q156309', 'Q499535'], Yojimbo: ['Q20475', 'Q575014'], 'Wings of Desire': ['Q156911', 'Q657477'], 'Peter Pan': ['Q270470', 'Q610262'],
  'The Muppets': ['Q1518589', 'Q1218526', 'Q1214915', 'Q714721', 'Q1788520', 'Q1458649', 'Q550558', 'Q4120951'], Enthiran: ['Q283490', 'Q21095433'], 'Once Upon a Time in Hollywood': ['Q47300912', 'Q134236545'],
  'In the Heat of the Night': ['Q622240', 'Q2437383'], 'The Last Picture Show': ['Q1218959', 'Q1757908'], 'Monty Python': ['Q16403', 'Q25043'], 'Planet of the Apes': ['Q59534', 'Q469624'],
  'Wallace & Gromit': ['Q1783701', 'Q1969617', 'Q400097', 'Q318428', 'Q501348', 'Q126390903'], 'Scooby-Doo': ['Q2275539', 'Q2607912'],
};
const COMMON = new Set('the and part with from movie film chapter volume three four five dead last first love night home life little world black white story death return house game blood great road secret king'.split(' '));
const telling = (title) => norm(title).split(' ').filter((w) => w.length > 3 && !COMMON.has(w));
const stem = (title) => norm(title).replace(/^the /, '').replace(/ (part )?(\d|ii|iii|iv|v|two|three)$/, '');
const alike = (a, b) => norm(a) !== norm(b) && (telling(a).some((x) => telling(b).some((y) => x.startsWith(y) || y.startsWith(x)))
  || norm(a).startsWith(stem(b)) || norm(b).startsWith(stem(a)));
const group = new Map(); // film → the films it goes with, the same Set for each of them
const join = (a, b) => {
  const all = new Set([...(group.get(a) || [a]), ...(group.get(b) || [b])]);
  for (const f of all) group.set(f, all);
};
for (const [id, f] of films) for (const n of f.next) if (films.has(n) && alike(f.title, films.get(n).title)) join(id, n);
for (const set of Object.values(TOGETHER).map((ids) => ids.filter((f) => films.has(f)))) for (const f of set.slice(1)) join(set[0], f);
const byDate = (set) => [...set].sort((a, b) => films.get(a).date.localeCompare(films.get(b).date));
/** "Ace Ventura", which each of them starts with, or the first one's name. */
const nameFor = (ids) => {
  const [first, ...rest] = ids.map((f) => films.get(f).title), short = first.split(/: | [–—] /)[0];
  return Object.keys(TOGETHER).find((n) => TOGETHER[n].some((f) => ids.includes(f))) || (rest.every((t) => norm(t).startsWith(norm(short))) ? short : first);
};
const CALLED = { 'National Lampoon\'s Vacation': 'Vacation', Bean: 'Mr. Bean', 'Murder, She Said': 'Miss Marple', 'Naruto the Movie: Ninja Clash in the Land of Snow': 'Naruto', 'Shin Godzilla': 'Godzilla (since 2016)', 'The SpongeBob SquarePants Movie': 'SpongeBob SquarePants',
  'Ernest Goes to Camp': 'Ernest', 'Neon Genesis Evangelion: Death & Rebirth': 'Neon Genesis Evangelion', 'Caravan of Courage: An Ewok Adventure': 'Ewok Adventures', 'Garfield Gets Real': 'Garfield (animated)' };
// Not in the order one would watch them, or in another series in part.
const NEITHER = /^(Godzilla, King|Godzilla vs|Ghidorah|Destroy All Monsters|Mickey's Magical|A Short Film About|Arthur \(|The Secret Life of Walter)/;
const inOne = (set) => list.some((s) => [...set].filter((f) => s.set.has(f)).length >= set.size / 2);
const pairs = [...new Set(group.values())].filter((set) => !inOne(set) && [...set].some((f) => films.get(f).popularity > 30));
list.push(...pairs.map((set) => { const ids = byDate(set); const name = nameFor(ids); return { id: ids[0], raw: CALLED[name] || name, set }; }).filter((s) => !NEITHER.test(s.raw)));

// Toy Story is five films. The shorts and Christmas specials in between are for looking up, not for "Next" and "3 of 5". Wallace & Gromit are mostly shorts.
const short = (f) => films.get(f).runtime > 0 && films.get(f).runtime < 45;
for (const s of list) {
  const long = [...s.set].filter((f) => !short(f));
  if (long.length > 1 && long.length >= s.set.size / 2) s.set = new Set(long);
}

const out = list.map((s) => {
  const inOrder = [...s.set].sort((a, b) => films.get(a).date.localeCompare(films.get(b).date) || Number(a.slice(1)) - Number(b.slice(1)));
  const fame = inOrder.map((f) => films.get(f).popularity).sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0) / Math.min(3, inOrder.length);
  return { row: [s.id, RENAME[s.id] || tidy(s.raw), inOrder.map((f) => Number(f.slice(1)))], fame };
}).sort((a, b) => b.fame - a.fame);
// Series of the same name are told apart by their years: "Dracula (1958–1974)".
const yearOf = (n) => films.get(`Q${n}`).date.slice(0, 4);
const twice = out.filter((s) => out.some((o) => o !== s && o.row[1] === s.row[1]));
for (const { row } of twice) row[1] += ` (${[...new Set([yearOf(row[2][0]), yearOf(row[2].at(-1))])].join('–')})`;
if (out.length < 200) throw new Error(`Only ${out.length} series: keeping the old file`);
writeFileSync(OUT, `[\n${out.map((s) => JSON.stringify(s.row)).join(',\n')}\n]\n`);
console.log(`series: ${out.length}, with ${out.reduce((n, s) => n + s.row[2].length, 0)} films (catalog: ${films.size})`);
