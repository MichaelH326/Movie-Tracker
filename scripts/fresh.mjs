// New films and episodes, between full builds of the catalog. The daily run of the deploy workflow calls this: it asks
// Wikidata for films of the last four months onward, Wikipedia for their summaries and posters, and TVmaze for the shows
// that changed this week, and writes
//   DIR/fresh-<hash>.sql.gz      statements that add the new ones and bring the known ones up to date
//                                and posters for titles that had none (posters-missing.mjs), and put wrong titles
//                                right (titles.mjs)
//   catalog/fresh-enwiki.json    their Wikipedia articles, for scripts/trending.mjs
// web/api/install.php (step "fresh") runs the statements on the live tables, in one transaction. What a film
// has already is only replaced by something newer or longer. Nothing here needs the catalog's SQLite file.
//   node scripts/fresh.mjs DIR
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { openDb } from '../server/db.mjs';
import { buildPeople, personId } from '../server/people.mjs';
import { namesakeId, tellApart } from './ingest/namesakes.mjs';
import { listFilms, allDates, firstDate, ingestFilmDetails, dropOthers } from './ingest/wikidata.mjs';
import { enrichFromWikipedia } from './ingest/wikipedia.mjs';
import { fillFromInfoboxes } from './ingest/infobox.mjs';
import { countReaders, countPeopleReaders } from './ingest/views.mjs';
import { wikipediaPosters } from './ingest/wikiposters.mjs';
import { refineGenres, refineShows, deriveSubgenres } from './ingest/genres.mjs';
import { extendedMovies } from './ingest/extended.mjs';
import { mediaExtras } from './ingest/extras.mjs';
import { diedLately } from './ingest/people.mjs';
import { ingestShows, wholeShow } from './ingest/tvmaze.mjs';
import { addAliases } from './ingest/aliases.mjs';
import { getJSON, log } from './ingest/http.mjs';
import { missingPosters } from './posters-missing.mjs';
import { allTitleStatements } from './titles.mjs';
import { BETWEEN, COLUMNS, esc, rowsOf, inserts, trim } from './mysql-rows.mjs';

const DAYS = 120;      // released this long ago, or later
const SITELINKS = 4;   // as many Wikipedia languages as the full build asks of new films
const SHOWS = 300;     // the best known shows with news, a request each: about three minutes
const FEWEST = 20;     // fewer films than this means something went wrong at the source

// What a film that's in the catalog already gets. A column missing here keeps its value.
const keep = (c) => `${c} = IFNULL(${c}, VALUES(${c}))`;       // only if there was nothing
const renew = (c) => `${c} = IFNULL(VALUES(${c}), ${c})`;      // unless there's nothing new
const longer = (c) => `${c} = IF(CHAR_LENGTH(VALUES(${c})) > CHAR_LENGTH(IFNULL(${c}, '')), VALUES(${c}), ${c})`;
const ENDED = "JSON_UNQUOTE(JSON_EXTRACT(VALUES(extra), '$.ended'))";
export const UPDATES = {
  titles: [...['title', 'year', 'date', 'runtime', 'overview', 'description'].map(renew),
    // A show comes without its Wikipedia article here, so without its readers.
    "popularity = IF(type = 'movie', VALUES(popularity), popularity)",
    ...['poster_credit', 'poster', 'imdb_id', 'tmdb_id', 'enwiki', 'director'].map(keep),
    ...['seasons', 'episodes', 'season_json', 'status', 'network'].map(renew),
    'rating = IFNULL(VALUES(rating), rating)',
    // A show's has links to where it's streaming that TVmaze doesn't know, so only the day it ended and the days of
    // its episodes to come are taken over.
    `extra = IF(type = 'movie', IF(CHAR_LENGTH(VALUES(extra)) > CHAR_LENGTH(IFNULL(extra, '')), VALUES(extra), extra),
      IF(VALUES(episodes) IS NULL, extra, JSON_SET(IFNULL(extra, '{}'), '$.ended', IF(${ENDED} LIKE '____-__-__', ${ENDED}, ''),
        '$.ahead', JSON_EXTRACT(IF(JSON_EXTRACT(VALUES(extra), '$.ahead') IS NULL, '{"ahead":[]}', VALUES(extra)), '$.ahead'))))`,
    ...['cast_json', 'crew_json', 'search_title', 'search_text'].map(longer)].join(', '),
  people: '', title_genres: '', credits: '', sources: '',
};

/** Everything in db as statements, in the order they have to run. */
export function* statements(db) {
  for (const [table, cols] of Object.entries(COLUMNS)) yield* inserts(table, cols, rowsOf(db, table), UPDATES[table]);
}

/**
 * Wikidata sometimes has a film twice and later joins the two, under either number. The one people have in their
 * libraries stays, so a film whose title and IMDb number are there already under another id goes again.
 */
export function* unDouble(db) {
  db.exec(`DELETE FROM titles WHERE type = 'movie' AND imdb_id != '' AND EXISTS (SELECT 1 FROM titles o WHERE o.type = 'movie'
    AND o.imdb_id = titles.imdb_id AND o.title = titles.title AND (o.popularity > titles.popularity OR (o.popularity = titles.popularity AND o.id < titles.id)))`);
  const ids = db.prepare("SELECT id FROM titles WHERE type = 'movie' AND imdb_id != ''").all().map((r) => esc(r.id)).join(', ');
  if (ids) yield `DELETE n FROM {P}titles n JOIN {P}titles o ON o.imdb_id = n.imdb_id AND o.title = n.title AND o.type = 'movie' AND o.id != n.id WHERE n.id IN (${ids})`;
}

/** Someone who died isn't "is an American actor" the next day. People who aren't in the catalog match nothing. */
export const farewells = (people) => people.map((p) =>
  `UPDATE {P}people SET died = ${esc(p.died)}, description = IFNULL(${esc(p.description)}, description), bio = ${esc(trim(p.bio, 1500))}
   WHERE id IN (${esc(personId(p.article.replace(/ \(.*\)$/, '')))}, ${esc(namesakeId(p.article.replace(/ \(.*\)$/, ''), p.qid))}) AND qid = ${esc(p.qid)}`); // by id, which has an index

/** Shows still being made that TVmaze changed something about this week, with their seasons as they are now. */
async function showsWithNews(db) {
  const changed = await getJSON('https://api.tvmaze.com/updates/shows?since=week');
  const known = JSON.parse(readFileSync('catalog/shows.json', 'utf8')); // the best known first
  const ids = known.filter((id) => changed[id]).slice(0, SHOWS);
  const shows = [];
  for (const id of ids) {
    const show = await wholeShow(id).catch(() => null);
    if (show?.name) shows.push(show);
  }
  await ingestShows(db, shows);
  db.exec('UPDATE titles SET episode_json = NULL'); // the live site only counts episodes; their names come from TVmaze itself
}

async function run(dir) {
  const db = openDb(':memory:');
  const from = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);
  const films = await listFilms({ from: Number(from.slice(0, 4)), to: new Date().getFullYear() + 2, minSitelinks: SITELINKS, futureMinSitelinks: SITELINKS });
  await allDates(films);
  for (const [id, f] of films) {
    const date = firstDate(f.dates) || '0'; // may be only a year
    if (date < from.slice(0, date.length)) films.delete(id);
  }
  if (films.size < FEWEST) throw new Error(`only ${films.size} films found; leaving the catalog as it is`);
  await ingestFilmDetails(db, films);
  await enrichFromWikipedia(db);
  dropOthers(db);
  await countReaders(db);
  await wikipediaPosters(db);
  await fillFromInfoboxes(db);
  // Scores, writers, studios, trailers and where to watch. A film is worth having without them.
  await extendedMovies(db).then(() => mediaExtras(db, { showLimit: 0 })).catch((err) => log(`extras: left out (${err.message})`));
  await addAliases(db).catch((err) => log(`aliases: left out (${err.message})`));
  // TVmaze being down is no reason to go without the films.
  await showsWithNews(db).catch((err) => log(`shows: left as they are (${err.message})`));
  refineGenres(db);
  refineShows(db);
  deriveSubgenres(db);
  await tellApart(db).catch((err) => log(`namesakes: not told apart (${err.message})`));
  buildPeople(db);
  await countPeopleReaders(db);

  const died = await diedLately().catch((err) => { log(`people: left as they are (${err.message})`); return []; });
  log(`people: ${died.length} died lately`);
  const posters = await missingPosters().catch((err) => { log(`posters: left as they are (${err.message})`); return []; });
  const twice = [...unDouble(db)];
  // Titles first: they look for the wrong one, and a new film's row comes with the right one.
  const sql = [...allTitleStatements(), ...statements(db), ...twice, ...farewells(died), ...posters].join(BETWEEN) + '\n';
  const name = `fresh-${createHash('sha1').update(sql).digest('hex').slice(0, 12)}.sql.gz`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}`, gzipSync(sql, { level: 9 }));
  const wiki = db.prepare("SELECT id, enwiki FROM titles WHERE enwiki IS NOT NULL AND enwiki != ''").all();
  writeFileSync('catalog/fresh-enwiki.json', JSON.stringify(Object.fromEntries(wiki.map((r) => [r.enwiki.replace(/_/g, ' '), r.id]))));
  log(`${name}: ${db.prepare('SELECT COUNT(*) AS n FROM titles').get().n} titles, ${Math.round(sql.length / 1024)} KB`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('Say where to write: node scripts/fresh.mjs DIR');
  await run(process.argv[2]);
}
