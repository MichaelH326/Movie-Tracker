// Voice actors for titles already in the catalog, merged into each title's cast list with `voice: true`.
//   movies ← Wikidata "voice actor" (P725) statements, character from the "character role" qualifier.
//            Dubs are left out: a statement with a language qualifier counts only when it is the film's
//            original language. Toy Story, for one, has no on-screen cast at all, only voice actors.
//   shows  ← TVmaze cast credits marked `voice`, for animated shows (one request per show).
// New builds already pick these up (see wikidata.mjs and tvmaze.mjs); this pass upgrades an existing catalog.

import { sparql, getJSON, chunk, log } from './http.mjs';
import { label, values } from './wikidata.mjs';
import { characterName } from './characters.mjs';
import { transaction } from '../../server/db.mjs';
import { personId } from '../../server/people.mjs';

const val = (b, k) => b[k]?.value;
const qidOf = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const MAX_CAST = 16;

const voiceQuery = (ids) => `SELECT ?film ?pl ?sl ?role ?local WHERE {
  ${values(ids)}
  ?film p:P725 ?st. ?st ps:P725 ?p.
  OPTIONAL { ?st pq:P407 ?lang } OPTIONAL { ?film wdt:P364 ?orig } FILTER(!BOUND(?lang) || ?lang = ?orig)
  ${label('?p', 'pl')} FILTER(BOUND(?pl))
  ?p wikibase:sitelinks ?sl.
  OPTIONAL { ?st pq:P453 ?r. ?r rdfs:label ?role FILTER(LANG(?role) = "en") }
  OPTIONAL { ?st pq:P4633 ?role }
  BIND(EXISTS { ?film wdt:P495 ?c. ?p wdt:P27 ?c } || EXISTS { ?film wdt:P364 ?l. ?p wdt:P1412 ?l } AS ?local)
}`;

/** Some dubs carry no language qualifier. When two people voice the same character, keep those who are from
 *  the film's country or speak its original language. Errs on the side of keeping people: Jeremy Irons and
 *  Jim Cummings both stay as Scar, at the cost of the odd dub actor who also speaks English. Different characters are never dropped. */
export function dropDubs(voices) {
  const byChar = new Map();
  for (const v of voices) if (v.character) (byChar.get(v.character) || byChar.set(v.character, []).get(v.character)).push(v);
  const drop = new Set();
  for (const list of byChar.values()) if (list.length > 1 && list.some((v) => v.local)) list.filter((v) => !v.local).forEach((v) => drop.add(v));
  return voices.filter((v) => !drop.has(v));
}

async function robust(ids) {
  try { return await sparql(voiceQuery(ids)); } catch (err) {
    if (ids.length <= 5) { log(`  voices: giving up on ${ids.length} films (${err.message.slice(0, 50)})`); return []; }
    const mid = Math.ceil(ids.length / 2);
    return [...(await robust(ids.slice(0, mid))), ...(await robust(ids.slice(mid)))];
  }
}

/** Merge voice credits into a cast list: flag people already listed, append the rest by notability. */
export function mergeVoices(cast, voices) {
  const byId = new Map(cast.map((c) => [personId(c.name), c]));
  let changed = false;
  for (const v of voices) {
    const c = byId.get(personId(v.name));
    if (c) {
      if (!c.voice) { c.voice = true; changed = true; }
      if (!c.character && v.character) { c.character = v.character; changed = true; }
    } else if (cast.length < MAX_CAST) {
      const add = { name: v.name, character: v.character || '', voice: true };
      cast.push(add); byId.set(personId(v.name), add); changed = true;
    }
  }
  return changed;
}

export async function movieVoices(db, { batch = 150 } = {}) {
  const films = db.prepare("SELECT id, wikidata_id, cast_json FROM titles WHERE type = 'movie' AND wikidata_id IS NOT NULL").all();
  const byQid = new Map(films.map((f) => [f.wikidata_id, f]));
  const update = db.prepare('UPDATE titles SET cast_json = ? WHERE id = ?');
  let done = 0, titles = 0, credits = 0;
  for (const part of chunk([...byQid.keys()], batch)) {
    const rows = await robust(part);
    const per = new Map();
    for (const b of rows) {
      const q = qidOf(val(b, 'film')); const name = val(b, 'pl');
      const list = per.get(q) || new Map();
      const prev = list.get(name);
      const local = val(b, 'local') === 'true';
      const character = characterName(val(b, 'role'));
      if (!prev) list.set(name, { name, character, sl: Number(val(b, 'sl')) || 0, local });
      else { prev.character ||= character; prev.local ||= local; }
      per.set(q, list);
    }
    transaction(db, () => {
      for (const [q, list] of per) {
        const f = byQid.get(q); const cast = JSON.parse(f.cast_json || '[]');
        const voices = dropDubs([...list.values()]).sort((x, y) => y.sl - x.sl);
        if (mergeVoices(cast, voices)) { update.run(JSON.stringify(cast), f.id); titles++; credits += voices.length; }
      }
    });
    done += part.length;
    if (done % 3000 < batch) log(`voices (movies): ${done}/${byQid.size} checked, ${titles} titles updated`);
  }
  log(`voices (movies): ${titles} titles, ${credits} voice credits`);
}

export async function showVoices(db, { limit = 2000 } = {}) {
  const shows = db.prepare(`SELECT t.id, t.cast_json, s.source_id FROM titles t JOIN sources s ON s.title_id = t.id AND s.source = 'tvmaze'
    WHERE t.type = 'tv' AND t.cast_json != '[]' AND (t.genres LIKE '%Animation%' OR t.subtype = 'Animation')
    ORDER BY t.popularity DESC LIMIT ?`).all(limit);
  const update = db.prepare('UPDATE titles SET cast_json = ? WHERE id = ?');
  let titles = 0;
  for (const s of shows) {
    const credits = await getJSON(`https://api.tvmaze.com/shows/${s.source_id}/cast`).catch(() => null);
    if (!Array.isArray(credits)) continue;
    const voiced = new Set(credits.filter((c) => c.voice && c.person?.name).map((c) => personId(c.person.name)));
    const cast = JSON.parse(s.cast_json);
    let changed = false;
    for (const c of cast) if (voiced.has(personId(c.name)) && !c.voice) { c.voice = true; changed = true; }
    if (changed) { update.run(JSON.stringify(cast), s.id); titles++; }
  }
  log(`voices (shows): ${titles} of ${shows.length} animated shows updated`);
}
