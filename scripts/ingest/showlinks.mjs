// English Wikipedia articles and Wikidata ids for shows, matched on the TVmaze id Wikidata records (P8600).
// Gives show pages a Wikipedia link and lets scripts/trending.mjs rank shows by pageviews too.
// Asked in batches of our own shows' ids (one query for everything is too big for the service).
import { sparql, chunk, log } from './http.mjs';
import { transaction } from '../../server/db.mjs';

const query = (ids) => `SELECT ?item ?tvm ?article WHERE {
  VALUES ?tvm { ${ids.map((i) => `"${i}"`).join(' ')} }
  ?item wdt:P8600 ?tvm.
  OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/> }
}`;
async function robust(ids) {
  try { return await sparql(query(ids)); } catch (err) {
    if (ids.length <= 25) { log(`  show links: giving up on ${ids.length} (${err.message.slice(0, 50)})`); return []; }
    const mid = Math.ceil(ids.length / 2);
    return [...(await robust(ids.slice(0, mid))), ...(await robust(ids.slice(mid)))];
  }
}

export async function showLinks(db) {
  const shows = db.prepare("SELECT id, tvmaze_id FROM titles WHERE type = 'tv' AND tvmaze_id IS NOT NULL AND enwiki IS NULL ORDER BY popularity DESC").all();
  const byTvm = new Map(shows.map((s) => [String(s.tvmaze_id), s.id]));
  const upd = db.prepare('UPDATE titles SET wikidata_id = COALESCE(wikidata_id, ?), enwiki = COALESCE(enwiki, ?) WHERE id = ?');
  let linked = 0, articles = 0, done = 0;
  for (const part of chunk([...byTvm.keys()], 400)) {
    const rows = await robust(part);
    transaction(db, () => {
      const seen = new Set();
      for (const b of rows) {
        const tvm = b.tvm?.value;
        if (!tvm || seen.has(tvm)) continue;
        seen.add(tvm);
        const article = b.article?.value ? decodeURIComponent(b.article.value.replace('https://en.wikipedia.org/wiki/', '')).replace(/_/g, ' ') : null;
        upd.run(b.item.value.split('/').pop(), article, byTvm.get(tvm));
        linked++;
        if (article) articles++;
      }
    });
    done += part.length;
    if (done % 4000 < 400) log(`show links: ${done}/${byTvm.size} checked, ${articles} articles so far`);
  }
  log(`show links: ${linked} of ${shows.length} shows found on Wikidata, ${articles} with an English Wikipedia article`);
}
