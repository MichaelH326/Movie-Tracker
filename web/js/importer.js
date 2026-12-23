// Import a watch history from Letterboxd or IMDb exports, matched against the catalog.
//   Letterboxd: the export .zip as downloaded (Settings → Import & Export → Export your data), or its CSVs:
//     watched.csv / diary.csv → Watched (with the date), ratings.csv → Watched + rating (½–5 stars),
//     watchlist.csv → Plan to watch
//   IMDb: ratings.csv → Watched + rating (1–10), watchlist.csv (or any list export) → Plan to watch
// Nothing leaves the browser: files are read locally and only catalog lookups are made.
import { batch, getEntry, saveEntry, getSettings } from './store.js';
import { matchTitle } from './api.js';

const MISSED = Symbol('no answer');

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCSV(text) {
  const rows = []; let row = [], field = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head = [], ...body] = rows.filter((r) => r.some((x) => x.trim()));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

/** The .csv files inside a .zip (stored or deflated), using the browser's own decompressor. */
async function unzip(buf) {
  const v = new DataView(buf); const out = [];
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a zip file');
  let p = v.getUint32(eocd + 16, true);
  const count = v.getUint16(eocd + 10, true);
  for (let n = 0; n < count; n++) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!/\.csv$/i.test(name)) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = new Uint8Array(buf, start, size);
    let text;
    if (method === 0) text = new TextDecoder().decode(data);
    else if (method === 8) text = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    else continue;
    out.push({ name, text });
  }
  return out;
}

/** Turn one export file into rows of { imdb, title, year, type, status, score, date }. */
function rowsFrom(name, text) {
  const base = name.split('/').pop().toLowerCase();
  const data = parseCSV(text);
  if (!data.length) return [];
  const cols = Object.keys(data[0]);
  if (cols.includes('Letterboxd URI')) {
    // Only the top-level files: lists/ and likes/ folders hold other people's picks and favourites.
    if (/(^|\/)(lists|likes|deleted|orphaned)\//.test(name)) return [];
    if (!/^(watched|diary|ratings|watchlist|reviews)\.csv$/.test(base)) return [];
    const watchlist = base === 'watchlist.csv';
    return data.map((r) => ({
      title: r.Name, year: r.Year, type: 'movie',
      status: watchlist ? 'planning' : 'completed',
      score: r.Rating ? Math.round(Number(r.Rating) * 20) : 0,
      date: r['Watched Date'] || (watchlist ? '' : r.Date) || '',
    }));
  }
  if (cols.includes('Const')) {
    const rated = cols.includes('Your Rating');
    return data.map((r) => {
      const kind = (r['Title Type'] || '').toLowerCase();
      if (/episode|video game|podcast/.test(kind)) return null;
      return {
        imdb: r.Const, title: r.Title, year: r.Year, type: /tv ?(series|mini)/.test(kind) ? 'tv' : 'movie',
        status: rated ? 'completed' : 'planning', score: rated ? Math.round(Number(r['Your Rating']) * 10) : 0,
        date: rated ? (r['Date Rated'] || '').slice(0, 10) : '',
      };
    }).filter(Boolean);
  }
  return [];
}

/**
 * Read the chosen files and add what matches. onProgress(done, total) is called while matching.
 * Returns { added, updated, skippedShows, unmatched: [{ title, year }], missed, total }. `missed` titles couldn't be looked
 * up, because the catalog didn't answer; importing the same files again fills them in and changes nothing else.
 */
export async function importHistory(files, onProgress = () => {}) {
  const docs = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) docs.push(...await unzip(await f.arrayBuffer()));
    else docs.push({ name: f.name, text: await f.text() });
  }
  // One row per title: a rating beats a plain "watched", which beats the watchlist; the latest date wins.
  const rank = { completed: 2, planning: 1 };
  const merged = new Map();
  let used = 0;
  for (const d of docs) {
    const rows = rowsFrom(d.name, d.text);
    if (rows.length) used++;
    for (const r of rows) {
      if (!r.title && !r.imdb) continue;
      const key = r.imdb || `${r.title.toLowerCase()}|${r.year}`;
      const prev = merged.get(key);
      if (!prev) { merged.set(key, { ...r }); continue; }
      if (rank[r.status] > rank[prev.status]) prev.status = r.status;
      if (r.score && !prev.score) prev.score = r.score;
      if (r.date > (prev.date || '')) prev.date = r.date;
    }
  }
  if (!used) throw new Error('No Letterboxd or IMDb export found in those files.');

  const showsOn = getSettings().showsEnabled;
  const items = [...merged.values()].filter((r) => showsOn || r.type !== 'tv');
  const skippedShows = merged.size - items.length;
  const found = new Array(items.length);
  let next = 0, done = 0;
  // A few lookups at a time: instant on the bundled catalog, polite to a catalog server.
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < items.length) {
      const i = next++;
      found[i] = await matchTitle(items[i]).catch(() => MISSED);
      onProgress(++done, items.length);
    }
  }));

  let added = 0, updated = 0, missed = 0;
  const unmatched = [];
  batch(() => {
    items.forEach((r, i) => {
      const media = found[i];
      if (media === MISSED) { missed++; return; }
      if (!media) { unmatched.push({ title: r.title, year: r.year }); return; }
      const prev = getEntry(media.id);
      // Never move something you've watched back to "plan to watch"; keep ratings you've given here.
      const status = prev && prev.status !== 'planning' && r.status === 'planning' ? prev.status : r.status;
      const patch = { status };
      if (r.score && !prev?.score) patch.score = r.score;
      if (status === 'completed' && r.date && !prev?.finishedAt) patch.finishedAt = r.date;
      if (prev && prev.status === patch.status && (!patch.score || patch.score === prev.score) && !patch.finishedAt) return;
      saveEntry(media, patch, { quiet: true });
      prev ? updated++ : added++;
    });
  });
  return { added, updated, unmatched, missed, skippedShows, total: items.length };
}
