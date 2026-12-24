// Puts photos of people into catalog/mysql/, for those who have none. Only the files with people change, and in them only
// the rows that get a photo, so the rest of the catalog stays as it is in the repository's history.
//   node scripts/people-photos.mjs FOUND.json     { "person:name": ["https://…", "credit"], … }; no credit: null
// Then: npm run build:site and a deploy, which loads the new version of the catalog.
//
//   node scripts/people-photos.mjs FOUND.json --swap     also puts them in place of photos that aren't under a free
//                                                 license, and takes those out where FOUND.json has null for the person
//
// How the 28,000 of 2026-12-24 were found, in this order:
//   1. The person's image on Wikidata, for whoever has the same name and is credited on the same film there. Files on
//      Wikimedia Commons only, with their author and license. No graves, plaques, statues or logos.
//   2. TVmaze's photo, if the birthday is the same as on Wikidata, or they worked on the same show.
//   3. The photo in their own article, in one of 15 Wikipedias, if it's under a free license.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { BETWEEN, COLUMNS, esc, img, unesc, valuesIn } from './mysql-rows.mjs';

const at = Object.fromEntries(COLUMNS.people.map((c, i) => [c, i]));

/** On Commons everything has a free license; on a Wikipedia only what doesn't say it's its copyright holder's. */
export const isFree = (photo, credit) => /^https:\/\/upload\.wikimedia\.org\/wikipedia\//.test(photo) && (/\/wikipedia\/commons\//.test(photo) || !/^© its copyright holder/.test(credit || ''));

/** The photo someone gets: [link, credit], null to have none, or undefined to keep things as they are. */
const newPhoto = (found, id, photo, credit, swap) => (!Object.hasOwn(found, id) || (photo && (!swap || isFree(photo, credit))) ? undefined : found[id]);

/**
 * The statements of a chunk with the photos in them. Whoever has a photo keeps it; with `swap`, only a free one.
 * `added` collects the ids that changed.
 */
export function withPhotos(sql, found, added = [], swap = false) {
  return sql.split(BETWEEN).map((statement) => {
    if (!statement.startsWith('INSERT IGNORE INTO {P}people (')) return statement;
    return statement.split('\n').map((line) => { // a row a line: line breaks inside a value are escaped
      if (line[0] !== '(') return line;
      const values = valuesIn(line), text = (c) => unesc(line.slice(...values[at[c]]));
      const id = text('id'), got = newPhoto(found, id, text('photo'), text('photo_credit'), swap);
      if (got !== undefined) added.push(id);
      else if (text('photo_credit') !== 'none') return line;
      // "none" was the ingest's note that it had looked; a page would show it as the photo's credit.
      const photo = got !== undefined ? esc(got && img(got[0])) : line.slice(...values[at.photo]);
      return line.slice(0, values[at.photo][0]) + `${photo},${esc(got?.[1] || null)}` + line.slice(values[at.photo_credit][1]);
    }).join('\n');
  }).join(BETWEEN);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const DIR = 'catalog/mysql', SNAPSHOT = 'web/data/snapshot.json', swap = process.argv.includes('--swap');
  const found = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8')), hash = createHash('sha1'), added = [];
  for (const chunk of manifest.chunks) {
    const old = gunzipSync(readFileSync(`${DIR}/${chunk.file}`)).toString(), sql = withPhotos(old, found, added, swap);
    hash.update(sql);
    if (sql === old) continue;
    writeFileSync(`${DIR}/${chunk.file}`, gzipSync(sql, { level: 9 }));
    chunk.bytes = Buffer.byteLength(sql);
  }
  manifest.version = hash.digest('hex').slice(0, 12); // as export-mysql.mjs makes it
  writeFileSync(`${DIR}/manifest.json`, JSON.stringify(manifest, null, 1));

  const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  for (const p of snapshot.people) {
    if (p.photoCredit === 'none') delete p.photoCredit;
    const got = newPhoto(found, p.id, p.photo, p.photoCredit, swap);
    if (got !== undefined) Object.assign(p, { photo: got ? img(got[0]) : undefined, photoCredit: got?.[1] || undefined });
  }
  writeFileSync(SNAPSHOT, JSON.stringify(snapshot));
  console.log(`${added.length} of ${Object.keys(found).length} people changed; catalog version ${manifest.version}`);
}
