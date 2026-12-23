// The other names a film or show goes by, for search: "Zootropolis" is Zootopia, "Money Heist" La Casa de Papel.
// Wikidata's English aliases, its names in the larger languages, and titles written in our letters. Kept in
// extra.altTitles, best known first; mysql-rows.mjs puts them behind the names in search_text.
import { sparql, chunk, log } from './http.mjs';
import { transaction } from '../../server/db.mjs';
import { norm } from '../../web/js/match.js';

const MOST = 8;
const plain = (s) => norm(s).replaceAll(' ', '');
const latin = (s) => !/[^\u0000-\u024f\u1e00-\u1eff\u2000-\u206f]/.test(s);

/** The names worth looking for, out of [{ kind, name }]: not the ones that say the same, and none that is only a description. */
export function aliasesOf(title, original, found) {
  const have = new Set([title, original].filter(Boolean).map(plain)), out = [];
  const rank = { a: 0, r: 1, o: 2 }; // English aliases, then romanised titles, the original, and the rest
  for (const { name } of [...found].sort((x, y) => (rank[x.kind] ?? 3) - (rank[y.kind] ?? 3))) {
    const text = name.replace(/ \((\d{4} )?(film|movie|TV series|.{2,12} film)[^)]*\)$/i, '').trim(), key = plain(text);
    if (key.length < 2 || text.length > 70 || !latin(text) || have.has(key) || /^(the )?(untitled|\d{4} film)/i.test(text)) continue;
    // "Lion King" and "The Lion King: 1994" find it already.
    if (plain(title).includes(key)) continue;
    have.add(key); out.push(text);
    if (out.length === MOST) break;
  }
  return out;
}

const query = (ids) => `SELECT ?f ?a ?k WHERE { VALUES ?f { ${ids.map((q) => `wd:${q}`).join(' ')} }
  { ?f skos:altLabel ?a FILTER(LANG(?a) IN ("en", "en-gb", "en-us", "mul")) BIND("a" AS ?k) }
  UNION { ?f rdfs:label ?a FILTER(LANG(?a) IN ("en-gb", "en-us", "en-ca", "ja-latn", "es", "fr", "de", "it", "pt-br")) BIND(LANG(?a) AS ?k) }
  UNION { ?f wdt:P2125 ?a BIND("r" AS ?k) } UNION { ?f wdt:P1476 ?a BIND("o" AS ?k) } }`;

/** Fills in extra.altTitles for these titles, or for all that were never asked about. */
export async function addAliases(db, answers = null) {
  const rows = db.prepare("SELECT id, wikidata_id, title, original_title, extra FROM titles WHERE wikidata_id IS NOT NULL AND IFNULL(extra, '') NOT LIKE '%\"altTitles\"%'").all();
  const set = db.prepare('UPDATE titles SET extra = ? WHERE id = ?');
  for (const part of chunk(rows, 250)) {
    const found = new Map();
    for (const b of answers ? part.flatMap((r) => answers.get(r.wikidata_id) || []) : await sparql(query(part.map((r) => r.wikidata_id)))) {
      const f = b.f.value.split('/').pop();
      found.set(f, [...(found.get(f) || []), { kind: b.k.value, name: b.a.value }]);
    }
    transaction(db, () => { for (const r of part) set.run(JSON.stringify({ ...JSON.parse(r.extra || '{}'), altTitles: aliasesOf(r.title, r.original_title, found.get(r.wikidata_id) || []) }), r.id); });
  }
  log(`aliases: asked for ${rows.length} titles`);
}
