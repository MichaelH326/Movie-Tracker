// Trailers and where-to-watch links from Wikidata (CC0): no keys, no scraping.
//   trailer  ← "YouTube video ID" (P1651), usually the official trailer
//   watch    ← each service's title id on Wikidata (Netflix, Prime Video, Disney+, Apple TV, Hulu, Max, Plex)
//              turned into a link with the service's own URL pattern (Wikidata's formatter URL)
//   free     ← "video" (P10): a file on Wikimedia Commons, which for public-domain films is often the film itself
// Movies are matched by their Wikidata id; shows by their IMDb id. Stored in titles.extra; resumable.

import { sparql, chunk, log } from './http.mjs';
import { transaction } from '../../server/db.mjs';

const SERVICES = {
  P1874: 'Netflix', P8055: 'Prime Video', P7595: 'Disney+', P7596: 'Disney+', P9586: 'Apple TV', P9751: 'Apple TV',
  P6466: 'Hulu', P6467: 'Hulu', P8298: 'Max', P11460: 'Plex',
};
const PROPS = ['P1651', 'P10', ...Object.keys(SERVICES)];
const qidOf = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const val = (b, k) => b[k]?.value;

async function robust(make, keys, name) {
  try { return await sparql(make(keys)); } catch (err) {
    if (keys.length <= 5) { log(`  extras ${name}: giving up on ${keys.length} (${err.message.slice(0, 50)})`); return []; }
    const mid = Math.ceil(keys.length / 2);
    return [...(await robust(make, keys.slice(0, mid), name)), ...(await robust(make, keys.slice(mid), name))];
  }
}

async function formatters() {
  const rows = await sparql(`SELECT ?p ?f WHERE { VALUES ?p { ${Object.keys(SERVICES).map((p) => 'wd:' + p).join(' ')} } ?p wdt:P1630 ?f }`);
  const out = {};
  for (const b of rows) out[qidOf(val(b, 'p'))] ||= val(b, 'f');
  return out;
}

function collect(rows, keyOf, fmt) {
  const by = new Map();
  for (const b of rows) {
    const key = keyOf(b);
    const e = by.get(key) || { watch: [], trailer: null, freeVideo: null };
    const p = qidOf(val(b, 'prop')), id = val(b, 'id');
    if (p === 'P1651') e.trailer ||= id;
    else if (p === 'P10') e.freeVideo ||= decodeURIComponent(id.slice(id.lastIndexOf('/') + 1)).replace(/ /g, '_');
    else if (fmt[p] && !e.watch.some((w) => w.name === SERVICES[p])) e.watch.push({ name: SERVICES[p], url: fmt[p].replace('$1', encodeURI(id)) });
    by.set(key, e);
  }
  return by;
}

function save(db, items, found) {
  transaction(db, () => {
    const upd = db.prepare('UPDATE titles SET extra = ? WHERE id = ?');
    for (const t of items) {
      const extra = t.extra ? JSON.parse(t.extra) : {};
      const e = found.get(t.key);
      if (e) {
        if (e.trailer) extra.trailer = e.trailer;
        if (e.freeVideo) extra.freeVideo = e.freeVideo;
        const watch = [...(extra.watch || []).filter((w) => !e.watch.some((n) => n.name === w.name)), ...e.watch];
        if (watch.length) extra.watch = watch;
      }
      extra.extrasAt = new Date().toISOString().slice(0, 10); // checked, even if nothing was found
      upd.run(JSON.stringify(extra), t.id);
    }
  });
}

export async function mediaExtras(db, { showLimit = 6000, refresh = false } = {}) {
  const fmt = await formatters();
  const pending = (sql, ...a) => db.prepare(sql).all(...a).filter((r) => refresh || !(r.extra && JSON.parse(r.extra).extrasAt));

  const movies = pending("SELECT id, wikidata_id AS key, extra FROM titles WHERE type = 'movie' AND wikidata_id IS NOT NULL ORDER BY popularity DESC");
  log(`extras: ${movies.length} movies to check`);
  let done = 0, trailers = 0, watch = 0;
  for (const part of chunk(movies, 150)) {
    const rows = await robust((keys) => `SELECT ?film ?prop ?id WHERE {
      VALUES ?film { ${keys.map((k) => 'wd:' + k).join(' ')} }
      VALUES ?prop { ${PROPS.map((p) => 'wdt:' + p).join(' ')} }
      ?film ?prop ?id }`, part.map((r) => r.key), 'movies');
    const found = collect(rows, (b) => qidOf(val(b, 'film')), fmt);
    for (const e of found.values()) { if (e.trailer) trailers++; if (e.watch.length) watch++; }
    save(db, part, found);
    done += part.length;
    if (done % 3000 < 150) log(`extras: movies ${done}/${movies.length} (${trailers} trailers, ${watch} with streaming links)`);
  }

  const shows = pending("SELECT id, imdb_id AS key, extra FROM titles WHERE type = 'tv' AND imdb_id IS NOT NULL ORDER BY popularity DESC").slice(0, showLimit);
  log(`extras: ${shows.length} shows to check`);
  done = 0; trailers = 0; watch = 0;
  for (const part of chunk(shows, 150)) {
    const rows = await robust((keys) => `SELECT ?imdb ?prop ?id WHERE {
      VALUES ?imdb { ${keys.map((k) => JSON.stringify(k)).join(' ')} }
      ?item wdt:P345 ?imdb.
      VALUES ?prop { ${PROPS.map((p) => 'wdt:' + p).join(' ')} }
      ?item ?prop ?id }`, part.map((r) => r.key), 'shows');
    const found = collect(rows, (b) => val(b, 'imdb'), fmt);
    for (const e of found.values()) { if (e.trailer) trailers++; if (e.watch.length) watch++; }
    save(db, part, found);
    done += part.length;
    if (done % 3000 < 150) log(`extras: shows ${done}/${shows.length} (${trailers} trailers, ${watch} with streaming links)`);
  }
  log('extras: done');
}
