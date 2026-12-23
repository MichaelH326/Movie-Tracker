// Two small files for the app, built from Wikidata and the catalog (catalog/mysql/). Run it after a new catalog is
// exported or after the Oscars, and commit the results.
//   web/data/checklists.json  Oscar winners to tick off (web/js/checklists.js): [[id, name, [film, …]], …], newest first
//   web/data/puzzle.json      the films of the daily puzzle (web/js/puzzle.js), one a day in this order: [film, …]
// Films are written without their "movie:Q".
//   node scripts/lists.mjs
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ask, q, films } from './film-data.mjs';

const AWARDS = [
  ['best-picture', 'Best Picture winners', 'Q102427', 90],
  ['best-animated', 'Best Animated Feature winners', 'Q106800', 20],
  ['best-international', 'Best International Feature winners', 'Q105304', 60, '1957'], // before that, honorary awards
];
const lists = [];
for (const [id, name, award, least, since = ''] of AWARDS) {
  const rows = await ask(`SELECT ?f ?t WHERE { ?f p:P166 ?s . ?s ps:P166 wd:${award} . OPTIONAL { ?s pq:P585 ?t } ?f wdt:P31/wdt:P279* wd:Q11424 }`);
  const year = new Map(rows.map((b) => [q(b.f), b.t?.value.slice(0, 4) || '']));
  const won = [...year.keys()].filter((f) => year.get(f) >= since);
  const missing = won.filter((f) => !films.has(f));
  const kept = won.filter((f) => films.has(f)).sort((a, b) => (year.get(b) || films.get(b).date).localeCompare(year.get(a) || films.get(a).date) || films.get(b).date.localeCompare(films.get(a).date));
  if (kept.length < least) throw new Error(`Only ${kept.length} films for ${name}: keeping the old files`);
  console.log(`${name}: ${kept.length} films${missing.length ? `, and not in the catalog: ${missing.join(', ')}` : ''}`);
  lists.push([id, name, kept.map((f) => Number(f.slice(1)))]);
}
writeFileSync('web/data/checklists.json', `[\n${lists.map((l) => JSON.stringify(l)).join(',\n')}\n]\n`);

// The puzzle: well-known films with a poster. Those already in the file keep their day, and new ones go at the end.
const PUZZLES = 500;
const FILE = 'web/data/puzzle.json';
const before = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : [];
const shuffle = (f) => createHash('sha256').update(`kinora-puzzle:${f}`).digest('hex');
const known = [...films].filter(([f, m]) => m.poster && m.date < new Date().toISOString().slice(0, 10) && !before.includes(Number(f.slice(1))))
  .sort((a, b) => b[1].popularity - a[1].popularity).slice(0, Math.max(0, PUZZLES - before.length)).map(([f]) => f).sort((a, b) => shuffle(a).localeCompare(shuffle(b)));
const all = [...before, ...known.map((f) => Number(f.slice(1)))];
writeFileSync(FILE, `${JSON.stringify(all)}\n`);
console.log(`puzzle: ${all.length} films, ${known.length} of them new`);
if (process.argv.includes('--show')) for (const f of all.slice(0, 40)) console.log(films.get(`Q${f}`)?.title);
