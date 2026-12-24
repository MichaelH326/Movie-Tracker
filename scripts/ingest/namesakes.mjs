// Two people with one name: Steve McQueen the actor and Steve McQueen the director. Names are all a film's credits have,
// so without this everything by one would be on the other's page. Wikidata knows who is who.
//
// catalog/namesakes.json: { name: [qid, qid, …] }, the best known of them first. That one keeps the plain address
// (person:steve-mcqueen); the others get their number at the end (person:steve-mcqueen-q706475). A film with one of the
// others in it says so in extra.who: { name: person id }, which personId() goes by.
import { existsSync, readFileSync } from 'node:fs';
import { sparql, chunk, log } from './http.mjs';
import { transaction } from '../../server/db.mjs';
import { personId } from '../../server/people.mjs';

const FILE = 'catalog/namesakes.json';
export const namesakes = () => new Map(existsSync(FILE) ? Object.entries(JSON.parse(readFileSync(FILE, 'utf8'))) : []);
const JOBS = ['P161', 'P57', 'P58', 'P162', 'P86', 'P725', 'P344', 'P1040', 'P1431'].map((x) => `wdt:${x}`).join('|');
export const namesakeId = (name, qid) => `${personId(name)}-${qid.toLowerCase()}`;

const credited = (extra, cast, director) => new Set([...(director || '').split(', '), ...cast.map((c) => c.name), ...(extra.staff || []).map((s) => s.name)]);

/** The names in `known` that a film credits: [{ id, film, name }]. */
export function shared(db, known) {
  const out = [];
  for (const t of db.prepare("SELECT id, wikidata_id, cast_json, director, extra FROM titles WHERE type = 'movie' AND wikidata_id IS NOT NULL").iterate()) {
    for (const name of credited(JSON.parse(t.extra || '{}'), JSON.parse(t.cast_json || '[]'), t.director)) if (known.has(name)) out.push({ id: t.id, film: t.wikidata_id, name });
  }
  return out;
}

/** Writes down who is meant. `who` is [{ id, name, qids }]: the namesakes Wikidata has on that film. */
export function note(db, known, who) {
  const get = db.prepare('SELECT extra FROM titles WHERE id = ?'), set = db.prepare('UPDATE titles SET extra = ? WHERE id = ?');
  let n = 0;
  transaction(db, () => {
    for (const { id, name, qids } of who) {
      const here = (known.get(name) || []).filter((q) => qids.includes(q));
      if (here.length !== 1 || here[0] === known.get(name)[0]) continue; // the best known one, or both in one film
      const extra = JSON.parse(get.get(id).extra || '{}');
      set.run(JSON.stringify({ ...extra, who: { ...extra.who, [name]: namesakeId(name, here[0]) } }), id);
      n++;
    }
  });
  return n;
}

/** For films that are new: who of several people with a name worked on them. Before buildPeople. */
export async function tellApart(db) {
  const known = namesakes(), films = shared(db, known), found = new Map();
  for (const part of chunk(films, 100)) {
    const rows = await sparql(`SELECT ?film ?p WHERE { VALUES (?film ?p) { ${part.flatMap(({ film, name }) => known.get(name).map((q) => `(wd:${film} wd:${q})`)).join(' ')} } ?film ${JOBS} ?p }`);
    for (const r of rows) { const f = r.film.value.split('/').pop(); found.set(f, [...(found.get(f) || []), r.p.value.split('/').pop()]); }
  }
  log(`namesakes: ${note(db, known, films.map((x) => ({ ...x, qids: found.get(x.film) || [] })))} of ${films.length} credits are someone's with a better known namesake`);
}
