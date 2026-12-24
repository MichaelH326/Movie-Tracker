// Puts photos of people into catalog/mysql/, for those who have none. Only the files with people change, and in them only
// the rows that get a photo, so the rest of the catalog stays as it is in the repository's history.
//   node scripts/people-photos.mjs FOUND.json     { "person:name": ["https://…", "credit"], … }; no credit: null
// Then: npm run build:site and a deploy, which loads the new version of the catalog.
//
// How the 28,000 of 2026-12-24 were found, in this order:
//   1. The person's image on Wikidata, for whoever has the same name and is credited on the same film there. Files on
//      Wikimedia Commons only, with their author and license. No graves, plaques, statues or logos.
//   2. TVmaze's photo, if the birthday is the same as on Wikidata, or they worked on the same show.
//   3. The photo in their own article, in one of 15 Wikipedias, if it's under a free license.
//   4. Files on Commons that say they show the person, or are in the person's category. Each one was looked at.
// A few are cut out of a free group photo or stamp whose caption says who is who. Those are ours to serve: web/people/,
// with "people/name.png" as the photo. PNG, because the host shrinks pictures and upload-site.sh allows for that in PNGs.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { BETWEEN, COLUMNS, esc, img, unesc, valuesIn } from './mysql-rows.mjs';

const at = Object.fromEntries(COLUMNS.people.map((c, i) => [c, i]));

/**
 * A photo's credit as a page shows it. "none" was the ingest's note that it had looked. Commons writes "Unknown author"
 * twice, once hidden.
 */
export const credit = (c) => (c === 'none' ? '' : c || '').replace(/^(Unknown author) ?(?=Unknown author)/i, '');

/** The statements of a chunk with the photos in them. Whoever has a photo keeps it. `added` collects the ids that got one. */
export function withPhotos(sql, found, added = []) {
  return sql.split(BETWEEN).map((statement) => {
    if (!statement.startsWith('INSERT IGNORE INTO {P}people (')) return statement;
    return statement.split('\n').map((line) => { // a row a line: line breaks inside a value are escaped
      if (line[0] !== '(') return line;
      const values = valuesIn(line), text = (c) => unesc(line.slice(...values[at[c]]));
      const id = text('id'), got = !text('photo') && Object.hasOwn(found, id) ? found[id] : null;
      if (got) added.push(id);
      else if (credit(text('photo_credit')) === text('photo_credit')) return line;
      const photo = got ? esc(img(got[0])) : line.slice(...values[at.photo]);
      return line.slice(0, values[at.photo][0]) + `${photo},${esc(credit(got ? got[1] : text('photo_credit')) || null)}` + line.slice(values[at.photo_credit][1]);
    }).join('\n');
  }).join(BETWEEN);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const DIR = 'catalog/mysql', SNAPSHOT = 'web/data/snapshot.json';
  const found = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8')), hash = createHash('sha1'), added = [];
  for (const chunk of manifest.chunks) {
    const old = gunzipSync(readFileSync(`${DIR}/${chunk.file}`)).toString(), sql = withPhotos(old, found, added);
    hash.update(sql);
    if (sql === old) continue;
    writeFileSync(`${DIR}/${chunk.file}`, gzipSync(sql, { level: 9 }));
    chunk.bytes = Buffer.byteLength(sql);
  }
  manifest.version = hash.digest('hex').slice(0, 12); // as export-mysql.mjs makes it
  writeFileSync(`${DIR}/manifest.json`, JSON.stringify(manifest, null, 1));

  const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  for (const p of snapshot.people) {
    if (p.photoCredit) p.photoCredit = credit(p.photoCredit) || undefined;
    if (!p.photo && Object.hasOwn(found, p.id)) Object.assign(p, { photo: img(found[p.id][0]), photoCredit: found[p.id][1] || undefined });
  }
  writeFileSync(SNAPSHOT, JSON.stringify(snapshot));
  console.log(`${added.length} of ${Object.keys(found).length} people got a photo; catalog version ${manifest.version}`);
}
