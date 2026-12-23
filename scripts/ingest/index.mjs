#!/usr/bin/env node
// Build or refresh the Kinora catalog from open sources.
//
//   npm run ingest                         full default build (movies + shows + summaries)
//   npm run ingest -- --movies --from 2015 --to 2016   only movies, a year range
//   npm run ingest -- --shows --show-details 200
//   npm run ingest -- --wikipedia          only fill in missing summaries/images
//   npm run ingest -- --posters            only add free posters linked from Wikidata
//   TMDB_API_KEY=... npm run ingest -- --tmdb-images   optional: posters/backdrops from TMDB
//
// Options:
//   --from YEAR / --to YEAR      movie release years (default 1920 .. next year)
//   --min-sitelinks N            notability cutoff for movies (default 12 Wikipedia editions)
//   --future-min-sitelinks N     cutoff for this year and later (default 4)
//   --min-weight N               TVmaze popularity cutoff 0–100 (default 70)
//   --show-details N             fetch episodes and cast for the top N shows (default 1500)
//   --index-pages N              stop the TVmaze index walk after N pages (default: all)
//   --wiki-limit N               only fetch summaries for the N most popular titles still missing one
//   --ext-limit N                extended data (staff, studios, reviews...) for the N most popular movies missing it
//   --ext-snapshot               extended data only for the movies in the bundled catalog (web/data/snapshot.json)
//   --tmdb-limit N               with --tmdb-images: store cover links for the N most popular titles missing one
//   --wiki-posters               store poster links from Wikipedia film infoboxes (no key); --wp-limit N caps a run
//   --remove-wiki-posters        remove all of those links again
//   --people                     enrich people pages (Wikidata facts, Commons photos, Wikipedia bios); --people-limit N, --bio-limit N
//   --aliases                    the other names titles go by, for search (from Wikidata)
//   --show-links                 English Wikipedia links for shows (via Wikidata's TVmaze ids)
//   --stale-summaries            re-fetch summaries still saying "upcoming" for titles released since
//   --voices                     voice actors for animated films and shows already in the catalog
//   --extras                     trailers (YouTube) and where-to-watch links from Wikidata; --show-limit N
//   --people-images              Wikipedia images for people without a free photo (fair use); --remove-people-images undoes it
//   --relist                     fetch the movie list again instead of using the cached one
//   --refresh                    re-fetch details for movies already in the catalog

import { readFileSync } from 'node:fs';
import { openDb, rebuildSearch, setMeta, DB_PATH } from '../../server/db.mjs';
import { listFilms, allDates, ingestFilmDetails, dropOthers, saveList, loadList } from './wikidata.mjs';
import { dirname, join } from 'node:path';
import { enrichFromWikipedia } from './wikipedia.mjs';
import { listShows, ingestShows } from './tvmaze.mjs';
import { freePosters, tmdbArtwork } from './posters.mjs';
import { refineGenres, refineShows, deriveSubgenres } from './genres.mjs';
import { buildPeople } from '../../server/people.mjs';
import { enrichPeople, wikipediaPersonImages, removeWikipediaPersonImages } from './people.mjs';
import { addAliases } from './aliases.mjs';
import { mediaExtras } from './extras.mjs';
import { movieVoices, showVoices } from './voices.mjs';
import { showLinks } from './showlinks.mjs';
import { extendedMovies } from './extended.mjs';
import { fillFromInfoboxes } from './infobox.mjs';
import { countReaders, countPeopleReaders, keepRead } from './views.mjs';
import { wikipediaPosters, removeWikipediaPosters } from './wikiposters.mjs';
import { log, USER_AGENT } from './http.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? Number(args[i + 1]) : def;
};

const only = ['movies', 'shows', 'wikipedia', 'posters', 'tmdb-images', 'extended', 'wiki-posters', 'remove-wiki-posters', 'people', 'extras', 'people-images', 'remove-people-images', 'voices', 'show-links', 'aliases', 'stale-summaries'].filter(flag);
const run = (step) => only.length === 0 || only.includes(step);
const nextYear = new Date().getFullYear() + 1;

const db = openDb();
log(`database: ${DB_PATH}`);
log(`user agent: ${USER_AGENT}`);
const started = Date.now();

if (run('movies')) {
  // The film list is cached next to the database; --relist (or new list options) fetches it again.
  const listPath = join(dirname(DB_PATH), 'films-list.json');
  const listOpts = {
    from: opt('from', 1920),
    to: opt('to', nextYear),
    minSitelinks: opt('min-sitelinks', 12),
    futureMinSitelinks: opt('future-min-sitelinks', 4),
  };
  const customList = ['from', 'to', 'min-sitelinks', 'future-min-sitelinks'].some((o) => args.includes(`--${o}`));
  let films = !flag('relist') && !customList ? loadList(listPath) : null;
  if (films) log(`wikidata: using cached film list (${films.size}); pass --relist to refresh it`);
  else {
    films = await listFilms(listOpts);
    if (opt('read-by', 0)) await keepRead(films, 12, opt('read-by', 0)); // with --min-sitelinks 5
    await allDates(films);
    if (!customList) saveList(listPath, films);
  }
  await ingestFilmDetails(db, films, { refresh: flag('refresh') });
}

if (run('shows')) {
  const shows = await listShows({ minWeight: opt('min-weight', 70), maxPages: opt('index-pages', 1000) });
  log(`tvmaze: ${shows.length} shows above the cutoff`);
  await ingestShows(db, shows, { detailLimit: opt('show-details', 1500) });
}

if (run('wikipedia') || run('movies')) {
  await enrichFromWikipedia(db, { limit: opt('wiki-limit', Infinity) });
  log(`wikipedia: left out ${dropOthers(db)} that aren’t films`);
}
if (run('movies') || run('shows')) await countReaders(db); // how many people read about each title, for its popularity
if (run('posters') || run('movies')) await freePosters(db);
// Opt-in: poster links from Wikipedia infoboxes (free API, no key; most posters are non-free images, see wikiposters.mjs).
if (flag('wiki-posters')) await wikipediaPosters(db, { limit: opt('wp-limit', -1) });
if (run('movies')) await fillFromInfoboxes(db, { posters: flag('wiki-posters') });
if (flag('remove-wiki-posters')) removeWikipediaPosters(db);
// Opt-in: extra title-page data (staff, studios, critic scores, streaming links) from Wikidata.
// --ext-snapshot limits it to the movies in the bundled catalog (web/data/snapshot.json), which is what a static site shows.
const snapshotIds = () => new Set(JSON.parse(readFileSync('web/data/snapshot.json', 'utf8')).titles.map((t) => t.id));
if (flag('extended')) await extendedMovies(db, { limit: opt('ext-limit', Infinity), refresh: flag('refresh'), only: flag('ext-snapshot') ? snapshotIds() : null });
// Opt-in: TMDB artwork needs your own key and runs only when TMDB_API_KEY is set.
if (process.env.TMDB_API_KEY && (run('tmdb-images') || only.length === 0)) {
  await tmdbArtwork(db, { limit: opt('tmdb-limit', -1), types: flag('movies-only') ? ['movie'] : ['movie', 'tv'] });
}
else if (flag('tmdb-images')) log('tmdb: set TMDB_API_KEY to fetch TMDB artwork');

// Voice actors (Wikidata P725 for movies, TVmaze voice credits for animated shows) for an existing catalog.
if (flag('voices')) { await movieVoices(db); await showVoices(db); }
// Wikipedia articles for shows (via Wikidata's TVmaze ids), and fresh summaries for titles released since.
if (flag('show-links')) await showLinks(db);
if (flag('aliases')) await addAliases(db);
if (flag('stale-summaries')) await enrichFromWikipedia(db, { stale: true });
log(`genres: refined for ${refineGenres(db)} movies and ${refineShows(db)} shows; subgenres for ${deriveSubgenres(db)} titles`);
log('people:', buildPeople(db));
// Photos, dates, birthplaces and bios for the most popular people (free sources; resumable).
if (flag('people')) await enrichPeople(db, { limit: opt('people-limit', 3000), bioLimit: opt('bio-limit', 1500) });
await countPeopleReaders(db); // after their articles are known
// Fair-use people images from Wikipedia, for people without a free photo (private deployments; removable).
if (flag('people-images')) await wikipediaPersonImages(db, { limit: opt('people-limit', 5000) });
if (flag('remove-people-images')) removeWikipediaPersonImages(db);
// Trailers and where-to-watch links from Wikidata.
if (flag('extras')) await mediaExtras(db, { showLimit: opt('show-limit', 6000), refresh: flag('refresh') });
log('rebuilding search index');
rebuildSearch(db);
setMeta(db, 'built_at', new Date().toISOString());
const counts = db.prepare("SELECT type, COUNT(*) AS n FROM titles GROUP BY type").all();
log('catalog:', counts.map((c) => `${c.n} ${c.type}`).join(', '), `in ${Math.round((Date.now() - started) / 1000)}s`);
db.close();
