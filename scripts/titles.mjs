// Titles that Wikidata has wrong: misspelled, translated by a machine, in another language although the film came out
// under an English name, or somebody's joke. catalog/titles.json has them, each compared with the film's Wikipedia
// article (2026-12-24): id → { title, original (what it's called in its own language), also (a name people may search for) }.
// Everything that writes the catalog goes through corrected(). names.mjs and the daily run (fresh.mjs) put them on the live
// site with titleStatements(), so the rows in catalog/mysql/ stay as they are.
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { BETWEEN, COLUMNS, TITLES, corrected, esc, norm, unesc, valuesIn } from './mysql-rows.mjs';

const DIR = 'catalog/mysql';
const at = Object.fromEntries(COLUMNS.titles.map((c, i) => [c, i]));
const names = (r) => norm(`${r.title} ${r.original_title || ''}`).trimEnd();

/** What brings the titles in one chunk of the catalog up to date. Each does nothing once it's done. */
export function titleStatements(sql, known = TITLES) {
  const out = [];
  for (const statement of sql.split(BETWEEN)) {
    if (!statement.startsWith('INSERT IGNORE INTO {P}titles (')) continue;
    for (const line of statement.split('\n')) { // a row a line: line breaks inside a value are escaped
      if (!line.startsWith("('movie:")) continue;
      const values = valuesIn(line), get = (c) => unesc(line.slice(...values[at[c]])) || null;
      const was = { id: get('id'), title: get('title'), original_title: get('original_title'), extra: get('extra') };
      const now = corrected(was, known), id = esc(was.id);
      if (now.title !== was.title) {
        // Both search columns start with the names. What comes after them stays: the live row may know more people by now.
        const after = (c) => `CONCAT(${esc(names(now))}, SUBSTRING(${c}, ${[...names(was)].length + 1}))`;
        const also = known[was.id].also ? `, ${esc(`|${norm(known[was.id].also)}`)}` : '';
        out.push(`UPDATE {P}titles SET search_title = ${after('search_title')}, search_text = CONCAT(${after('search_text')}${also}), original_title = ${esc(now.original_title)}, title = ${esc(now.title)} WHERE id = ${id} AND BINARY title = ${esc(was.title)}`);
      }
      if (now.extra !== was.extra) {
        const before = JSON.parse(was.extra), then = JSON.parse(now.extra);
        for (const k of ['prequel', 'sequel']) {
          const [a, b] = [before[k], then[k]].map((x) => JSON.stringify(x));
          if (a !== b) out.push(`UPDATE {P}titles SET extra = REPLACE(extra, ${esc(a)}, ${esc(b)}) WHERE id = ${id}`);
        }
      }
    }
  }
  return out;
}

export const allTitleStatements = () => readdirSync(DIR).filter((f) => f.endsWith('.gz')).sort()
  .flatMap((f) => titleStatements(gunzipSync(readFileSync(`${DIR}/${f}`)).toString()));
