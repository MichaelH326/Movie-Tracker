// More names for the titles in catalog/mysql/, for search: "Унесённые призраками" and "Il viaggio di Chihiro" are Spirited
// Away. Asks Wikidata for all of them (about five minutes) and keeps those the catalog doesn't have yet in
// catalog/names.json: id → [name, …]. Then it writes catalog/mysql/names-*.sql.gz, the last chunks of an install, which add
// them to search_text and put wrong titles right (titles.mjs). The other chunks stay as they are. A full export
// (export-mysql.mjs) has it all in the rows themselves.
//   node scripts/names.mjs           ask again
//   node scripts/names.mjs --chunk   only write the chunk, after catalog/titles.json or another chunk changed
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { BETWEEN, COLUMNS, TITLES, corrected, esc, norm, unesc, valuesIn } from './mysql-rows.mjs';
import { titleStatements } from './titles.mjs';
import { aliasesOf, articleName, namesFrom } from './ingest/aliases.mjs';
import { chunk, log } from './ingest/http.mjs';

export const isNames = (file) => /^names-\d+\.sql\.gz$/.test(file);
const DIR = 'catalog/mysql', FOUND = 'catalog/names.json';
export const savedNames = () => JSON.parse(readFileSync(FOUND, 'utf8'));
const at = Object.fromEntries(COLUMNS.titles.map((c, i) => [c, i]));

/** The titles in one chunk, with the other names (as search has them) they come with. */
export function titlesIn(sql) {
  const out = [];
  for (const statement of sql.split(BETWEEN)) {
    if (!statement.startsWith('INSERT IGNORE INTO {P}titles (')) continue;
    for (const line of statement.split('\n')) {
      if (line[0] !== '(') continue;
      const values = valuesIn(line), get = (c) => unesc(line.slice(...values[at[c]]));
      const r = corrected({ id: get('id'), title: get('title'), original_title: get('original_title') || null });
      out.push({ id: r.id, title: r.title, original: r.original_title, qid: get('wikidata_id'), enwiki: get('enwiki'), has: get('search_text').split('|').slice(1).map((n) => n.trim()) });
    }
  }
  return out;
}

/** Adds names to rows that are there already, many to a statement. Running it again changes nothing. */
export function nameStatements(names, bytes = 256 * 1024) {
  const out = [];
  let rows = [], size = 0;
  const flush = () => {
    // A row that isn't there can't come from this: the install checks the number of titles at the end.
    if (rows.length) out.push(`INSERT INTO {P}titles (id, type, title, genres, search_text) VALUES\n${rows.join(',\n')}\nON DUPLICATE KEY UPDATE search_text = IF(LOCATE(VALUES(search_text), search_text) > 0, search_text, CONCAT(search_text, VALUES(search_text)))`);
    rows = []; size = 0;
  };
  for (const [id, list] of Object.entries(names)) {
    const row = `(${esc(id)},'','','',${esc(list.map((n) => `|${norm(n)}`).join(''))})`;
    if (size + row.length > bytes) flush();
    rows.push(row); size += row.length;
  }
  flush();
  return out;
}

async function collect(titles) {
  const names = {}, plain = (s) => norm(s).replaceAll(' ', '');
  const add = (t, found) => {
    const has = new Set([...t.has, TITLES[t.id]?.also || ''].map(plain));
    const more = aliasesOf(t.title, t.original, found).filter((n) => !has.has(plain(n)));
    if (more.length) names[t.id] = more;
  };
  for (const t of titles) if (!t.qid) add(t, articleName(t.enwiki));
  const parts = chunk(titles.filter((t) => t.qid), 250);
  for (const [i, part] of parts.entries()) {
    const found = await namesFrom(part.map((t) => t.qid));
    for (const t of part) add(t, [...articleName(t.enwiki), ...(found.get(t.qid) || [])]);
    if (i % 20 === 19) log(`names: ${i + 1} of ${parts.length} parts`);
  }
  return names;
}

/** Statements in files of a few MB, each of which is one request to the live host. */
function parts(statements, bytes = 3 * 1024 * 1024) {
  const out = [[]];
  let size = 0;
  for (const s of statements) {
    if (size + Buffer.byteLength(s) > bytes) { out.push([]); size = 0; }
    out.at(-1).push(s); size += Buffer.byteLength(s);
  }
  return out;
}

async function run(ask) {
  const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8'));
  const chunks = manifest.chunks.filter((c) => !isNames(c.file));
  const texts = chunks.map((c) => gunzipSync(readFileSync(`${DIR}/${c.file}`)).toString());
  let names;
  if (!ask) names = savedNames();
  else {
    names = await collect(texts.flatMap(titlesIn));
    writeFileSync(FOUND, `{\n${Object.entries(names).map(([id, list]) => `${JSON.stringify(id)}: ${JSON.stringify(list)}`).join(',\n')}\n}\n`);
  }
  const statements = [...texts.flatMap((sql) => titleStatements(sql)), ...nameStatements(names)];
  for (const f of readdirSync(DIR)) if (isNames(f)) rmSync(`${DIR}/${f}`);
  const hash = createHash('sha1');
  for (const text of texts) hash.update(text);
  const added = parts(statements).map((part, i) => {
    const file = `names-${i + 1}.sql.gz`, sql = part.join(BETWEEN) + '\n';
    writeFileSync(`${DIR}/${file}`, gzipSync(sql, { level: 9 }));
    hash.update(sql);
    return { file, statements: part.length, bytes: Buffer.byteLength(sql) };
  });
  Object.assign(manifest, { version: hash.digest('hex').slice(0, 12), chunks: [...chunks, ...added] });
  writeFileSync(`${DIR}/manifest.json`, JSON.stringify(manifest, null, 1));
  log(`${Object.values(names).flat().length} names for ${Object.keys(names).length} titles; the catalog is now version ${manifest.version}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(!process.argv.includes('--chunk'));
