// The other way round from export-mysql.mjs: builds the catalog's SQLite database (data/kinora.db, or KINORA_DB) from
// catalog/mysql/, which is what the repository keeps. After that the steps of scripts/ingest/ can add to it, and
// `npm run export:mysql` writes it back. The source labels of genres aren't in the export, so genres stay as they are.
//   node scripts/import-mysql.mjs
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { openDb, rebuildSearch, setMeta, transaction, DB_PATH } from '../server/db.mjs';
import { PEOPLE_SCHEMA } from '../server/people.mjs';
import { rememberCounted } from './ingest/views.mjs';
import { isNames, savedNames } from './names.mjs';
import { BETWEEN, corrected, unesc, valuesIn } from './mysql-rows.mjs';

if (existsSync(DB_PATH)) throw new Error(`${DB_PATH} is there already; move it away first`);
const db = openDb();
db.exec(PEOPLE_SCHEMA);
const now = new Date().toISOString();
const RENAMED = { chr: 'character' };
const ADDED = { titles: { updated_at: now }, sources: { source_id: '', fetched_at: now } }; // columns the export leaves out and SQLite needs
const has = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));

const { chunks, builtAt, counts } = JSON.parse(readFileSync('catalog/mysql/manifest.json', 'utf8'));
const others = savedNames(); // the names each title also goes by: those in its row, and the ones names.mjs adds
for (const { file } of chunks.filter((c) => !isNames(c.file))) {
  const sql = gunzipSync(readFileSync(`catalog/mysql/${file}`)).toString();
  transaction(db, () => {
    for (const statement of sql.trimEnd().split(BETWEEN)) {
      const [head, ...rows] = statement.split('\n');
      const [, table, list] = head.match(/^INSERT IGNORE INTO \{P\}(\w+) \(([^)]*)\) VALUES$/);
      if (table === 'meta') continue;
      const known = has(table), extra = ADDED[table] || {};
      const cols = list.split(', ').map((c) => RENAMED[c] || c);
      const kept = cols.map((c, i) => [c, i]).filter(([c]) => known.has(c));
      const names = [...kept.map(([c]) => c), ...Object.keys(extra)];
      const insert = db.prepare(`INSERT OR IGNORE INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`);
      for (const row of rows) {
        const values = valuesIn(row).map(([from, to]) => { const v = row.slice(from, to); return v === 'NULL' ? null : v[0] === "'" ? unesc(v) : Number(v); });
        if (table === 'titles') {
          const id = values[cols.indexOf('id')], has = values[cols.indexOf('search_text')].split('|').slice(1).map((n) => n.trim());
          if (has.length) others[id] = [...has, ...(others[id] || [])];
        }
        insert.run(...kept.map(([, i]) => values[i]), ...Object.values(extra));
      }
    }
  });
}
const right = db.prepare('UPDATE titles SET title = ?, original_title = ?, extra = ? WHERE id = ?');
transaction(db, () => {
  for (const r of db.prepare("SELECT id, title, original_title, extra FROM titles").all()) {
    const now = corrected(r);
    if (others[r.id]) now.extra = JSON.stringify({ ...JSON.parse(now.extra || '{}'), altTitles: others[r.id] });
    if (now.title !== r.title || now.extra !== r.extra) right.run(now.title, now.original_title, now.extra, r.id);
  }
});
setMeta(db, 'built_at', builtAt);
rememberCounted(db); // the popularity in the files
rebuildSearch(db);
for (const [table, n] of Object.entries(counts)) {
  if (table !== 'meta') console.log(`${table}: ${db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n} of ${n}`);
}
