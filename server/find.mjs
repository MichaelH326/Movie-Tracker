// Many titles looked up at once, for people bringing their history from Letterboxd or IMDb.
// The same as web/api/find.php, which explains it; change both together.
import { norm, lead } from '../web/js/match.js';

export const FIND_MOST = 200;
export const MAX_FIND_BODY = 200_000;

const OWN = 0, OTHER = 1, PART = 2;
const listed = (s) => lead(norm(s)).replace(/ vol (?=\d)/g, ' volume ').replace(/ junior$/, ' jr').replaceAll(' ', '');
function partsOf(title) {
  const p = title.split(/: | [–—-] /);
  return p.length < 2 ? [] : [p.at(-1), p[0], p.length > 2 ? `${p[0]} ${p.at(-1)}` : ''].filter((s) => [...s].length > 3);
}

function meant(rows, year, type) {
  let best = null, least = 9;
  for (const [r, kind] of rows) {
    if (type && r.type !== type) continue;
    const off = !year ? 0 : r.year ? Math.abs(r.year - year) : 9;
    if (off > 1 || (kind === PART && (off || !year))) continue;
    const order = [0, 2, 3][kind] + (off ? (kind === OWN ? 1 : 2) : 0);
    if (order < least) { least = order; best = r.id; }
  }
  return best;
}

/** The handler for POST /api/match. `toMedia` shapes a row for the app. */
export function openFind(db, toMedia) {
  return (body) => {
    let asked;
    try { asked = JSON.parse(body)?.titles; } catch { /* answered below */ }
    if (!Array.isArray(asked) || !asked.length || asked.length > FIND_MOST) return [400, { error: 'bad' }];
    const want = asked.map((t) => ({
      name: listed(typeof t?.title === 'string' ? t.title.slice(0, 300) : ''), start: listed(typeof t?.title === 'string' ? t.title.slice(0, 300).split(': ')[0] : ''), year: Math.trunc(Number(t?.year)) || 0,
      type: ['movie', 'tv'].includes(t?.type) ? t.type : '', imdb: /^tt\d{1,12}$/.test(t?.imdb) ? t.imdb : '',
    }));
    const byImdb = db.prepare('SELECT id FROM titles WHERE imdb_id = ? ORDER BY popularity DESC LIMIT 1');
    const found = want.map((w) => (w.imdb && byImdb.get(w.imdb)?.id) || null);
    const names = new Map(want.filter((w, i) => w.name && !found[i]).flatMap((w) => [[w.name, []], [w.start, []]]));
    if (names.size) {
      const sql = "SELECT id, type, title, original_title, year, json_extract(extra, '$.altTitles') AS also FROM titles ORDER BY popularity DESC";
      for (const { also, ...r } of db.prepare(sql).iterate()) {
        const called = new Map([...partsOf(r.title).map((n) => [listed(n), PART]), ...JSON.parse(also || '[]').map((n) => [listed(n), OTHER]),
          ...[r.title, r.original_title].map((n) => [listed(n), OWN])]);
        for (const [n, kind] of called) names.get(n)?.push([r, kind]);
      }
    }
    const find = (w) => meant(names.get(w.name), w.year, w.type)
      ?? (w.year && w.start !== w.name ? meant(names.get(w.start).filter(([r, kind]) => kind === OWN && r.year === w.year), w.year, w.type) : null);
    const row = db.prepare('SELECT * FROM titles WHERE id = ?');
    return [200, { items: want.map((w, i) => {
      const id = found[i] || (w.name && find(w));
      return id ? toMedia(row.get(id)) : null;
    }) }];
  };
}
