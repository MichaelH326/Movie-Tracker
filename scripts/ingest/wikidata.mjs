// Movies from Wikidata (CC0). Two passes:
//   1. list notable films year by year (notability = number of Wikipedia language editions);
//   2. fetch details for the listed films in batches (labels, genres, directors, cast, awards).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { sparql, chunk, log } from './http.mjs';
import { normalizeGenres } from './genres.mjs';
import { characterName } from './characters.mjs';
import { upsertTitle, recordSource, transaction } from '../../server/db.mjs';

// film, feature film, animated feature film, animated film, anime film, documentary film, silent film
const FILMS = 'wd:Q11424 wd:Q24869 wd:Q29168811 wd:Q202866 wd:Q20650540 wd:Q93204 wd:Q226730';
// Many well-known ones are only filed under something narrower. Television films: High School Musical, Threads. Television
// specials: A Charlie Brown Christmas. Short films: Sherlock Jr. Films in two parts, a double feature (Grindhouse) and
// films still being made. Not video albums, music videos or advertisements.
export const NARROWER = `wd:Q506240 wd:Q98807719 wd:Q98701476 wd:Q1261214 wd:Q123126551 wd:Q104775758 wd:Q24862 wd:Q24865 wd:Q17517379 wd:Q20667187
  wd:Q127402430 wd:Q1251417 wd:Q7751682 wd:Q229390 wd:Q120243801 wd:Q25110269 wd:Q20442589 wd:Q18011172`;
const qid = (uri) => uri.slice(uri.lastIndexOf('/') + 1);
const val = (b, k) => b[k]?.value;

function listQuery(fromYear, toYear, minSitelinks, classes) {
  // For a few years it's six times as quick to go by the date first; for decades, by the kind.
  const few = toYear - fromYear < 3;
  const first = few
    ? `hint:Query hint:optimizer "None".
    ?film wdt:P577 ?date. hint:Prior hint:rangeSafe true.
    FILTER(?date >= "${fromYear}-01-01T00:00:00Z"^^xsd:dateTime && ?date < "${toYear + 1}-01-01T00:00:00Z"^^xsd:dateTime)
    ?film wikibase:sitelinks ?sl. FILTER(?sl >= ${minSitelinks})
    FILTER EXISTS { VALUES ?cls { ${classes} } ?film wdt:P31 ?cls }`
    : `VALUES ?cls { ${classes} }
    ?film wdt:P31 ?cls; wikibase:sitelinks ?sl.
    FILTER(?sl >= ${minSitelinks})
    ?film wdt:P577 ?date. FILTER(YEAR(?date) >= ${fromYear} && YEAR(?date) <= ${toYear})`;
  return `SELECT ?film ?sl ?date ?imdb ?tmdb ?dur ?article WHERE {
    ${first}
    FILTER NOT EXISTS { ?film wdt:P31 wd:Q21191270 } # an episode of a series, such as Treehouse of Horror
    OPTIONAL { ?film wdt:P345 ?imdb }
    OPTIONAL { ?film wdt:P4947 ?tmdb }
    OPTIONAL { ?film wdt:P2047 ?dur }
    OPTIONAL { ?article schema:about ?film; schema:isPartOf <https://en.wikipedia.org/> }
  }`;
}

// If a range is too heavy for the query service's time limit, split it and try the halves.
async function fetchRange(a, z, min, classes) {
  try {
    return await sparql(listQuery(a, z, min, classes));
  } catch (err) {
    if (a === z) throw err;
    const mid = Math.floor((a + z) / 2);
    log(`  ${a}–${z} failed (${err.message.slice(0, 60)}); splitting`);
    return [...(await fetchRange(a, mid, min, classes)), ...(await fetchRange(mid + 1, z, min, classes))];
  }
}

/** Pass 1. Returns Map<QID, partial film>. */
export async function listFilms({ from, to, minSitelinks, futureMinSitelinks, classes = `${FILMS} ${NARROWER}` }) {
  const films = new Map();
  const thisYear = new Date().getFullYear();
  // One query per decade: query cost is dominated by scanning all films, not by the year range.
  // Unreleased years get their own query with a lower notability cutoff.
  const ranges = [];
  for (let y = from; y < Math.min(to + 1, thisYear); y += 10) ranges.push([y, Math.min(y + 9, thisYear - 1, to), minSitelinks]);
  if (to >= thisYear) ranges.push([Math.max(from, thisYear), to, futureMinSitelinks]);
  for (const [a, z, min] of ranges) {
    const rows = await fetchRange(a, z, min, classes);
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

/**
 * All the dates each film came out, as exact as they're known: Wikidata gives "1982" as January 1, 1982. Also, a list that
 * starts at a certain year only has dates from then on, so there a film that's back in cinemas looks new.
 */
export async function allDates(films) {
  for (const part of chunk([...films.keys()], 300)) {
    const found = new Map();
    for (const b of await sparql(`SELECT ?film ?date ?exact WHERE { ${values(part)}
      ?film p:P577 ?st. ?st a wikibase:BestRank; psv:P577 [ wikibase:timeValue ?date; wikibase:timePrecision ?exact ] }`)) {
      const date = val(b, 'date'), exact = Number(val(b, 'exact'));
      if (!/^\d{4}-/.test(date || '') || exact < 9) continue; // a decade says too little
      const id = qid(val(b, 'film'));
      if (!found.has(id)) found.set(id, new Set());
      found.get(id).add(date.slice(0, exact >= 11 ? 10 : exact === 10 ? 7 : 4));
    }
    for (const [id, dates] of found) films.get(id).dates = dates;
  }
}

/** When a film first came out: the first day known in its first year, or else the month, or only the year. */
export function firstDate(dates) {
  const sorted = [...dates].sort((a, b) => a.slice(0, 4).localeCompare(b.slice(0, 4)) || b.length - a.length || a.localeCompare(b));
  return sorted[0] || null;
}

// English label, falling back to the language-neutral "mul" label Wikidata now uses for many names.
export const label = (item, v) => `OPTIONAL { ${item} rdfs:label ?${v}En FILTER(LANG(?${v}En) = "en") }
    OPTIONAL { ${item} rdfs:label ?${v}Mul FILTER(LANG(?${v}Mul) = "mul") }
    BIND(COALESCE(?${v}En, ?${v}Mul) AS ?${v})`;

export const values = (ids, v = 'film') => `VALUES ?${v} { ${ids.map((id) => 'wd:' + id).join(' ')} }`;

// Wikidata's casts now and then name a profession or a list where a person should be.
const NOBODY = /^list of |^[a-z -]*(director|writer|producer|inspector|leather|actor|actress)$/;
const castFacts = `?p wikibase:sitelinks ?sl.
    ${label('?p', 'pl')} FILTER(BOUND(?pl))
    OPTIONAL { ?st pq:P453 ?r. ?r rdfs:label ?played FILTER(LANG(?played) = "en") }
    OPTIONAL { ?st pq:P4633 ?named }
    BIND(COALESCE(?played, ?named) AS ?role)`;

const detailQueries = {
  // Genre ids only; their labels come from a shared cache (a few hundred genres cover everything).
  basics: (ids) => `SELECT ?film ?label ?desc ?orig ?g WHERE {
    ${values(ids)}
    ${label('?film', 'label')}
    OPTIONAL { ?film schema:description ?desc FILTER(LANG(?desc) = "en") }
    OPTIONAL { ?film wdt:P1476 ?orig }
    OPTIONAL { ?film wdt:P136 ?g }
  }`,
  directors: (ids) => `SELECT ?film ?pl WHERE {
    ${values(ids)}
    ?film wdt:P57 ?p. ${label('?p', 'pl')} FILTER(BOUND(?pl))
  }`,
  // SPARQL can't see statement order, so order cast by the actor's own notability (a fair stand-in for billing).
  cast: (ids) => `SELECT ?film ?pl ?sl ?role WHERE {
    ${values(ids)}
    ?film p:P161 ?st. ?st ps:P161 ?p.
    ${castFacts}
  }`,
  // Voice roles (P725) count as cast too; dubs into other languages are left out. Asked for on their own: together with
  // the actors, the query service runs out of time.
  voices: (ids) => `SELECT ?film ?pl ?sl ?role WHERE {
    ${values(ids)}
    ?film p:P725 ?st. ?st ps:P725 ?p.
    OPTIONAL { ?st pq:P407 ?lang } OPTIONAL { ?film wdt:P364 ?orig } FILTER(!BOUND(?lang) || ?lang = ?orig)
    ${castFacts}
  }`,
  awards: (ids) => `SELECT ?film (COUNT(DISTINCT ?a) AS ?n) WHERE { ${values(ids)} ?film wdt:P166 ?a } GROUP BY ?film`,
};

/** Run a batched query; if the service rejects it (timeouts, 502s), split the batch and retry the halves. */
async function robust(makeQuery, ids, name) {
  try {
    return await sparql(makeQuery(ids));
  } catch (err) {
    if (ids.length <= 5) {
      log(`  ${name}: giving up on ${ids.length} films (${err.message.slice(0, 60)})`);
      return [];
    }
    const mid = Math.ceil(ids.length / 2);
    return [...(await robust(makeQuery, ids.slice(0, mid), name)), ...(await robust(makeQuery, ids.slice(mid), name))];
  }
}

const genreLabels = new Map();
async function resolveGenres(qids) {
  const missing = [...new Set(qids)].filter((q) => !genreLabels.has(q));
  for (const part of chunk(missing, 300)) {
    const rows = await robust((ids) => `SELECT ?g ?gl WHERE { ${values(ids, 'g')} ${label('?g', 'gl')} }`, part, 'genres');
    for (const q of part) genreLabels.set(q, '');
    for (const b of rows) if (val(b, 'gl')) genreLabels.set(qid(val(b, 'g')), val(b, 'gl'));
  }
}

/** Popularity 0–100 from Wikipedia language editions (log-scaled; ~150 editions ≈ 100). */
const popularity = (sitelinks, awards) => Math.min(100, Math.round((100 * Math.log1p(sitelinks)) / Math.log1p(150) + Math.min(5, awards / 4)));

// Wikipedia writes a film's name without quotation marks, and an episode's, a commercial's and a YouTube video's with them.
// Now and then the article is about the band or the ride instead.
const NOT_A_FILM = /^["“]|^[^.]{0,120}\b(?:is|was|are) (?:an?|the) (?:(?!film|video|documentary)[^.]){0,60}\b(?:rock band|studio album|live album|publisher of|simulator ride)\b/i;
/** Takes out what Wikidata calls a television special or a short film and Wikipedia something else. Run it once the summaries are in. */
export function dropOthers(db) {
  const gone = db.prepare("SELECT id, overview FROM titles WHERE type = 'movie' AND overview IS NOT NULL").all().filter((r) => NOT_A_FILM.test(r.overview));
  for (const [table, key] of [['title_genres', 'title_id'], ['sources', 'title_id'], ['titles', 'id']]) {
    const del = db.prepare(`DELETE FROM ${table} WHERE ${key} = ?`);
    for (const r of gone) del.run(r.id);
  }
  return gone.length;
}

/** Pass 2: details in batches, written as we go. Films already fetched are skipped unless refresh is set. */
export async function ingestFilmDetails(db, films, { batch = 100, refresh = false } = {}) {
  const have = refresh ? new Set() : new Set(db.prepare("SELECT source_id FROM sources WHERE source = 'wikidata'").all().map((r) => r.source_id));
  const ids = [...films.keys()].filter((id) => !have.has(id));
  log(`wikidata details: ${ids.length} films to fetch (${have.size} already in the catalog)`);
  let done = 0;
  for (const part of chunk(ids, batch)) {
    // Sequential on purpose: the query service is shared, and parallel heavy queries are what trigger 502s.
    const basics = await robust(detailQueries.basics, part, 'basics');
    const directors = await robust(detailQueries.directors, part, 'directors');
    const cast = await robust(detailQueries.cast, part, 'cast');
    const voices = await robust(detailQueries.voices, part, 'voices');
    const awards = await robust(detailQueries.awards, part, 'awards');
    await resolveGenres(basics.map((b) => val(b, 'g')).filter(Boolean).map(qid));

    const by = (rows) => rows.reduce((m, b) => { const id = qid(val(b, 'film')); (m[id] ||= []).push(b); return m; }, {});
    const B = by(basics), D = by(directors), C = by(cast), V = by(voices), A = by(awards);

    transaction(db, () => {
      for (const id of part) {
        const f = films.get(id);
        const rows = B[id] || [];
        const title = rows.map((b) => val(b, 'label')).find(Boolean)?.replace(/ \((\d{4} )?film( series)?\)$/i, ''); // some labels are article names
        if (!title) continue; // no English/multilingual label: skip rather than show a QID
        const date = firstDate(f.dates);
        const rawGenres = [...new Set(rows.map((b) => val(b, 'g')).filter(Boolean).map((g) => genreLabels.get(qid(g))).filter(Boolean))];
        const awardCount = Number(val(A[id]?.[0] || {}, 'n')) || 0;
        const castMap = new Map();
        for (const [c, voice] of [...(C[id] || []).map((c) => [c, false]), ...(V[id] || []).map((c) => [c, true])]) {
          const name = val(c, 'pl');
          if (NOBODY.test(name)) continue;
          const prev = castMap.get(name);
          const character = characterName(val(c, 'role'));
          if (!prev) castMap.set(name, { name, character, sl: Number(val(c, 'sl')) || 0, voice });
          else {
            prev.character ||= character;
            if (voice) prev.voice = true;
          }
        }
        const castList = [...castMap.values()].sort((x, y) => y.sl - x.sl).slice(0, 16)
          .map(({ name, character, voice }) => ({ name, character, ...(voice ? { voice: true } : {}) }));
        const orig = rows.map((b) => val(b, 'orig')).find(Boolean);
        const desc = rows.map((b) => val(b, 'desc')).find(Boolean);

        upsertTitle(db, {
          id: `movie:${id}`,
          type: 'movie',
          title,
          // "Spider-Man" for Spider-Man: Brand New Day only puts it ahead of the first film in search.
          original_title: orig && !title.toLowerCase().startsWith(orig.toLowerCase()) ? orig : null,
          year: date ? Number(date.slice(0, 4)) : null,
          date,
          runtime: f.runtime ?? null,
          description: desc || null,
          genres: normalizeGenres(rawGenres),
          genres_raw: rawGenres,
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
    if (done % 1000 < batch) log(`wikidata details: ${done}/${ids.length}`);
  }
}

// ---------- list cache, so an interrupted build doesn't repeat the listing ----------

export function saveList(path, films) {
  writeFileSync(path, JSON.stringify([...films.values()].map((f) => ({ ...f, dates: [...f.dates] }))));
}
export function loadList(path) {
  if (!existsSync(path)) return null;
  return new Map(JSON.parse(readFileSync(path, 'utf8')).map((f) => [f.qid, { ...f, dates: new Set(f.dates) }]));
}
