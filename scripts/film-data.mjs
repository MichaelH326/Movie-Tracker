// What the scripts that build web/data/*.json share: asking Wikidata, and reading the films out of catalog/mysql/.
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { TITLES, unesc } from './mysql-rows.mjs';

/** One answer from Wikidata, as rows. */
export async function ask(query, tries = 4) {
  const res = await fetch(`https://query.wikidata.org/sparql?query=${encodeURIComponent(query)}`,
    { headers: { accept: 'application/sparql-results+json', 'user-agent': `KinoraCatalog/0.2 (${process.env.KINORA_CONTACT || 'https://github.com/MichaelH326/Movie-Tracker'})` } });
  if ((res.status === 429 || res.status >= 500) && tries > 1) { // asked too often, when it says how long to wait, or busy
    await new Promise((done) => { setTimeout(done, 1000 * Math.min(90, Number(res.headers.get('retry-after')) || 15)); });
    return ask(query, tries - 1);
  }
  if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
  return (await res.json()).results.bindings;
}
/** The id at the end of an entity's address. */
export const q = (v) => v.value.split('/').pop();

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
/** The catalog's films: id → { date, popularity, title, poster, runtime, studios, next }, where next is the films before and after it. */
export const films = new Map();
for (const f of readdirSync('catalog/mysql').filter((x) => x.endsWith('.gz')).sort()) {
  const sql = gunzipSync(readFileSync(`catalog/mysql/${f}`)).toString();
  for (const part of sql.split('\n--;;\n')) {
    const head = part.match(/^INSERT IGNORE INTO \{P\}titles \(([^)]*)\) VALUES\n/);
    if (!head) continue;
    const at = Object.fromEntries(head[1].split(', ').map((name, i) => [name, i]));
    for (const m of part.matchAll(/(?<=^|\n)\('movie:/g)) {
      const r = rowAt(part, m.index), extra = r[at.extra] === 'NULL' ? {} : JSON.parse(unesc(`'${r[at.extra]}'`));
      films.set(r[at.id].slice(6), { date: r[at.date] === 'NULL' ? '9999' : r[at.date], popularity: Number(r[at.popularity]),
        title: TITLES[r[at.id]]?.title || unesc(`'${r[at.title]}'`), poster: r[at.poster] !== 'NULL' && r[at.poster] !== '',
        runtime: Number(r[at.runtime]) || 0, studios: extra.studios || [],
        next: [extra.prequel, extra.sequel].filter(Boolean).map((x) => x.id.replace('movie:', '')) });
    }
  }
}
