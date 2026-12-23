// Enrich people pages from free sources, most popular people first (resumable):
//   1. Wikidata ids: matched through the films they're credited on (cast / director / writer / voice statements),
//      so a name is only linked to the person actually credited on that film.
//   2. Wikidata facts (CC0): description, birth and death dates, birthplace, occupations, Wikipedia article.
//   3. Photo: the person's Wikidata image, which lives on Wikimedia Commons (free licenses only); each
//      file's author and license are confirmed and stored, otherwise the photo isn't used.
//   4. Bio: the intro of their English Wikipedia article (CC BY-SA).

import { sparql, getJSON, chunk, log } from './http.mjs';
import { transaction } from '../../server/db.mjs';
import { PEOPLE_SCHEMA, personId } from '../../server/people.mjs';
import { namesakes } from './namesakes.mjs';
import { summariesOf } from './wikipedia.mjs';
import { commonsThumb, credits as fileCredits } from './posters.mjs';

const qidOf = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const val = (b, k) => b[k]?.value;
const label = (item, v) => `OPTIONAL { ${item} rdfs:label ?${v}En FILTER(LANG(?${v}En) = "en") }
    OPTIONAL { ${item} rdfs:label ?${v}Mul FILTER(LANG(?${v}Mul) = "mul") }
    BIND(COALESCE(?${v}En, ?${v}Mul) AS ?${v})`;

async function robust(make, ids, name) {
  try { return await sparql(make(ids)); } catch (err) {
    if (ids.length <= 5) { log(`  people ${name}: giving up on ${ids.length} (${err.message.slice(0, 50)})`); return []; }
    const mid = Math.ceil(ids.length / 2);
    return [...(await robust(make, ids.slice(0, mid), name)), ...(await robust(make, ids.slice(mid), name))];
  }
}

const JOBS = ['P161', 'P57', 'P58', 'P162', 'P86', 'P725', 'P344', 'P1040', 'P1431'];

/** Step 1: find Wikidata ids for the top people through their most popular films. */
async function matchIds(db, people) {
  const top = db.prepare(`SELECT t.wikidata_id AS film FROM credits c JOIN titles t ON t.id = c.title_id
    WHERE c.person_id = ? AND t.wikidata_id IS NOT NULL ORDER BY t.popularity DESC LIMIT ?`);
  // Someone with a better known namesake has the number in the id already.
  const found = new Map(people.filter((p) => /-q\d+$/.test(p.id)).map((p) => [p.id, p.id.slice(p.id.lastIndexOf('-') + 1).toUpperCase()]));
  // The best known of a name comes first in the list.
  const known = new Map([...namesakes()].map(([name, qids]) => [personId(name), qids[0]]));
  for (const { id } of people) if (known.has(id)) found.set(id, known.get(id));
  for (const part of chunk(people, 100)) {
    // By name first, which the query service finds at once, and then only those who worked on the film.
    const rows = await robust((some) => `SELECT DISTINCT ?p ?name WHERE { hint:Query hint:optimizer "None".
      VALUES (?name ?film) { ${some.flatMap((p) => top.all(p.id, 2).flatMap(({ film }) => ['en', 'mul'].map((l) => `(${JSON.stringify(p.name)}@${l} wd:${film})`))).join(' ')} }
      ?p rdfs:label ?name.
      ?film ${JOBS.map((x) => 'wdt:' + x).join('|')} ?p.
    }`, part, 'ids');
    const ids = new Map(rows.map((b) => [val(b, 'name'), qidOf(val(b, 'p'))]));
    for (const p of part) if (ids.has(p.name) && !found.has(p.id)) found.set(p.id, ids.get(p.name));
  }
  // The rest are written another way there ("Lee Min-ho", "Yuki Kaji"), or presented or created the show: everyone who
  // worked on their best known titles is asked for, and compared as Kinora writes names in addresses.
  const rest = people.filter((p) => !found.has(p.id)), about = new Map(rest.map((p) => [p.id, top.all(p.id, 5).map((x) => x.film)]));
  for (const part of chunk([...new Set([...about.values()].flat())], 25)) {
    const rows = await robust((some) => `SELECT DISTINCT ?film ?p ?name WHERE { VALUES ?film { ${some.map((q) => `wd:${q}`).join(' ')} }
      ?film ${[...JOBS, 'P170', 'P371'].map((x) => `wdt:${x}`).join('|')} ?p. ?p rdfs:label ?name FILTER(LANG(?name) IN ("en", "mul")) }`, part, 'other spellings');
    const credited = new Map(rows.map((b) => [`${qidOf(val(b, 'film'))} ${personId(val(b, 'name'))}`, qidOf(val(b, 'p'))]));
    for (const [id, films] of about) for (const f of films) if (!found.has(id) && credited.has(`${f} ${id}`)) found.set(id, credited.get(`${f} ${id}`));
  }
  return found;
}

/** Steps 2 and 3: facts and photos for matched people. */
async function facts(qids) {
  const out = new Map();
  for (const part of chunk(qids, 150)) {
    const basics = await robust((ids) => `SELECT ?p ?desc ?born ?died ?image ?article WHERE {
      VALUES ?p { ${ids.map((q) => 'wd:' + q).join(' ')} }
      OPTIONAL { ?p schema:description ?desc FILTER(LANG(?desc) = "en") }
      OPTIONAL { ?p wdt:P569 ?born }
      OPTIONAL { ?p wdt:P570 ?died }
      OPTIONAL { ?p wdt:P18 ?image }
      OPTIONAL { ?article schema:about ?p; schema:isPartOf <https://en.wikipedia.org/> }
    }`, part, 'facts');
    const more = await robust((ids) => `SELECT ?p ?place (GROUP_CONCAT(DISTINCT ?occ; separator="|") AS ?occs) WHERE {
      VALUES ?p { ${ids.map((q) => 'wd:' + q).join(' ')} }
      OPTIONAL { ?p wdt:P19 ?pl. ${label('?pl', 'place')} }
      OPTIONAL { ?p wdt:P106 ?o. ?o rdfs:label ?occ FILTER(LANG(?occ) = "en") }
    } GROUP BY ?p ?place`, part, 'occupations');
    for (const b of basics) {
      const q = qidOf(val(b, 'p'));
      const f = out.get(q) || {};
      f.description ||= val(b, 'desc');
      f.born ||= val(b, 'born')?.slice(0, 10);
      f.died ||= val(b, 'died')?.slice(0, 10);
      f.image ||= val(b, 'image') && decodeURIComponent(val(b, 'image').slice(val(b, 'image').lastIndexOf('/') + 1)).replace(/ /g, '_');
      const art = val(b, 'article');
      if (art) f.enwiki ||= decodeURIComponent(art.replace('https://en.wikipedia.org/wiki/', '')).replace(/_/g, ' ');
      out.set(q, f);
    }
    for (const b of more) {
      const f = out.get(qidOf(val(b, 'p'))) || {};
      f.birthplace ||= val(b, 'place');
      f.occupations ||= (val(b, 'occs') || '').split('|').filter(Boolean).slice(0, 5);
      out.set(qidOf(val(b, 'p')), f);
    }
  }
  return out;
}

/** Step 4: Wikipedia intro as the bio. */
export async function bios(db, limit) {
  const rows = db.prepare('SELECT id, enwiki FROM people WHERE enwiki IS NOT NULL AND bio IS NULL ORDER BY score DESC LIMIT ?').all(limit);
  log(`people: fetching ${rows.length} bios`);
  const upd = db.prepare('UPDATE people SET bio = ? WHERE id = ?');
  let done = 0;
  for (const part of chunk(rows, 20)) {
    const found = await summariesOf(part.map((r) => r.enwiki)).catch(() => null);
    if (!found) continue; // asked again next time
    transaction(db, () => { for (const r of part) upd.run(found.get(r.enwiki)?.overview || '', r.id); }); // '' = checked, nothing found
    if ((done += part.length) % 500 === 0) log(`people: bios ${done}/${rows.length}`);
  }
}

export async function enrichPeople(db, { limit = 3000, bioLimit = 1500 } = {}) {
  db.exec(PEOPLE_SCHEMA);
  const all = db.prepare('SELECT id, name FROM people WHERE enriched_at IS NULL AND qid IS NULL ORDER BY score DESC LIMIT ?').all(limit);
  log(`people: ${all.length} to enrich, in groups of 500 (each group is saved as it finishes)`);
  for (const people of chunk(all, 500)) {
    const ids = await matchIds(db, people);
    log(`people: matched ${ids.size} of ${people.length} to Wikidata`);
    const f = await facts([...new Set(ids.values())]);
    const photos = [...new Set([...f.values()].map((x) => x.image).filter(Boolean))];
    log(`people: confirming licenses for ${photos.length} photos`);
    const lic = await fileCredits(photos);
    const now = new Date().toISOString();
    transaction(db, () => {
      const upd = db.prepare(`UPDATE people SET qid = ?, description = ?, born = ?, died = ?, birthplace = ?, occupations = ?, enwiki = ?,
        photo = COALESCE(?, photo), photo_credit = COALESCE(?, photo_credit), enriched_at = ? WHERE id = ?`);
      const mark = db.prepare('UPDATE people SET enriched_at = ? WHERE id = ?');
      for (const p of people) {
        const q = ids.get(p.id);
        const x = q && f.get(q);
        if (!x) { mark.run(now, p.id); continue; }
        const credit = x.image && lic.get(x.image);
        upd.run(q, x.description || null, x.born || null, x.died || null, x.birthplace || null, JSON.stringify(x.occupations || []), x.enwiki || null,
          credit ? commonsThumb(x.image, 330) : null, credit || null, now, p.id);
      }
    });
  }
  await bios(db, bioLimit);
  const s = db.prepare('SELECT COUNT(qid) q, COUNT(photo) ph, COUNT(NULLIF(bio, \'\')) b FROM people').get();
  log(`people: ${s.q} linked to Wikidata, ${s.ph} with photos, ${s.b} with bios`);
}

/** People from film and television who died in the last `days`: { qid, died, description, bio }, as their article now has it. */
export async function diedLately(days = 60) {
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10), now = new Date().toISOString().slice(0, 10);
  const rows = await sparql(`SELECT ?p ?died ?desc ?article WHERE {
    ?p wdt:P570 ?died. hint:Prior hint:rangeSafe true. FILTER(?died >= "${since}T00:00:00Z"^^xsd:dateTime && ?died <= "${now}T00:00:00Z"^^xsd:dateTime)
    FILTER EXISTS { VALUES ?job { ${['Q33999', 'Q10800557', 'Q10798782', 'Q2405480', 'Q2526255', 'Q28389', 'Q36834', 'Q3282637', 'Q1323191'].map((q) => 'wd:' + q).join(' ')} } ?p wdt:P106 ?job }
    ?article schema:about ?p; schema:isPartOf <https://en.wikipedia.org/>.
    OPTIONAL { ?p schema:description ?desc FILTER(LANG(?desc) = "en") }
  }`);
  const people = new Map(rows.map((b) => [val(b, 'p'), { qid: qidOf(val(b, 'p')), died: val(b, 'died').slice(0, 10), description: val(b, 'desc') || null,
    article: decodeURIComponent(val(b, 'article').replace('https://en.wikipedia.org/wiki/', '')).replace(/_/g, ' ') }]));
  for (const part of chunk([...people.values()], 20)) {
    const found = await summariesOf(part.map((p) => p.article));
    for (const p of part) p.bio = found.get(p.article)?.overview || null;
  }
  // Only once the article says so too: a date alone may be someone's joke.
  return [...people.values()].filter((p) => p.bio?.match(/ (is|was) /)?.[1] === 'was');
}

/**
 * Wikipedia images for people who have no free photo (private / fair-use deployments). Uses the public API
 * (pilicense=any), 50 people per request; stores only the link, labelled as a copyrighted image.
 * Free Commons images found this way are labelled as such. Resumable; remove with --remove-people-images.
 */
export async function wikipediaPersonImages(db, { limit = 5000 } = {}) {
  const rows = db.prepare(`SELECT id, enwiki FROM people WHERE enwiki IS NOT NULL AND photo IS NULL AND (photo_credit IS NULL OR photo_credit != 'none')
    ORDER BY score DESC LIMIT ?`).all(limit);
  log(`people images: ${rows.length} people to check`);
  let found = 0;
  for (const part of chunk(rows, 50)) {
    const params = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', redirects: '1',
      prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '330', pilicense: 'any', pilimit: '50',
      titles: part.map((r) => r.enwiki).join('|'),
    });
    const data = await getJSON(`https://en.wikipedia.org/w/api.php?${params}`, { retries: 6 }).catch(() => null);
    if (!data?.query) continue;
    const alias = new Map();
    for (const n of [...(data.query.normalized || []), ...(data.query.redirects || [])]) alias.set(n.to, alias.get(n.from) || n.from);
    const pages = new Map();
    for (const p of data.query.pages || []) {
      let asked = p.title;
      while (alias.has(asked)) asked = alias.get(asked);
      pages.set(asked, p);
      pages.set(p.title, p);
    }
    transaction(db, () => {
      const upd = db.prepare('UPDATE people SET photo = ?, photo_credit = ? WHERE id = ?');
      for (const r of part) {
        const src = pages.get(r.enwiki)?.thumbnail?.source;
        if (src) {
          const free = /\/wikipedia\/commons\//.test(src);
          upd.run(src.replace(/\?.*$/, ''), free ? 'Via Wikimedia Commons' : '© its copyright holder · via Wikipedia', r.id);
          found++;
        } else upd.run(null, 'none', r.id); // checked, no image
      }
    });
  }
  log(`people images: ${found} added`);
}

export function removeWikipediaPersonImages(db) {
  const n = db.prepare("UPDATE people SET photo = NULL, photo_credit = NULL WHERE photo_credit IN ('© its copyright holder · via Wikipedia', 'Via Wikimedia Commons', 'none')").run().changes;
  log(`people images: removed ${n}`);
}
