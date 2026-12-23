// Many titles looked up at once, for people bringing their history from Letterboxd or IMDb.
// The same as web/api/find.php, which explains it; change both together.
import { norm, lead } from '../web/js/match.js';

export const FIND_MOST = 200;
export const MAX_FIND_BODY = 200_000;

function meant(rows, year, type) {
  let near = null;
  for (const r of rows) {
    if (type && r.type !== type) continue;
    if (!year || r.year === year) return r.id;
    if (r.year && Math.abs(r.year - year) === 1) near ??= r.id;
  }
  return near;
}

/** The handler for POST /api/match. `toMedia` shapes a row for the app. */
export function openFind(db, toMedia) {
  const nameOf = (s) => lead(norm(s));
  return (body) => {
    let asked;
    try { asked = JSON.parse(body)?.titles; } catch { /* answered below */ }
    if (!Array.isArray(asked) || !asked.length || asked.length > FIND_MOST) return [400, { error: 'bad' }];
    const want = asked.map((t) => ({
      name: nameOf(typeof t?.title === 'string' ? t.title.slice(0, 300) : ''), year: Math.trunc(Number(t?.year)) || 0,
      type: ['movie', 'tv'].includes(t?.type) ? t.type : '', imdb: /^tt\d{1,12}$/.test(t?.imdb) ? t.imdb : '',
    }));
    const byImdb = db.prepare('SELECT id FROM titles WHERE imdb_id = ? ORDER BY popularity DESC LIMIT 1');
    const found = want.map((w) => (w.imdb && byImdb.get(w.imdb)?.id) || null);
    const names = new Map(want.filter((w, i) => w.name && !found[i]).map((w) => [w.name, []]));
    if (names.size) {
      for (const r of db.prepare('SELECT id, type, title, original_title, year FROM titles ORDER BY popularity DESC').iterate()) {
        for (const n of new Set([nameOf(r.title), nameOf(r.original_title)])) names.get(n)?.push(r);
      }
    }
    const row = db.prepare('SELECT * FROM titles WHERE id = ?');
    return [200, { items: want.map((w, i) => {
      const id = found[i] || (w.name && meant(names.get(w.name), w.year, w.type));
      return id ? toMedia(row.get(id)) : null;
    }) }];
  };
}
