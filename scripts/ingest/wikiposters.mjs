// Movie posters from English Wikipedia: the image in each film article's infobox, which is nearly always the
// theatrical poster. Free to use technically (public API, no key, no scraping); we store only the image link.
//
// Copyright: most of these posters are NOT freely licensed. Wikipedia hosts them as non-free files under fair
// use (low resolution, for identification). They are stored with a clear credit and their own source key
// ('wikiposter'), separate from free Commons posters, so they can be shown, hidden or removed as you decide:
//   npm run ingest -- --wiki-posters             add them (most popular first; resumes)
//   npm run ingest -- --remove-wiki-posters      take them all out again

import { getJSON, chunk, log } from './http.mjs';
import { recordSource, transaction } from '../../server/db.mjs';

const API = 'https://en.wikipedia.org/w/api.php';
const COMMONS = /\/wikipedia\/commons\//;
const clean = (url) => url.replace(/\?.*$/, '');

export async function wikipediaPosters(db, { limit = -1 } = {}) {
  const rows = db.prepare(`SELECT t.id, t.enwiki FROM titles t WHERE t.type = 'movie' AND t.enwiki IS NOT NULL AND t.poster IS NULL
      AND NOT EXISTS (SELECT 1 FROM sources s WHERE s.title_id = t.id AND s.source = 'wikiposter')
    ORDER BY t.popularity DESC LIMIT ?`).all(limit);
  log(`wiki posters: ${rows.length} movies to check`);
  let done = 0, found = 0;
  for (const part of chunk(rows, 50)) {
    const params = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', redirects: '1',
      prop: 'pageimages', piprop: 'thumbnail|name', pithumbsize: '500', pilicense: 'any', pilimit: '50',
      titles: part.map((r) => r.enwiki).join('|'),
    });
    const data = await getJSON(`${API}?${params}`, { retries: 6 }).catch((err) => {
      log(`  wiki posters: batch failed (${err.message.slice(0, 60)}); it will be retried next run`);
      return null;
    });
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
      const upd = db.prepare('UPDATE titles SET poster = ?, poster_credit = ? WHERE id = ? AND poster IS NULL');
      for (const r of part) {
        const p = pages.get(r.enwiki);
        const src = p?.thumbnail?.source;
        const file = p?.pageimage;
        if (src && file) {
          const free = COMMONS.test(src);
          upd.run(clean(src), free ? 'Via Wikimedia Commons' : '© its copyright holder · via Wikipedia', r.id);
          found++;
        }
        // Recorded either way, so a film without an infobox image isn't asked about again.
        recordSource(db, r.id, 'wikiposter', file || 'none', file ? `https://en.wikipedia.org/wiki/File:${encodeURIComponent(file)}` : null);
      }
    });
    done += part.length;
    if (done % 1000 < 50) log(`wiki posters: ${done}/${rows.length} (${found} found)`);
  }
  log(`wiki posters: done; ${found} of ${done} movies got a poster link`);
}

export function removeWikipediaPosters(db) {
  let removed = 0;
  transaction(db, () => {
    removed = db.prepare(`UPDATE titles SET poster = NULL, poster_credit = NULL
      WHERE id IN (SELECT title_id FROM sources WHERE source = 'wikiposter' AND source_id != 'none')
        AND poster_credit IN ('© its copyright holder · via Wikipedia', 'Via Wikimedia Commons')`).run().changes;
    db.exec("DELETE FROM sources WHERE source = 'wikiposter'");
  });
  log(`wiki posters: removed ${removed} poster links`);
}
