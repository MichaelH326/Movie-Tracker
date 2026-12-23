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
import { PEOPLE_SCHEMA } from '../server/people.mjs';
import { COLUMNS, rowsOf, inserts } from './mysql-rows.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
const outArg = args.indexOf('--out');
const OUT = outArg >= 0 ? args[outArg + 1] : 'catalog/mysql';
const CHUNK_BYTES = opt('chunk-mb', 4) * 1024 * 1024; // raw SQL per chunk (about 1 MB gzipped)

const db = openDb();
db.exec(PEOPLE_SCHEMA);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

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
  counts[name] = 0;
  const counted = (function* () { for (const r of rows) { counts[name]++; yield r; } })();
  for (const statement of inserts(name, cols, counted)) {
    buf.push(statement);
    bufBytes += statement.length;
    if (bufBytes >= CHUNK_BYTES) flushChunk();
  }
}

for (const [name, cols] of Object.entries(COLUMNS)) table(name, cols, rowsOf(db, name));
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

// The shows still being made, the best known first: scripts/fresh.mjs looks for news about them.
const making = db.prepare("SELECT tvmaze_id FROM titles WHERE type = 'tv' AND tvmaze_id IS NOT NULL AND IFNULL(status, '') != 'Ended' ORDER BY popularity DESC").all().map((r) => r.tvmaze_id);
writeFileSync('catalog/shows.json', JSON.stringify(making));
console.log(`catalog/shows.json: ${making.length} shows`);
