// Two small files for the app, built from Wikidata and the catalog (catalog/mysql/). Run it after a new catalog is
// exported or after the Oscars, and commit the results.
//   web/data/checklists.json  films to tick off (web/js/views/checklists.js), Oscar winners and then the well-known animation
//                             studios: [[id, name, [film, …], group], …], newest first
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
  lists.push([id, name, kept.map((f) => Number(f.slice(1))), 'Oscars']);
}

// The animation studios people set out to see everything of. Films another studio made for them are left out.
const STUDIOS = [
  ['pixar', 'Pixar', ['Pixar'], 28, ['Planes', 'Care Bears: Journey to Joke-a-lot', 'Buzz Lightyear of Star Command: The Adventure Begins']],
  ['ghibli', 'Studio Ghibli', ['Studio Ghibli'], 23, ['Ghost in the Shell 2: Innocence']],
  ['disney', 'Disney animated classics', ['Walt Disney Animation Studios', 'Walt Disney Productions', 'Walt Disney Pictures', 'The Walt Disney Company'], 55, []],
  ['dreamworks', 'DreamWorks Animation', ['DreamWorks Animation'], 45, ['Joseph: King of Dreams', 'Trollhunters: Rise of the Titans', "Gabby's Dollhouse: The Movie", 'CoComelon: The Movie', 'How to Train Your Dragon 2025']],
  ['illumination', 'Illumination', ['Illumination'], 14, []],
  ['aardman', 'Aardman', ['Aardman Animations'], 9, []],
  ['laika', 'Laika', ['Laika'], 5, ['Corpse Bride', 'Moonwalker']],
];
// Disney's own list. Its studio went by several names, which it shares with films that aren't on the list.
const DISNEY = `Snow White and the Seven Dwarfs 1937; Pinocchio 1940; Fantasia 1940; Dumbo 1941; Bambi 1942; Saludos Amigos 1942; The Three Caballeros 1944; Make Mine Music 1946;
Fun and Fancy Free 1947; Melody Time 1948; The Adventures of Ichabod and Mr. Toad 1949; Cinderella 1950; Alice in Wonderland 1951; Peter Pan 1953; Lady and the Tramp 1955; Sleeping Beauty 1959;
One Hundred and One Dalmatians 1961; The Sword in the Stone 1963; The Jungle Book 1967; The Aristocats 1970; Robin Hood 1973; The Many Adventures of Winnie the Pooh 1977; The Rescuers 1977;
The Fox and the Hound 1981; The Black Cauldron 1985; The Great Mouse Detective 1986; Oliver & Company 1988; The Little Mermaid 1989; The Rescuers Down Under 1990; Beauty and the Beast 1991; Aladdin 1992;
The Lion King 1994; Pocahontas 1995; The Hunchback of Notre Dame 1996; Hercules 1997; Mulan 1998; Tarzan 1999; Fantasia 2000 1999; Dinosaur 2000; The Emperor's New Groove 2000;
Atlantis: The Lost Empire 2001; Lilo & Stitch 2002; Treasure Planet 2002; Brother Bear 2003; Home on the Range 2004; Chicken Little 2005; Meet the Robinsons 2007; Bolt 2008; The Princess and the Frog 2009;
Tangled 2010; Winnie the Pooh 2011; Wreck-It Ralph 2012; Frozen 2013; Big Hero 6 2014; Zootopia 2016; Moana 2016; Ralph Breaks the Internet 2018; Frozen 2 2019; Raya and the Last Dragon 2021; Encanto 2021;
Strange World 2022; Wish 2023; Moana 2 2024; Zootopia 2 2025`.split(/;\s*/);
const today = new Date().toISOString().slice(0, 10);
for (const [id, name, studios, least, others] of STUDIOS) {
  const kept = [...films].filter(([, m]) => {
    const dated = `${m.title} ${m.date.slice(0, 4)}`;
    if (id === 'disney') return DISNEY.includes(dated);
    return m.date <= today && !(m.runtime && m.runtime < 60) && m.studios.some((s) => studios.includes(s)) && !others.includes(m.title) && !others.includes(dated);
  }).sort((a, b) => b[1].date.localeCompare(a[1].date));
  if (kept.length < least) throw new Error(`Only ${kept.length} films for ${name}: keeping the old files`);
  console.log(`${name}: ${kept.length} films`);
  if (process.argv.includes('--show')) console.log(`  ${kept.map(([, m]) => `${m.title} ${m.date.slice(0, 4)}`).join(', ')}`);
  if (id === 'disney') console.log(`  not in the catalog: ${DISNEY.filter((d) => !kept.some(([, m]) => `${m.title} ${m.date.slice(0, 4)}` === d)).join(', ')}`);
  lists.push([id, name, kept.map(([f]) => Number(f.slice(1))), 'Animation studios']);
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
