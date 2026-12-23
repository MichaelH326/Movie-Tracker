// Extended movie data from Wikidata (CC0): what a title page on MAL / AniList / Kitsu shows, where open
// data has it.
//   staff ........ screenwriters, producers, composer, cinematographer, editor
//   studios ...... production companies, distributors
//   details ...... original language, country, source material, series, prequel / sequel, MPA rating,
//                  budget and box office (USD), official website, alternative titles
//   tags ......... main subjects, settings (narrative locations), fine-grained genres
//   awards ....... awards won (names) and nomination count
//   reviews ...... Rotten Tomatoes and Metacritic scores, with links
//   watch ........ streaming pages (Netflix, Prime Video, Disney+, Apple TV, Hulu) from Wikidata identifiers
// Everything is stored in the titles.extra JSON column.

import { sparql, chunk, log } from './http.mjs';
import { transaction } from '../../server/db.mjs';

/**
 * One critic score (0–100) for sorting and rankings; pages show the real ones. Rotten Tomatoes counts how many liked a film,
 * not how much, so 100% there is worth what such films get on Metacritic on average: 85, not a place above Citizen Kane.
 */
const WORTH = [[0, 22], [50, 50], [80, 67], [100, 85]];
export function criticScore({ metacritic, rottenTomatoes: liked } = {}) {
  if (metacritic != null || liked == null) return metacritic ?? null;
  const i = WORTH.findIndex(([at]) => at > liked), [[x0, y0], [x1, y1]] = i < 0 ? WORTH.slice(-2) : WORTH.slice(i - 1, i + 1);
  return Math.round(y0 + ((liked - x0) / (x1 - x0)) * (y1 - y0));
}

const qid = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const val = (b, k) => b[k]?.value;
const values = (ids) => `VALUES ?film { ${ids.map((id) => 'wd:' + id).join(' ')} }`;
const label = (item, v) => `OPTIONAL { ${item} rdfs:label ?${v}En FILTER(LANG(?${v}En) = "en") }
    OPTIONAL { ${item} rdfs:label ?${v}Mul FILTER(LANG(?${v}Mul) = "mul") }
    BIND(COALESCE(?${v}En, ?${v}Mul) AS ?${v})`;

const ITEM_PROPS = {
  P58: 'Screenplay', P162: 'Producer', P86: 'Music', P344: 'Cinematography', P1040: 'Editing',
  P272: 'studio', P750: 'distributor', P364: 'language', P495: 'country', P144: 'source', P179: 'series',
  P155: 'prequel', P156: 'sequel', P1657: 'rating', P921: 'subject', P840: 'setting', P166: 'award',
};
const ID_PROPS = { P1874: 'Netflix', P8055: 'Prime Video', P7595: 'Disney+', P9586: 'Apple TV', P6466: 'Hulu', P1258: 'Rotten Tomatoes', P1712: 'Metacritic' };
const ROTTEN = 'Q105584', METACRITIC = 'Q150248', USD = 'Q4917';

const queries = {
  items: (ids) => `SELECT ?film ?prop ?v ?vl WHERE {
    ${values(ids)}
    VALUES ?prop { ${Object.keys(ITEM_PROPS).map((p) => 'wdt:' + p).join(' ')} }
    ?film ?prop ?v. FILTER(isIRI(?v))
    ${label('?v', 'vl')} FILTER(BOUND(?vl))
  }`,
  ids: (ids) => `SELECT ?film ?prop ?id WHERE {
    ${values(ids)}
    VALUES ?prop { ${Object.keys(ID_PROPS).map((p) => 'wdt:' + p).join(' ')} }
    ?film ?prop ?id.
  }`,
  money: (ids) => `SELECT ?film ?kind ?amount ?unit WHERE {
    ${values(ids)}
    { ?film p:P2130/psv:P2130 [ wikibase:quantityAmount ?amount; wikibase:quantityUnit ?unit ]. BIND("budget" AS ?kind) }
    UNION { ?film p:P2142/psv:P2142 [ wikibase:quantityAmount ?amount; wikibase:quantityUnit ?unit ]. BIND("box" AS ?kind) }
  }`,
  reviews: (ids) => `SELECT ?film ?score ?by ?date WHERE {
    ${values(ids)}
    ?film p:P444 ?st. ?st ps:P444 ?score; pq:P447 ?by. OPTIONAL { ?st pq:P585 ?date }
    FILTER(?by IN (wd:${ROTTEN}, wd:${METACRITIC}))
  }`,
  misc: (ids) => `SELECT ?film ?site ?alias (COUNT(DISTINCT ?nom) AS ?noms) WHERE {
    ${values(ids)}
    OPTIONAL { ?film wdt:P856 ?site }
    OPTIONAL { ?film skos:altLabel ?alias FILTER(LANG(?alias) = "en") }
    OPTIONAL { ?film wdt:P1411 ?nom }
  } GROUP BY ?film ?site ?alias`,
};

async function robust(make, ids, name) {
  try {
    return await sparql(make(ids));
  } catch (err) {
    if (ids.length <= 5) { log(`  extended ${name}: giving up on ${ids.length} films (${err.message.slice(0, 50)})`); return []; }
    const mid = Math.ceil(ids.length / 2);
    return [...(await robust(make, ids.slice(0, mid), name)), ...(await robust(make, ids.slice(mid), name))];
  }
}

/** Formatter URLs for the streaming/review identifiers, read from Wikidata itself (P1630). */
async function formatters() {
  const rows = await sparql(`SELECT ?p ?f WHERE { VALUES ?p { ${Object.keys(ID_PROPS).map((p) => 'wd:' + p).join(' ')} } ?p wdt:P1630 ?f }`);
  const out = {};
  for (const b of rows) out[qid(val(b, 'p'))] ||= val(b, 'f');
  return out;
}

const money = (n) => Math.round(Number(n));

export async function extendedMovies(db, { limit = Infinity, refresh = false, only = null } = {}) {
  // Films whose extra JSON has no extendedAt yet; other passes (trailers, where-to-watch) may already have written to it.
  const rows = db.prepare(`SELECT id, wikidata_id, title, genres_raw, extra FROM titles WHERE type = 'movie' AND wikidata_id IS NOT NULL
    ${refresh ? '' : "AND (extra IS NULL OR json_extract(extra, '$.extendedAt') IS NULL)"} ORDER BY popularity DESC`).all()
    .filter((r) => !only || only.has(r.id)).slice(0, limit);
  log(`extended: ${rows.length} movies`);
  const fmt = await formatters();
  let done = 0;
  for (const part of chunk(rows, 100)) {
    const ids = part.map((r) => r.wikidata_id);
    const items = await robust(queries.items, ids, 'items');
    const idRows = await robust(queries.ids, ids, 'ids');
    const moneyRows = await robust(queries.money, ids, 'money');
    const reviewRows = await robust(queries.reviews, ids, 'reviews');
    const misc = await robust(queries.misc, ids, 'misc');

    const by = (list) => list.reduce((m, b) => { (m[qid(val(b, 'film'))] ||= []).push(b); return m; }, {});
    const I = by(items), D = by(idRows), M = by(moneyRows), R = by(reviewRows), X = by(misc);

    transaction(db, () => {
      const upd = db.prepare('UPDATE titles SET extra = ?, rating = COALESCE(?, rating) WHERE id = ?');
      for (const r of part) {
        const q = r.wikidata_id;
        const e = { staff: [], studios: [], distributors: [], languages: [], countries: [], source: [], series: null, prequel: null, sequel: null,
          rating: null, subjects: [], settings: [], awards: [], nominations: 0, budget: null, boxOffice: null, website: null, altTitles: [], reviews: {}, watch: [] };
        const seen = new Set();
        for (const b of I[q] || []) {
          const p = qid(val(b, 'prop')), v = qid(val(b, 'v')), name = val(b, 'vl');
          const role = ITEM_PROPS[p];
          if (seen.has(p + v)) continue;
          seen.add(p + v);
          if (['Screenplay', 'Producer', 'Music', 'Cinematography', 'Editing'].includes(role)) e.staff.push({ name, role });
          else if (role === 'studio') e.studios.push(name);
          else if (role === 'distributor') e.distributors.push(name);
          else if (role === 'language') e.languages.push(name);
          else if (role === 'country') e.countries.push(name);
          else if (role === 'source') e.source.push(name);
          else if (role === 'series') e.series = { id: v, title: name };
          else if (role === 'prequel') e.prequel = { id: `movie:${v}`, title: name };
          else if (role === 'sequel') e.sequel = { id: `movie:${v}`, title: name };
          else if (role === 'rating') e.rating = name;
          else if (role === 'subject') e.subjects.push(name);
          else if (role === 'setting') e.settings.push(name);
          else if (role === 'award') e.awards.push(name);
        }
        for (const b of D[q] || []) {
          const p = qid(val(b, 'prop')), id = val(b, 'id'), f = fmt[p];
          if (!f) continue;
          const url = f.replace('$1', encodeURI(id));
          if (p === 'P1258') e.reviews.rtUrl = url;
          else if (p === 'P1712') e.reviews.mcUrl = url;
          else if (!e.watch.some((w) => w.name === ID_PROPS[p])) e.watch.push({ name: ID_PROPS[p], url });
        }
        for (const b of M[q] || []) {
          if (qid(val(b, 'unit')) !== USD) continue;
          const amount = money(val(b, 'amount'));
          if (val(b, 'kind') === 'budget') e.budget = Math.max(e.budget || 0, amount);
          else e.boxOffice = Math.max(e.boxOffice || 0, amount);
        }
        // Latest score from each aggregator.
        const latest = {};
        for (const b of R[q] || []) {
          const who = qid(val(b, 'by')) === ROTTEN ? 'rt' : 'mc';
          const date = val(b, 'date') || '';
          if (!latest[who] || date > latest[who].date) latest[who] = { score: val(b, 'score'), date };
        }
        const pct = (s) => { const m = /(\d+(?:\.\d+)?)\s*%/.exec(s || ''); return m ? Math.round(Number(m[1])) : null; };
        const of100 = (s) => { const m = /(\d+(?:\.\d+)?)\s*\/\s*100/.exec(s || ''); return m ? Math.round(Number(m[1])) : null; };
        if (latest.rt) e.reviews.rottenTomatoes = pct(latest.rt.score);
        if (latest.mc) e.reviews.metacritic = of100(latest.mc.score);
        const xs = X[q] || [];
        e.website = xs.map((b) => val(b, 'site')).find(Boolean) || null;
        e.altTitles = [...new Set(xs.map((b) => val(b, 'alias')).filter((a) => a && a !== r.title))].slice(0, 8);
        e.nominations = Math.max(0, ...xs.map((b) => Number(val(b, 'noms')) || 0));
        e.awards = [...new Set(e.awards)].slice(0, 30);
        // Fine-grained source genres make good AniList-style tags.
        e.tags = [...new Set([...JSON.parse(r.genres_raw || '[]').map((g) => g.replace(/ film$/i, '')), ...e.subjects, ...e.settings])].slice(0, 24);
        // Merge into what other passes stored (trailer, free video, extras' watch links), keeping the union of watch links.
        const prev = r.extra ? JSON.parse(r.extra) : {};
        const watch = [...(prev.watch || [])];
        for (const w of e.watch) if (!watch.some((x) => x.name === w.name)) watch.push(w);
        upd.run(JSON.stringify({ ...prev, ...e, watch, extendedAt: new Date().toISOString().slice(0, 10) }), criticScore(e.reviews), r.id);
      }
    });
    done += part.length;
    if (done % 1000 === 0) log(`extended: ${done}/${rows.length}`);
  }
  log(`extended: done (${done})`);
}
