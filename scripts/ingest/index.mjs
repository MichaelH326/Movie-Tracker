#!/usr/bin/env node
// Build or refresh the Reeltrack catalog from open sources.
//
//   npm run ingest                         full default build (movies + shows + summaries)
//   npm run ingest -- --movies --from 2015 --to 2016   only movies, a year range
//   npm run ingest -- --shows --show-details 200
//   npm run ingest -- --wikipedia          only fill in missing summaries/images
//
// Options:
//   --from YEAR / --to YEAR      movie release years (default 1920 .. next year)
//   --min-sitelinks N            notability cutoff for movies (default 12 Wikipedia editions)
//   --future-min-sitelinks N     cutoff for this year and later (default 4)
//   --min-weight N               TVmaze popularity cutoff 0–100 (default 70)
//   --show-details N             fetch episodes and cast for the top N shows (default 1500)
//   --index-pages N              stop the TVmaze index walk after N pages (default: all)

import { openDb, rebuildSearch, setMeta, DB_PATH } from '../../server/db.mjs';
import { listFilms, ingestFilmDetails } from './wikidata.mjs';
import { enrichFromWikipedia } from './wikipedia.mjs';
import { listShows, ingestShows } from './tvmaze.mjs';
import { log, USER_AGENT } from './http.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? Number(args[i + 1]) : def;
};

const only = ['movies', 'shows', 'wikipedia'].filter(flag);
const run = (step) => only.length === 0 || only.includes(step);
const nextYear = new Date().getFullYear() + 1;

const db = openDb();
log(`database: ${DB_PATH}`);
log(`user agent: ${USER_AGENT}`);
const started = Date.now();

if (run('movies')) {
  const films = await listFilms({
    from: opt('from', 1920),
    to: opt('to', nextYear),
    minSitelinks: opt('min-sitelinks', 12),
    futureMinSitelinks: opt('future-min-sitelinks', 4),
  });
  await ingestFilmDetails(db, films);
}

if (run('shows')) {
  const shows = await listShows({ minWeight: opt('min-weight', 70), maxPages: opt('index-pages', 1000) });
  log(`tvmaze: ${shows.length} shows above the cutoff`);
  await ingestShows(db, shows, { detailLimit: opt('show-details', 1500) });
}

if (run('wikipedia') || run('movies')) await enrichFromWikipedia(db);

log('rebuilding search index');
rebuildSearch(db);
setMeta(db, 'built_at', new Date().toISOString());
const counts = db.prepare("SELECT type, COUNT(*) AS n FROM titles GROUP BY type").all();
log('catalog:', counts.map((c) => `${c.n} ${c.type}`).join(', '), `in ${Math.round((Date.now() - started) / 1000)}s`);
db.close();
