// Artwork for movies, from two sources:
//
// 1. Free posters linked from Wikidata (always on). Wikidata's "film poster" (P3383) points to files on
//    Wikimedia Commons, which only hosts freely licensed media: mostly public-domain posters of older films.
//    Each file's author and license are looked up and stored for attribution. (The generic "image" property
//    is not used: for films it is often a logo, a still or an unrelated photo.)
//
// 2. TMDB artwork (opt-in: set TMDB_API_KEY). For films that still have no poster, fetch the poster and
//    backdrop image paths for the film's TMDB id (from Wikidata). Images stay hosted by TMDB and are shown
//    with TMDB attribution, under TMDB's API terms. Only image paths are stored, not TMDB's metadata.

import { createHash } from 'node:crypto';
import { sparql, getJSON, chunk, log } from './http.mjs';
import { recordSource, transaction } from '../../server/db.mjs';

const qidOf = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const fileOf = (uri) => decodeURIComponent(uri.slice(uri.lastIndexOf('/') + 1)).replace(/ /g, '_');
const textOnly = (html) => (html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

/** Direct thumbnail URL on upload.wikimedia.org (the path is derived from the md5 of the file name). */
export function commonsThumb(file, width = 500) {
  const name = file.replace(/ /g, '_');
  const md5 = createHash('md5').update(name).digest('hex');
  const enc = encodeURIComponent(name);
  const ext = name.split('.').pop().toLowerCase();
  const thumbName = ext === 'svg' ? `${width}px-${enc}.png` : ext === 'tif' || ext === 'tiff' ? `lossy-page1-${width}px-${enc}.jpg` : `${width}px-${enc}`;
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${md5[0]}/${md5.slice(0, 2)}/${enc}/${thumbName}`;
}

async function credits(files) {
  const out = new Map();
  for (const part of chunk(files, 50)) {
    const params = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo', iiprop: 'extmetadata',
      iiextmetadatafilter: 'LicenseShortName|Artist|NonFree', titles: part.map((f) => `File:${f}`).join('|'),
    });
    const data = await getJSON(`https://en.wikipedia.org/w/api.php?${params}`, { retries: 8 }).catch((err) => {
      log(`  posters: license lookup failed for ${part.length} files (${err.message.slice(0, 50)}); they'll be retried next run`);
      return null;
    });
    for (const p of data?.query?.pages || []) {
      const m = p.imageinfo?.[0]?.extmetadata;
      if (!m || String(m.NonFree?.value) === 'true' || !m.LicenseShortName?.value) continue;
      const credit = `${(textOnly(m.Artist?.value) || 'Unknown author').slice(0, 120)} · ${m.LicenseShortName.value} · via Wikimedia Commons`;
      out.set(p.title.replace(/^File:/, '').replace(/ /g, '_'), credit);
    }
  }
  return out;
}

export async function freePosters(db) {
  const films = db.prepare("SELECT wikidata_id FROM titles WHERE type = 'movie' AND poster IS NULL AND wikidata_id IS NOT NULL ORDER BY popularity DESC").all().map((r) => r.wikidata_id);
  log(`posters: checking ${films.length} movies for free posters on Wikidata`);
  const found = new Map(); // qid -> file
  for (const part of chunk(films, 400)) {
    const rows = await sparql(`SELECT ?film ?poster WHERE {
      VALUES ?film { ${part.map((q) => 'wd:' + q).join(' ')} }
      ?film wdt:P3383 ?poster
    }`).catch((err) => { log(`  posters: query failed (${err.message.slice(0, 50)})`); return []; });
    for (const b of rows) found.set(qidOf(b.film.value), fileOf(b.poster.value));
  }
  log(`posters: ${found.size} candidate images; confirming licenses`);
  const lic = await credits([...new Set(found.values())]);
  let kept = 0;
  transaction(db, () => {
    const upd = db.prepare('UPDATE titles SET poster = ?, poster_credit = ? WHERE wikidata_id = ? AND poster IS NULL');
    for (const [q, file] of found) {
      const credit = lic.get(file);
      if (!credit) continue;
      upd.run(commonsThumb(file), credit, q);
      recordSource(db, `movie:${q}`, 'commons', file, `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`);
      kept++;
    }
  });
  log(`posters: ${kept} free posters added`);
}

export async function tmdbArtwork(db, key) {
  const rows = db.prepare(`SELECT id, tmdb_id, poster IS NULL AS needPoster FROM titles
    WHERE type = 'movie' AND tmdb_id IS NOT NULL AND (poster IS NULL OR backdrop IS NULL) ORDER BY popularity DESC`).all();
  log(`tmdb: fetching artwork for ${rows.length} movies`);
  const headers = key.length > 40 ? { authorization: `Bearer ${key}` } : {};
  const qs = key.length > 40 ? '' : `?api_key=${encodeURIComponent(key)}`;
  let done = 0, posters = 0;
  const pending = [];
  const flush = () => transaction(db, () => {
    const upd = db.prepare(`UPDATE titles SET poster = COALESCE(poster, ?), poster_credit = CASE WHEN poster IS NULL AND ? IS NOT NULL THEN 'TMDB' ELSE poster_credit END,
      backdrop = COALESCE(backdrop, ?) WHERE id = ?`);
    for (const p of pending.splice(0)) {
      upd.run(p.poster, p.poster, p.backdrop, p.id);
      recordSource(db, p.id, 'tmdb', p.tmdbId, `https://www.themoviedb.org/movie/${p.tmdbId}`);
    }
  });
  for (const r of rows) {
    const m = await getJSON(`https://api.themoviedb.org/3/movie/${r.tmdb_id}${qs}`, { headers, retries: 4 }).catch((err) => {
      if (/401/.test(err.message)) throw new Error('TMDB rejected the key (401). Check TMDB_API_KEY.');
      return null;
    });
    if (m && (m.poster_path || m.backdrop_path)) {
      const poster = r.needPoster && m.poster_path ? `https://image.tmdb.org/t/p/w342${m.poster_path}` : null;
      if (poster) posters++;
      pending.push({ id: r.id, tmdbId: r.tmdb_id, poster, backdrop: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : null });
    }
    if (++done % 500 === 0) { flush(); log(`tmdb: ${done}/${rows.length}`); }
  }
  flush();
  log(`tmdb: done (${posters} posters added)`);
}

/** Remove Commons images that aren't the film's actual poster (P3383), e.g. from older builds that used P18. */
export async function pruneNonPosters(db) {
  const rows = db.prepare("SELECT title_id, source_id FROM sources WHERE source = 'commons' AND title_id LIKE 'movie:%'").all();
  const keep = new Set();
  for (const part of chunk(rows, 400)) {
    const res = await sparql(`SELECT ?film ?poster WHERE {
      VALUES ?film { ${part.map((r) => 'wd:' + r.title_id.slice(6)).join(' ')} }
      ?film wdt:P3383 ?poster
    }`);
    for (const b of res) keep.add(`movie:${qidOf(b.film.value)}|${fileOf(b.poster.value)}`);
  }
  let removed = 0;
  transaction(db, () => {
    for (const r of rows) {
      if (keep.has(`${r.title_id}|${r.source_id}`)) continue;
      db.prepare('UPDATE titles SET poster = NULL, poster_credit = NULL WHERE id = ?').run(r.title_id);
      db.prepare("DELETE FROM sources WHERE title_id = ? AND source = 'commons'").run(r.title_id);
      removed++;
    }
  });
  log(`posters: kept ${rows.length - removed} real posters, removed ${removed} other images`);
}
