// Fills in missing summaries in catalog/mysql/ itself, from Wikipedia (CC BY-SA 4.0), without the SQLite database the
// catalog was built from. Asks for the best known titles first and keeps the answers in data/summaries.json, so it can
// be stopped and run again. Everything else in the files stays byte for byte as it was.
//   node scripts/fill-summaries.mjs [--limit N]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { COLUMNS, esc, inserts, trim } from './mysql-rows.mjs';
import { summariesOf } from './ingest/wikipedia.mjs';
import { chunk, log } from './ingest/http.mjs';

const DIR = 'catalog/mysql', ANSWERS = 'data/summaries.json', BETWEEN = '\n--;;\n';
const at = Object.fromEntries(COLUMNS.titles.map((c, i) => [c, i]));

/** Where each value of a row "(…)" starts and ends. Quotes inside are escaped with a backslash (mysql-rows.mjs). */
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
const unescape = (v) => (v === 'NULL' ? '' : v.slice(1, -1).replace(/\\(.)/g, (_, c) => ({ n: '\n', r: '\r', 0: '\0', Z: '\x1a' })[c] ?? c));

/** Calls see({ id, enwiki, overview }) for every title in a chunk. What it returns becomes the title's summary. */
export function eachTitle(sql, see) {
  return sql.split(BETWEEN).map((statement) => {
    if (!statement.startsWith('INSERT IGNORE INTO {P}titles (')) return statement;
    return statement.split('\n').map((line) => { // a row a line: line breaks inside a value are escaped
      if (line[0] !== '(') return line;
      const values = valuesIn(line), get = (c) => unescape(line.slice(...values[at[c]]));
      const text = see({ id: get('id'), enwiki: get('enwiki'), overview: get('overview') });
      if (!text) return line;
      const [from, to] = values[at.overview];
      return line.slice(0, from) + esc(trim(text, 2000)) + line.slice(to);
    }).join('\n');
  }).join(BETWEEN);
}

async function run(limit) {
  const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8'));
  const chunks = manifest.chunks.map((c) => gunzipSync(readFileSync(`${DIR}/${c.file}`)).toString());
  const answers = existsSync(ANSWERS) ? JSON.parse(readFileSync(ANSWERS, 'utf8')) : {};
  const missing = [];
  for (const sql of chunks) eachTitle(sql, (t) => { if (!t.overview && t.enwiki && !(t.id in answers)) missing.push(t); });
  log(`${missing.length} titles without a summary to ask about`);

  const parts = chunk(missing.slice(0, limit), 20);
  for (const [i, part] of parts.entries()) {
    try {
      const found = await summariesOf(part.map((t) => t.enwiki));
      for (const t of part) answers[t.id] = found.get(t.enwiki);
    } catch (err) { log(`  skipped ${part.length} titles (${err.message.slice(0, 60)}); run this again for them`); }
    if (i % 50 === 49 || i === parts.length - 1) { writeFileSync(ANSWERS, JSON.stringify(answers)); log(`${(i + 1) * 20}/${missing.length}`); }
  }

  const filled = [];
  const done = chunks.map((sql) => eachTitle(sql, (t) => {
    if (t.overview || !answers[t.id]) return '';
    filled.push({ title_id: t.id, source: 'wikipedia', url: answers[t.id].url });
    return answers[t.id].overview;
  }));
  // Each summary is credited to its article, unless the article was already named as a source.
  const credited = new Set(done.flatMap((sql) => [...sql.matchAll(/^\('([^']+)','wikipedia',/gm)].map((m) => m[1])));
  const credits = filled.filter((r) => !credited.has(r.title_id));
  if (credits.length) done[done.length - 1] = [done.at(-1).trimEnd(), ...inserts('sources', COLUMNS.sources, credits)].join(BETWEEN) + '\n';

  const hash = createHash('sha1');
  manifest.chunks.forEach((c, i) => {
    hash.update(done[i]);
    if (done[i] !== chunks[i]) writeFileSync(`${DIR}/${c.file}`, gzipSync(done[i], { level: 9 }));
    Object.assign(c, { statements: done[i].split(BETWEEN).length, bytes: Buffer.byteLength(done[i]) });
  });
  manifest.counts.sources += credits.length;
  manifest.version = hash.digest('hex').slice(0, 12);
  writeFileSync(`${DIR}/manifest.json`, JSON.stringify(manifest, null, 1));
  log(`${filled.length} summaries added; the catalog is now version ${manifest.version}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--limit');
  await run(i > 0 ? Number(process.argv[i + 1]) : Infinity);
}
