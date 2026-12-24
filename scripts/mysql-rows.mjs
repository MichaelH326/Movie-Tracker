// How catalog rows become MySQL statements, shared by the full export (export-mysql.mjs) and the daily one
// (fresh.mjs). {P} stands for the table prefix, which web/api/install.php fills in.
import { readFileSync } from 'node:fs';
import { personId } from '../server/people.mjs';

// Search text: lower case, accents stripped, punctuation to spaces, padded so "% word" matches a word start.
export const norm = (s) => ' ' + (s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
// Wikimedia serves the same thumbnails from upload.wikimedia.org; one host everywhere (as the snapshot does).
// It only draws them in some sizes, and answers 400 for the rest.
const WIDTHS = [120, 250, 330, 500, 960, 1280];
export const img = (u) => (u ? u.replace('//thumb.wikimedia.org/', '//upload.wikimedia.org/').replace(/(?<=\/thumb\/.*\/(?:lossy-)?(?:page\d+-)?)(\d+)px-(?=[^/]*$)/, (_, w) => `${WIDTHS.findLast((x) => x <= w) || 120}px-`) : u ?? null);
// A text cut before, which ends in …, is one longer and stays as it is.
export const trim = (s, n) => (s && s.length > n + 1 ? s.slice(0, s.lastIndexOf(' ', n)) + '…' : s ?? null);

export const esc = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\x1a/g, '\\Z') + "'";
};

/** Where each value of a row "(…)" starts and ends. Quotes inside are escaped with a backslash. */
export function valuesIn(row) {
  const out = [];
  for (let i = 1; i < row.length;) {
    let end = i;
    if (row[i] === "'") {
      end++;
      while (row[end] !== "'") end += row[end] === '\\' ? 2 : 1;
      end++;
    } else while (row[end] !== ',' && row[end] !== ')') end++;
    out.push([i, end]);
    if (row[end] === ')') break;
    i = end + 1;
  }
  return out;
}
/** What esc() made of a value, back as text. */
export const unesc = (v) => (v === 'NULL' ? '' : v.slice(1, -1).replace(/\\(.)/g, (_, c) => ({ n: '\n', r: '\r', 0: '\0', Z: '\x1a' })[c] ?? c));

/** The line between two statements in a file. */
export const BETWEEN = '\n--;;\n';

export const COLUMNS = {
  titles: ['id', 'type', 'title', 'original_title', 'year', 'date', 'runtime', 'overview', 'description', 'genres', 'subgenres',
    'director', 'cast_json', 'crew_json', 'poster', 'poster_credit', 'backdrop', 'seasons', 'episodes', 'season_json', 'episode_json', 'status',
    'subtype', 'language', 'network', 'rating', 'awards', 'popularity', 'imdb_id', 'tmdb_id', 'wikidata_id', 'tvmaze_id', 'enwiki',
    'extra', 'search_title', 'search_text'],
  title_genres: ['title_id', 'genre'],
  people: ['id', 'name', 'department', 'score', 'credits', 'photo', 'photo_credit', 'qid', 'description', 'bio', 'born', 'died',
    'birthplace', 'occupations', 'enwiki', 'search_name'],
  credits: ['person_id', 'title_id', 'role', 'chr', 'ord'],
  sources: ['title_id', 'source', 'url'],
};

// What title pages don't show stays out of the live database, which has to fit a free host.
const UNSHOWN = new Set(['subjects', 'tags', 'distributors', 'awards', 'altTitles', 'score', 'extrasAt', 'extendedAt']);
const compact = (extra) => {
  if (!extra) return extra;
  const kept = Object.entries(JSON.parse(extra)).filter(([k, v]) => !UNSHOWN.has(k) && v && !(typeof v === 'object' && !Object.keys(v).length));
  return JSON.stringify(Object.fromEntries(kept.map(([k, v]) => [k, k === 'settings' ? v.slice(0, 4) : v])));
};

/** The right titles of films Wikidata has wrong (scripts/titles.mjs says more). */
export const TITLES = JSON.parse(readFileSync(new URL('../catalog/titles.json', import.meta.url), 'utf8'));
/** A row of titles with its own name put right, and those of the films before and after it. */
export function corrected(r, known = TITLES) {
  const right = known[r.id], out = { ...r };
  if (right) {
    const original = right.original || r.original_title;
    out.title = right.title;
    // As in ingest/wikidata.mjs: not when it only repeats the start of the title.
    out.original_title = original && !right.title.toLowerCase().startsWith(original.toLowerCase()) ? original : null;
  }
  const extra = JSON.parse(r.extra || '{}'), next = ['prequel', 'sequel'].filter((k) => known[extra[k]?.id]);
  if (next.length) out.extra = JSON.stringify({ ...extra, ...Object.fromEntries(next.map((k) => [k, { ...extra[k], title: known[extra[k].id].title }])) });
  return out;
}

function titleRow(row) {
  const r = corrected(row), also = TITLES[r.id]?.also;
  const cast = JSON.parse(r.cast_json || '[]'), { who, altTitles = [] } = JSON.parse(r.extra || '{}');
  return {
    // Person ids are computed here (Unicode normalisation in PHP varies by host) so cast and crew link reliably.
    ...r, overview: trim(r.overview, 2000), poster: img(r.poster), extra: compact(r.extra),
    cast_json: JSON.stringify(cast.slice(0, 24).map((c) => ({ ...c, personId: personId(c.name, who) }))),
    crew_json: JSON.stringify((r.director || '').split(', ').filter(Boolean)
      .map((name) => ({ name, role: r.type === 'tv' ? 'Creator' : 'Director', personId: personId(name, who) }))),
    search_title: norm(`${r.title} ${r.original_title || ''}`),
    search_text: norm(`${r.title} ${r.original_title || ''} ${r.director || ''} ${cast.slice(0, 6).map((c) => c.name).join(' ')}`) + [...altTitles, ...(also ? [also] : [])].map((n) => `|${norm(n)}`).join(''), // the names it also goes by, for search.php
  };
}

/** Every row of one of the catalog's tables, in the shape the MySQL table has. */
export function* rowsOf(db, table) {
  // In the order of the primary key, which is how MySQL stores them: added in any other, they take up half as much again.
  const key = { titles: 'id', people: 'id', title_genres: 'title_id, genre', credits: 'person_id, title_id, role', sources: 'title_id, source' }[table];
  for (const r of db.prepare(`SELECT * FROM ${table} ORDER BY ${key}`).iterate()) {
    if (table === 'titles') yield titleRow(r);
    else if (table === 'people') yield { ...r, photo: img(r.photo), photo_credit: r.photo_credit === 'none' ? null : r.photo_credit, bio: trim(r.bio, 1500), search_name: norm(r.name) };
    else if (table === 'credits') yield { ...r, chr: r.character };
    else yield r;
  }
}

const STATEMENT_BYTES = 256 * 1024; // well under MySQL's smallest common max_allowed_packet (1 MB)
/** INSERT statements of a few hundred KB each. onDuplicate: what to do with a row that's there already (nothing, without it). */
export function* inserts(table, cols, rows, onDuplicate = '') {
  // IGNORE: a chunk retried after a dropped request can't fail on rows it already wrote.
  const head = `INSERT ${onDuplicate ? '' : 'IGNORE '}INTO {P}${table} (${cols.join(', ')}) VALUES\n`;
  const statement = (values) => head + values.join(',\n') + (onDuplicate && `\nON DUPLICATE KEY UPDATE ${onDuplicate}`);
  let values = [], size = 0;
  for (const r of rows) {
    const tuple = '(' + cols.map((c) => esc(r[c])).join(',') + ')';
    if (values.length && size + tuple.length > STATEMENT_BYTES) { yield statement(values); values = []; size = 0; }
    values.push(tuple);
    size += tuple.length + 2;
  }
  if (values.length) yield statement(values);
}
