// Export the catalog (SQLite) as MySQL tables for shared hosting with PHP + MySQL (InfinityFree and similar),
// where the database only accepts connections from the host itself. Writes catalog/mysql/ (committed, so the deploy
// workflow can upload it without the SQLite database), or --out DIR:
//   schema.sql        CREATE TABLE statements (table names prefixed with {P}, filled in at install time)
//   chunk-001.sql.gz  INSERT statements, separated by a line "--;;", each a few hundred KB (packet-size safe)
//   manifest.json     chunk list, row counts and a data version (hash), so an install only runs when data changed
// web/api/install.php loads these into staging tables one chunk per request, then swaps them in at once.
//   npm run export:mysql [-- --chunk-mb 4 --out DIR]
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { openDb } from '../server/db.mjs';
import { PEOPLE_SCHEMA, personId } from '../server/people.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
const outArg = args.indexOf('--out');
const OUT = outArg >= 0 ? args[outArg + 1] : 'catalog/mysql';
const CHUNK_BYTES = opt('chunk-mb', 4) * 1024 * 1024; // raw SQL per chunk (about 1 MB gzipped)
const STATEMENT_BYTES = 256 * 1024;                   // well under MySQL's smallest common max_allowed_packet (1 MB)

const db = openDb();
db.exec(PEOPLE_SCHEMA);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// Search text: lower case, accents stripped, punctuation to spaces, padded so "% word" matches a word start.
export const norm = (s) => ' ' + (s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
// Wikimedia serves the same thumbnails from upload.wikimedia.org; one host everywhere (as the snapshot does).
const img = (u) => (u ? u.replace('//thumb.wikimedia.org/', '//upload.wikimedia.org/') : u ?? null);
const trim = (s, n) => (s && s.length > n ? s.slice(0, s.lastIndexOf(' ', n)) + '…' : s ?? null);

const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
const schema = `
CREATE TABLE {P}titles (
  id VARCHAR(40) NOT NULL PRIMARY KEY, type VARCHAR(8) NOT NULL, title TEXT NOT NULL, original_title TEXT,
  year SMALLINT, date VARCHAR(10), runtime SMALLINT, overview TEXT, description TEXT, genres TEXT NOT NULL, subgenres TEXT,
  director TEXT, cast_json MEDIUMTEXT, crew_json TEXT, poster TEXT, poster_credit TEXT, backdrop TEXT, seasons SMALLINT, episodes INT,
  season_json MEDIUMTEXT, episode_json MEDIUMTEXT, status VARCHAR(40), subtype VARCHAR(40), language VARCHAR(80),
  network TEXT, rating TINYINT UNSIGNED, awards SMALLINT NOT NULL DEFAULT 0, popularity FLOAT NOT NULL DEFAULT 0,
  imdb_id VARCHAR(16), tmdb_id VARCHAR(16), wikidata_id VARCHAR(16), tvmaze_id INT, enwiki TEXT, extra MEDIUMTEXT,
  search_title TEXT, search_text TEXT,
  KEY type_pop (type, popularity), KEY type_date (type, date), KEY type_rating (type, rating), KEY type_year (type, year),
  KEY imdb (imdb_id)
) ${TABLE};
--;;
CREATE TABLE {P}title_genres (
  title_id VARCHAR(40) NOT NULL, genre VARCHAR(80) NOT NULL, PRIMARY KEY (title_id, genre), KEY genre (genre)
) ${TABLE};
--;;
CREATE TABLE {P}people (
  id VARCHAR(160) NOT NULL PRIMARY KEY, name TEXT NOT NULL, department VARCHAR(40), score FLOAT NOT NULL DEFAULT 0,
  credits INT NOT NULL DEFAULT 0, photo TEXT, photo_credit TEXT, qid VARCHAR(16), description TEXT, bio TEXT,
  born VARCHAR(12), died VARCHAR(12), birthplace TEXT, occupations TEXT, enwiki TEXT, search_name TEXT,
  KEY score (score), KEY dept_score (department, score)
) ${TABLE};
--;;
CREATE TABLE {P}credits (
  person_id VARCHAR(160) NOT NULL, title_id VARCHAR(40) NOT NULL, role VARCHAR(60) NOT NULL, chr TEXT,
  ord SMALLINT NOT NULL DEFAULT 0, PRIMARY KEY (person_id, title_id, role), KEY title (title_id)
) ${TABLE};
--;;
CREATE TABLE {P}sources (
  title_id VARCHAR(40) NOT NULL, source VARCHAR(20) NOT NULL, url TEXT, PRIMARY KEY (title_id, source)
) ${TABLE};
--;;
CREATE TABLE {P}meta (k VARCHAR(40) NOT NULL PRIMARY KEY, v MEDIUMTEXT) ${TABLE};
`;
writeFileSync(`${OUT}/schema.sql`, schema.trim() + '\n');

// ---------- rows → INSERT statements → gzipped chunks ----------
const esc = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\x1a/g, '\\Z') + "'";
};
const hash = createHash('sha1');
const chunks = [];
const counts = {};
let buf = [], bufBytes = 0;
function flushChunk() {
  if (!buf.length) return;
  const name = `chunk-${String(chunks.length + 1).padStart(3, '0')}.sql.gz`;
  const sql = buf.join('\n--;;\n') + '\n';
  hash.update(sql);
  writeFileSync(`${OUT}/${name}`, gzipSync(sql, { level: 9 }));
  chunks.push({ file: name, statements: buf.length, bytes: Buffer.byteLength(sql) });
  buf = []; bufBytes = 0;
}
function table(name, cols, rows) {
  // IGNORE: a chunk retried after a dropped request can't fail on rows it already wrote.
  const head = `INSERT IGNORE INTO {P}${name} (${cols.join(', ')}) VALUES\n`;
  let values = [], size = 0, n = 0;
  const emit = () => {
    if (!values.length) return;
    const stmt = head + values.join(',\n');
    buf.push(stmt); bufBytes += stmt.length;
    values = []; size = 0;
    if (bufBytes >= CHUNK_BYTES) flushChunk();
  };
  for (const r of rows) {
    const tuple = '(' + cols.map((c) => esc(r[c])).join(',') + ')';
    if (size + tuple.length > STATEMENT_BYTES) emit();
    values.push(tuple); size += tuple.length + 2; n++;
  }
  emit();
  counts[name] = n;
}

const TITLE_COLS = ['id', 'type', 'title', 'original_title', 'year', 'date', 'runtime', 'overview', 'description', 'genres', 'subgenres',
  'director', 'cast_json', 'crew_json', 'poster', 'poster_credit', 'backdrop', 'seasons', 'episodes', 'season_json', 'episode_json', 'status',
  'subtype', 'language', 'network', 'rating', 'awards', 'popularity', 'imdb_id', 'tmdb_id', 'wikidata_id', 'tvmaze_id', 'enwiki',
  'extra', 'search_title', 'search_text'];
table('titles', TITLE_COLS, (function* () {
  for (const r of db.prepare('SELECT * FROM titles ORDER BY popularity DESC').iterate()) {
    const cast = JSON.parse(r.cast_json || '[]');
    yield {
      // Person ids are computed here (Unicode normalisation in PHP varies by host) so cast and crew link reliably.
      ...r, overview: trim(r.overview, 2000), poster: img(r.poster),
      cast_json: JSON.stringify(cast.slice(0, 24).map((c) => ({ ...c, personId: personId(c.name) }))),
      crew_json: JSON.stringify((r.director || '').split(', ').filter(Boolean)
        .map((name) => ({ name, role: r.type === 'tv' ? 'Creator' : 'Director', personId: personId(name) }))),
      search_title: norm(`${r.title} ${r.original_title || ''}`),
      search_text: norm(`${r.title} ${r.original_title || ''} ${r.director || ''} ${cast.slice(0, 6).map((c) => c.name).join(' ')}`),
    };
  }
})());
table('title_genres', ['title_id', 'genre'], db.prepare('SELECT title_id, genre FROM title_genres').iterate());
table('people', ['id', 'name', 'department', 'score', 'credits', 'photo', 'photo_credit', 'qid', 'description', 'bio', 'born', 'died',
  'birthplace', 'occupations', 'enwiki', 'search_name'], (function* () {
  for (const p of db.prepare('SELECT * FROM people ORDER BY score DESC').iterate()) yield { ...p, photo: img(p.photo), bio: trim(p.bio, 1500), search_name: norm(p.name) };
})());
table('credits', ['person_id', 'title_id', 'role', 'chr', 'ord'], (function* () {
  for (const c of db.prepare('SELECT * FROM credits').iterate()) yield { ...c, chr: c.character };
})());
table('sources', ['title_id', 'source', 'url'], db.prepare('SELECT title_id, source, url FROM sources').iterate());
const builtAt = db.prepare("SELECT value FROM meta WHERE key = 'built_at'").get()?.value || new Date().toISOString();
table('meta', ['k', 'v'], [{ k: 'built_at', v: builtAt }]);
flushChunk();

const version = hash.digest('hex').slice(0, 12);
writeFileSync(`${OUT}/manifest.json`, JSON.stringify({ version, builtAt, counts, chunks }, null, 1));
console.log(`${OUT}: ${chunks.length} chunks, version ${version}`, counts);

// English Wikipedia article → catalog title, for scripts/trending.mjs (which ranks titles by recent pageviews).
const wiki = {};
for (const r of db.prepare("SELECT id, enwiki FROM titles WHERE enwiki IS NOT NULL AND enwiki != '' ORDER BY popularity DESC").iterate()) {
  const k = r.enwiki.replace(/_/g, ' ');
  if (!wiki[k]) wiki[k] = r.id;
}
writeFileSync('catalog/enwiki.json', JSON.stringify(wiki));
console.log(`catalog/enwiki.json: ${Object.keys(wiki).length} articles`);
