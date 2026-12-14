// Enrich titles with English Wikipedia (CC BY-SA 4.0): an intro summary, and a lead image
// ONLY when it is freely licensed. pilicense=free makes the API skip non-free (fair-use)
// files, which is what most film posters on Wikipedia are. Each image's author and license
// are fetched and stored so the app can credit it.

import { getJSON, chunk, log } from './http.mjs';
import { recordSource, transaction } from '../../server/db.mjs';

const API = 'https://en.wikipedia.org/w/api.php';

const clean = (text) => (text || '')
  .replace(/\s*\([^()]*(?:pronounced|listen|lit\.)[^()]*\)/gi, '')
  .replace(/\s{2,}/g, ' ')
  .trim();

/** Strip HTML from the license API's Artist field. */
const textOnly = (html) => (html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

export async function enrichFromWikipedia(db, { onlyMissing = true, limit = Infinity } = {}) {
  const rows = db.prepare(`SELECT id, enwiki FROM titles WHERE enwiki IS NOT NULL ${onlyMissing ? 'AND overview IS NULL' : ''}
    ORDER BY popularity DESC`).all().slice(0, limit);
  log(`wikipedia: ${rows.length} titles to enrich`);
  let done = 0;

  // Extracts with exintro allow 20 titles per request.
  for (const part of chunk(rows, 20)) {
    const params = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', redirects: '1',
      prop: 'extracts|pageimages|info', inprop: 'url',
      exintro: '1', explaintext: '1', exsentences: '4', exlimit: '20',
      piprop: 'thumbnail|name', pithumbsize: '500', pilicense: 'free', pilimit: '20',
      titles: part.map((r) => r.enwiki).join('|'),
    });
    const data = await getJSON(`${API}?${params}`);
    if (!data?.query) continue;

    // Follow normalization/redirects back to the title we asked for.
    const alias = new Map();
    for (const n of [...(data.query.normalized || []), ...(data.query.redirects || [])]) alias.set(n.to, alias.get(n.from) || n.from);
    const byAsked = new Map();
    for (const p of data.query.pages || []) {
      if (p.missing) continue;
      let asked = p.title;
      while (alias.has(asked)) asked = alias.get(asked);
      byAsked.set(asked, p);
      byAsked.set(p.title, p);
    }

    // Credits for the free images in this batch.
    const files = [...new Set([...byAsked.values()].map((p) => p.pageimage).filter(Boolean))];
    const credits = files.length ? await imageCredits(files) : new Map();

    transaction(db, () => {
      const upd = db.prepare(`UPDATE titles SET overview = COALESCE(?, overview), poster = COALESCE(?, poster),
        poster_credit = COALESCE(?, poster_credit) WHERE id = ?`);
      for (const r of part) {
        const p = byAsked.get(r.enwiki);
        if (!p) continue;
        const overview = clean(p.extract) || null;
        const credit = p.pageimage ? credits.get(p.pageimage) : null;
        // Only keep an image when its license could be confirmed.
        const poster = credit && p.thumbnail?.source ? p.thumbnail.source : null;
        upd.run(overview, poster, poster ? credit : null, r.id);
        if (overview) recordSource(db, r.id, 'wikipedia', p.pageid, p.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(r.enwiki)}`);
        if (poster) recordSource(db, r.id, 'commons', p.pageimage, `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(p.pageimage)}`);
      }
    });
    done += part.length;
    if (done % 500 < 20) log(`wikipedia: ${done}/${rows.length}`);
  }
  log(`wikipedia: done (${done})`);
}

async function imageCredits(files) {
  const out = new Map();
  for (const part of chunk(files, 50)) {
    const params = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo', iiprop: 'extmetadata',
      iiextmetadatafilter: 'LicenseShortName|Artist|NonFree|Restrictions',
      titles: part.map((f) => `File:${f}`).join('|'),
    });
    const data = await getJSON(`${API}?${params}`);
    for (const p of data?.query?.pages || []) {
      const m = p.imageinfo?.[0]?.extmetadata;
      if (!m || m.NonFree?.value === 'true' || m.NonFree?.value === true) continue;
      const license = m.LicenseShortName?.value;
      if (!license) continue;
      const artist = textOnly(m.Artist?.value) || 'Unknown author';
      out.set(p.title.replace(/^File:/, '').replace(/ /g, '_'), `${artist.slice(0, 120)} · ${license} · via Wikimedia Commons`);
      out.set(p.title.replace(/^File:/, ''), out.get(p.title.replace(/^File:/, '').replace(/ /g, '_')));
    }
  }
  return out;
}
