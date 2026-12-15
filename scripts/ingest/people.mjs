// Enrich people pages from free sources, most popular people first (resumable):
//   1. Wikidata ids: matched through the films they're credited on (cast / director / writer statements),
//      so a name is only linked to the person actually credited on that film.
//   2. Wikidata facts (CC0): description, birth and death dates, birthplace, occupations, Wikipedia article.
//   3. Photo: the person's Wikidata image, which lives on Wikimedia Commons (free licenses only); each
//      file's author and license are confirmed and stored, otherwise the photo isn't used.
//   4. Bio: the intro of their English Wikipedia article (CC BY-SA), from the REST summary endpoint.

import { sparql, getJSON, chunk, log } from './http.mjs';
import { transaction } from '../../server/db.mjs';
import { PEOPLE_SCHEMA, personId } from '../../server/people.mjs';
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

/** Step 1: find Wikidata ids for the top people through their most popular films. */
async function matchIds(db, people) {
  const want = new Set(people.map((p) => p.id));
  const films = new Map(); // film qid -> title id
  const top = db.prepare(`SELECT t.wikidata_id FROM credits c JOIN titles t ON t.id = c.title_id
    WHERE c.person_id = ? AND t.wikidata_id IS NOT NULL ORDER BY t.popularity DESC LIMIT 2`);
  for (const p of people) for (const r of top.all(p.id)) films.set(r.wikidata_id, true);
  log(`people: matching ${people.length} people through ${films.size} films`);
  const found = new Map(); // person id -> qid
  for (const part of chunk([...films.keys()], 80)) {
    const rows = await robust((ids) => `SELECT ?p ?pl WHERE {
      VALUES ?film { ${ids.map((q) => 'wd:' + q).join(' ')} }
      VALUES ?prop { wdt:P161 wdt:P57 wdt:P58 wdt:P162 wdt:P86 }
      ?film ?prop ?p. ${label('?p', 'pl')} FILTER(BOUND(?pl))
    }`, part, 'ids');
    for (const b of rows) {
      const id = personId(val(b, 'pl'));
      if (want.has(id) && !found.has(id)) found.set(id, qidOf(val(b, 'p')));
    }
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
async function bios(db, limit) {
  const rows = db.prepare('SELECT id, enwiki FROM people WHERE enwiki IS NOT NULL AND bio IS NULL ORDER BY score DESC LIMIT ?').all(limit);
  log(`people: fetching ${rows.length} bios`);
  let next = 0, done = 0;
  const upd = db.prepare('UPDATE people SET bio = ? WHERE id = ?');
  async function worker() {
    while (next < rows.length) {
      const r = rows[next++];
      const s = await getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(r.enwiki.replace(/ /g, '_'))}`,
        { paceKey: 'en.wikipedia.org/rest', retries: 6 }).catch(() => null);
      upd.run(s?.extract && s.type !== 'disambiguation' ? s.extract.trim() : '', r.id); // '' = checked, nothing found
      if (++done % 250 === 0) log(`people: bios ${done}/${rows.length}`);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}

export async function enrichPeople(db, { limit = 3000, bioLimit = 1500 } = {}) {
  db.exec(PEOPLE_SCHEMA);
  const people = db.prepare('SELECT id, name FROM people WHERE enriched_at IS NULL ORDER BY score DESC LIMIT ?').all(limit);
  if (people.length) {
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
          credit ? commonsThumb(x.image, 400) : null, credit || null, now, p.id);
      }
    });
  }
  await bios(db, bioLimit);
  const s = db.prepare('SELECT COUNT(qid) q, COUNT(photo) ph, COUNT(NULLIF(bio, \'\')) b FROM people').get();
  log(`people: ${s.q} linked to Wikidata, ${s.ph} with photos, ${s.b} with bios`);
}
