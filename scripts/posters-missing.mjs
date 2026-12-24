// Posters for the titles in catalog/mysql/ that have none: films announced before there was a poster, and shows TVmaze
// had no picture of. The daily run (scripts/fresh.mjs) asks again and adds what it finds to its statements, so nothing
// here changes the files in the repository. catalog/posters.json has the ones other Wikipedias had, found once
// (2026-12-23) and confirmed on the picture's own page: id → [link, credit].
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { BETWEEN, COLUMNS, esc, img, unesc, valuesIn } from './mysql-rows.mjs';
import { boxesOf, picturesOf } from './ingest/infobox.mjs';
import { chunk, getJSON, log } from './ingest/http.mjs';

const DIR = 'catalog/mysql', FOUND = 'catalog/posters.json';
const at = Object.fromEntries(COLUMNS.titles.map((c, i) => [c, i]));

/** The titles in a chunk of the catalog without a poster: { id, enwiki }. */
export function withoutPoster(sql) {
  const out = [];
  for (const statement of sql.split(BETWEEN)) {
    if (!statement.startsWith('INSERT IGNORE INTO {P}titles (')) continue;
    for (const line of statement.split('\n')) { // a row a line: line breaks inside a value are escaped
      if (line[0] !== '(') continue;
      const values = valuesIn(line), raw = (c) => line.slice(...values[at[c]]), text = (c) => (raw(c) === 'NULL' ? '' : unesc(raw(c)));
      if (!text('poster')) out.push({ id: text('id'), enwiki: text('enwiki') });
    }
  }
  return out;
}

/** One statement a title. One that got a poster some other way in the meantime keeps it. */
export const posterStatement = ({ id, poster, credit }) =>
  `UPDATE {P}titles SET poster = ${esc(img(poster))}, poster_credit = ${esc(credit)} WHERE id = ${esc(id)} AND (poster IS NULL OR poster = '')`;

/** Posters are on Wikipedia itself. A photo on Commons in a film's box is of its director or an actress; a drawing there can be the film's title. */
export const isPoster = (url) => !/\/wikipedia\/commons\/.*\.(jpe?g|webp)$/i.test(url);

async function filmPosters(films) {
  const found = [];
  for (const part of chunk(films, 50)) {
    const boxes = await boxesOf(part.map((f) => f.enwiki));
    const files = [...new Set([...boxes.values()].map((b) => b.image).filter(Boolean))];
    const pictures = files.length ? await picturesOf(files) : new Map();
    for (const f of part) {
      const poster = pictures.get(boxes.get(f.enwiki)?.image);
      if (poster && isPoster(poster)) found.push({ id: f.id, poster, credit: /\/wikipedia\/commons\//.test(poster) ? 'Via Wikimedia Commons' : '© its copyright holder · via Wikipedia' });
    }
  }
  return found;
}

/** TVmaze lists what changed this month, so only those few are asked about. */
async function showPosters(ids) {
  const changed = await getJSON('https://api.tvmaze.com/updates/shows?since=month');
  const found = [];
  for (const id of ids.filter((x) => changed[x.slice(6)])) {
    const show = await getJSON(`https://api.tvmaze.com/shows/${id.slice(6)}`).catch(() => null);
    if (show?.image?.medium) found.push({ id, poster: show.image.medium, credit: null });
  }
  return found;
}

export async function missingPosters() {
  const titles = readdirSync(DIR).filter((f) => f.endsWith('.gz')).flatMap((f) => withoutPoster(gunzipSync(readFileSync(`${DIR}/${f}`)).toString()));
  const given = (what) => (err) => { log(`posters: no ${what} this time (${err.message.slice(0, 60)})`); return []; };
  const known = JSON.parse(readFileSync(FOUND, 'utf8'));
  const collected = titles.filter((t) => known[t.id]).map((t) => ({ id: t.id, poster: known[t.id][0], credit: known[t.id][1] }));
  const open = titles.filter((t) => !known[t.id]);
  const found = [
    ...collected,
    ...await filmPosters(open.filter((t) => t.id.startsWith('movie:') && t.enwiki)).catch(given('films')),
    ...await showPosters(open.filter((t) => t.id.startsWith('tv:tvm')).map((t) => t.id)).catch(given('shows')),
  ];
  log(`posters: found ${found.length} for the ${titles.length} titles without one`);
  return found.map(posterStatement);
}
