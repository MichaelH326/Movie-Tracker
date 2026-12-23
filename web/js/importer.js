// Import a watch history from Letterboxd or IMDb exports, matched against the catalog.
//   Letterboxd: the export .zip as downloaded (Settings → Import & Export → Export your data), or its CSVs:
//     watched.csv / diary.csv → Watched (with the date), ratings.csv → Watched + rating (½–5 stars),
//     watchlist.csv → Plan to watch
//   IMDb: ratings.csv → Watched + rating (1–10), watchlist.csv (or any list export) → Plan to watch
// Nothing leaves the browser: files are read locally and only catalog lookups are made.
import { batch, getEntry, saveEntry, getSettings } from './store.js';
import { matchTitles } from './api.js';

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

/** What they wrote, without the markup Letterboxd allows in it. */
const plain = (html) => (html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*/gi, '\n').replace(/<[a-z/][^>]*>/gi, '').trim();

/** Turn one export file into rows of { imdb, title, year, type, status, score, date, marked, notes, favorite, viewing }. */
function rowsFrom(name, text) {
  const base = name.split('/').pop().toLowerCase();
  const data = parseCSV(text);
  if (!data.length) return [];
  const cols = Object.keys(data[0]);
  if (cols.includes('Letterboxd URI')) {
    // Films with a heart. The rest of likes/, and lists/, hold what other people made.
    if (/(^|\/)likes\/films\.csv$/i.test(name)) return data.map((r) => ({ title: r.Name, year: r.Year, type: 'movie', status: 'completed', score: 0, favorite: true }));
    if (/(^|\/)(lists|likes|deleted|orphaned)\//.test(name)) return [];
    if (!/^(watched|diary|ratings|watchlist|reviews)\.csv$/.test(base)) return [];
    const watchlist = base === 'watchlist.csv';
    return data.map((r) => ({
      title: r.Name, year: r.Year, type: 'movie',
      status: watchlist ? 'planning' : 'completed',
      score: r.Rating ? Math.round(Number(r.Rating) * 20) : 0,
      date: r['Watched Date'] || '', marked: watchlist ? '' : r.Date || '', // the diary has the day they saw it, the other files the day they said so
      notes: plain(r.Review), viewing: base === 'diary.csv' ? 1 : 0, again: r.Rewatch === 'Yes',
      said: base === 'ratings.csv' ? '9' : r['Watched Date'] || '0', // the rating it has now, or else the latest in the diary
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
        date: '', marked: rated ? (r['Date Rated'] || '').slice(0, 10) : '',
      };
    }).filter(Boolean);
  }
  return [];
}

const IN_A_DAY = 10; // more than this many marked on one day is someone catching up, not what they watched that day

/** All files' rows as one per title: a rating beats a plain "watched", which beats the watchlist, and the last time they saw it counts. */
export function historyIn(docs) {
  const rank = { completed: 2, planning: 1 }, merged = new Map(), perDay = new Map();
  let used = 0;
  for (const d of docs) {
    const rows = rowsFrom(d.name, d.text);
    if (rows.length) used++;
    for (const r of rows) {
      if (!r.title && !r.imdb) continue;
      const key = r.imdb || `${r.title.toLowerCase()}|${r.year}`;
      const prev = merged.get(key) || { ...r, score: 0, said: '', date: '', marked: '', viewings: 0, again: false };
      merged.set(key, prev);
      if (rank[r.status] > rank[prev.status]) prev.status = r.status;
      if (r.score && (!prev.score || (r.said || '') > prev.said)) { prev.score = r.score; prev.said = r.said || ''; }
      if (r.date > prev.date) prev.date = r.date;
      if (r.marked && (!prev.marked || r.marked < prev.marked)) prev.marked = r.marked;
      if (r.notes && !prev.notes) prev.notes = r.notes;
      prev.favorite ||= Boolean(r.favorite);
      prev.viewings += r.viewing || 0;
      prev.again ||= Boolean(r.again);
    }
  }
  for (const { marked } of merged.values()) if (marked) perDay.set(marked, (perDay.get(marked) || 0) + 1);
  const items = [...merged.values()].map(({ marked, viewings, again, viewing, said, date, ...r }) => ({
    ...r, date: date || (marked && perDay.get(marked) <= IN_A_DAY ? marked : ''), rewatches: Math.max(viewings - 1, again ? 1 : 0),
  }));
  return { items, used };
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
  const { items: all, used } = historyIn(docs);
  if (!used) throw new Error('No Letterboxd or IMDb export found in those files.');

  const showsOn = getSettings().showsEnabled;
  const items = all.filter((r) => showsOn || r.type !== 'tv');
  const skippedShows = all.length - items.length;
  const found = await matchTitles(items, (done) => onProgress(done, items.length));
  // Letterboxd has miniseries among its films: Chernobyl, Band of Brothers.
  const maybeShows = showsOn ? items.map((r, i) => i).filter((i) => found[i] === null && !items[i].imdb) : [];
  if (maybeShows.length) (await matchTitles(maybeShows.map((i) => ({ ...items[i], type: 'tv' })))).forEach((m, n) => { if (m && m.year === Number(items[maybeShows[n]].year)) found[maybeShows[n]] = m; });

  let added = 0, updated = 0, missed = 0;
  const unmatched = [];
  batch(() => {
    items.forEach((r, i) => {
      const media = found[i];
      if (media === undefined) { missed++; return; }
      if (!media) { unmatched.push({ title: r.title, year: r.year }); return; }
      const prev = getEntry(media.id);
      // Never move something you've watched back to "plan to watch"; keep ratings you've given here.
      const status = prev && prev.status !== 'planning' && r.status === 'planning' ? prev.status : r.status;
      const patch = { status };
      if (r.score && !prev?.score) patch.score = r.score;
      if (status === 'completed' && r.date && !prev?.finishedAt) patch.finishedAt = r.date;
      if (status === 'completed' && r.rewatches > (prev?.rewatches || 0)) patch.rewatches = r.rewatches;
      if (r.notes && !prev?.notes) patch.notes = r.notes;
      if (r.favorite && !prev?.favorite) patch.favorite = true;
      if (prev && prev.status === status && Object.keys(patch).length === 1) return; // nothing new
      saveEntry(media, patch, { quiet: true, undated: true }); // a day nobody wrote down stays unknown
      prev ? updated++ : added++;
    });
  });
  return { added, updated, unmatched, missed, skippedShows, total: items.length };
}
