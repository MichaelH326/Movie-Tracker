// Movies from Wikidata (CC0). Two passes:
//   1. list notable films year by year (notability = number of Wikipedia language editions);
//   2. fetch details for the listed films in batches (labels, genres, directors, cast, awards).

import { sparql, chunk, log } from './http.mjs';
import { normalizeGenres } from './genres.mjs';
import { upsertTitle, recordSource, transaction } from '../../server/db.mjs';

const FILM_CLASSES = 'wd:Q11424 wd:Q24869 wd:Q29168811 wd:Q202866'; // film, feature film, animated feature, animated film
const qid = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const val = (b, k) => b[k]?.value;

function listQuery(fromYear, toYear, minSitelinks) {
  return `SELECT ?film ?sl ?date ?imdb ?tmdb ?dur ?article WHERE {
    VALUES ?cls { ${FILM_CLASSES} }
    ?film wdt:P31 ?cls; wikibase:sitelinks ?sl.
    FILTER(?sl >= ${minSitelinks})
    ?film wdt:P577 ?date. FILTER(YEAR(?date) >= ${fromYear} && YEAR(?date) <= ${toYear})
    OPTIONAL { ?film wdt:P345 ?imdb }
    OPTIONAL { ?film wdt:P4947 ?tmdb }
    OPTIONAL { ?film wdt:P2047 ?dur }
    OPTIONAL { ?article schema:about ?film; schema:isPartOf <https://en.wikipedia.org/> }
  }`;
}

// If a range is too heavy for the query service's time limit, split it and try the halves.
async function fetchRange(a, z, min) {
  try {
    return await sparql(listQuery(a, z, min));
  } catch (err) {
    if (a === z) throw err;
    const mid = Math.floor((a + z) / 2);
    log(`  ${a}–${z} failed (${err.message.slice(0, 60)}); splitting`);
    return [...(await fetchRange(a, mid, min)), ...(await fetchRange(mid + 1, z, min))];
  }
}

/** Pass 1. Returns Map<QID, partial film>. */
export async function listFilms({ from, to, minSitelinks, futureMinSitelinks }) {
  const films = new Map();
  const thisYear = new Date().getFullYear();
  // One query per decade: query cost is dominated by scanning all films, not by the year range.
  // Unreleased years get their own query with a lower notability cutoff.
  const ranges = [];
  for (let y = from; y < Math.min(to + 1, thisYear); y += 10) ranges.push([y, Math.min(y + 9, thisYear - 1, to), minSitelinks]);
  if (to >= thisYear) ranges.push([Math.max(from, thisYear), to, futureMinSitelinks]);
  for (const [a, z, min] of ranges) {
    const rows = await fetchRange(a, z, min);
    for (const b of rows) {
      const id = qid(val(b, 'film'));
      const date = val(b, 'date')?.slice(0, 10);
      const f = films.get(id) || { qid: id, dates: new Set(), sitelinks: 0 };
      if (date && !date.startsWith('-')) f.dates.add(date);
      f.sitelinks = Math.max(f.sitelinks, Number(val(b, 'sl')) || 0);
      f.imdb ||= val(b, 'imdb');
      f.tmdb ||= val(b, 'tmdb');
      const dur = Number(val(b, 'dur'));
      if (dur > 0 && dur < 1000) f.runtime ||= Math.round(dur);
      const art = val(b, 'article');
      if (art) f.enwiki ||= decodeURIComponent(art.replace('https://en.wikipedia.org/wiki/', '')).replace(/_/g, ' ');
      films.set(id, f);
    }
    log(`wikidata ${a}–${z}: ${new Set(rows.map((b) => val(b, 'film'))).size} films (total ${films.size})`);
  }
  return films;
}

// English label, falling back to the language-neutral "mul" label Wikidata now uses for many names.
const label = (item, v) => `OPTIONAL { ${item} rdfs:label ?${v}En FILTER(LANG(?${v}En) = "en") }
    OPTIONAL { ${item} rdfs:label ?${v}Mul FILTER(LANG(?${v}Mul) = "mul") }
    BIND(COALESCE(?${v}En, ?${v}Mul) AS ?${v})`;

const values = (ids) => `VALUES ?film { ${ids.map((id) => 'wd:' + id).join(' ')} }`;

const detailQueries = {
  basics: (ids) => `SELECT ?film ?label ?desc ?orig (GROUP_CONCAT(DISTINCT ?gl; separator="|") AS ?genres) WHERE {
    ${values(ids)}
    ${label('?film', 'label')}
    OPTIONAL { ?film schema:description ?desc FILTER(LANG(?desc) = "en") }
    OPTIONAL { ?film wdt:P1476 ?orig }
    OPTIONAL { ?film wdt:P136 ?g. ?g rdfs:label ?gl FILTER(LANG(?gl) = "en") }
  } GROUP BY ?film ?label ?desc ?orig`,
  directors: (ids) => `SELECT ?film ?pl WHERE {
    ${values(ids)}
    ?film wdt:P57 ?p. ${label('?p', 'pl')} FILTER(BOUND(?pl))
  }`,
  // Order cast by the actor's own notability, a reasonable stand-in for billing order.
  cast: (ids) => `SELECT ?film ?pl ?sl ?role WHERE {
    ${values(ids)}
    ?film p:P161 ?st. ?st ps:P161 ?p. ${label('?p', 'pl')} FILTER(BOUND(?pl))
    ?p wikibase:sitelinks ?sl.
    OPTIONAL { ?st pq:P453 ?r. ?r rdfs:label ?role FILTER(LANG(?role) = "en") }
    OPTIONAL { ?st pq:P4633 ?role }
  }`,
  awards: (ids) => `SELECT ?film (COUNT(DISTINCT ?a) AS ?n) WHERE { ${values(ids)} ?film wdt:P166 ?a } GROUP BY ?film`,
};

/** Popularity 0–100 from Wikipedia language editions (log-scaled; ~150 editions ≈ 100). */
const popularity = (sitelinks, awards) => Math.min(100, Math.round((100 * Math.log1p(sitelinks)) / Math.log1p(150) + Math.min(5, awards / 4)));

/** Pass 2: details for each batch, written to the database as we go. */
export async function ingestFilmDetails(db, films, { batch = 200 } = {}) {
  const ids = [...films.keys()];
  let done = 0;
  for (const part of chunk(ids, batch)) {
    const [basics, directors, cast, awards] = await Promise.all(
      Object.values(detailQueries).map((q) => sparql(q(part)).catch((err) => { log('  query failed, continuing:', err.message); return []; })),
    );
    const by = (rows) => rows.reduce((m, b) => { const id = qid(val(b, 'film')); (m[id] ||= []).push(b); return m; }, {});
    const B = by(basics), D = by(directors), C = by(cast), A = by(awards);

    transaction(db, () => {
      for (const id of part) {
        const f = films.get(id);
        const b = B[id]?.[0];
        const title = val(b || {}, 'label');
        if (!title) continue; // no English label: skip rather than show a QID
        const date = [...f.dates].sort()[0] || null;
        const genreLabels = (val(b, 'genres') || '').split('|').filter(Boolean);
        const awardCount = Number(val(A[id]?.[0] || {}, 'n')) || 0;
        const castMap = new Map();
        for (const c of C[id] || []) {
          const name = val(c, 'pl');
          const prev = castMap.get(name);
          if (!prev) castMap.set(name, { name, character: val(c, 'role') || '', sl: Number(val(c, 'sl')) || 0 });
          else if (!prev.character && val(c, 'role')) prev.character = val(c, 'role');
        }
        const castList = [...castMap.values()].sort((x, y) => y.sl - x.sl).slice(0, 12).map(({ name, character }) => ({ name, character }));
        const orig = val(b, 'orig');

        upsertTitle(db, {
          id: `movie:${id}`,
          type: 'movie',
          title,
          original_title: orig && orig !== title ? orig : null,
          year: date ? Number(date.slice(0, 4)) : null,
          date,
          runtime: f.runtime ?? null,
          description: val(b, 'desc') || null,
          genres: normalizeGenres(genreLabels),
          genres_raw: genreLabels,
          director: [...new Set((D[id] || []).map((d) => val(d, 'pl')))].join(', ') || null,
          cast: castList,
          awards: awardCount,
          popularity: popularity(f.sitelinks, awardCount),
          imdb_id: f.imdb ?? null,
          tmdb_id: f.tmdb ?? null,
          wikidata_id: id,
          enwiki: f.enwiki ?? null,
        });
        recordSource(db, `movie:${id}`, 'wikidata', id, `https://www.wikidata.org/wiki/${id}`);
      }
    });
    done += part.length;
    log(`wikidata details: ${done}/${ids.length}`);
  }
}
