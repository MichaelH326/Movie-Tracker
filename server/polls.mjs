// Party polls for the Node server: the same requests and answers as web/api/poll.php, where they're described. Kept in
// data/polls.db (or KINORA_POLLS_DB), apart from the catalog, which is rebuilt.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const FILMS = 20, VOTERS = 50, DAYS = 60, MAX_NEW = 200;
export const MAX_POLL_BODY = 20000;
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const hash = (kind, s) => createHash('sha256').update(`kinora-${kind}:${s}`).digest('hex');
const text = (s, max) => (typeof s === 'string' ? [...s.replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, max).join('') : null);
const filmList = (l) => (Array.isArray(l) && l.every((id) => typeof id === 'string' && /^(movie:Q|tv:tvm)\d{1,12}$/.test(id)) ? [...new Set(l)] : null);

export function openPolls(path = process.env.KINORA_POLLS_DB || 'data/polls.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS polls (code TEXT PRIMARY KEY, secret TEXT NOT NULL, name TEXT NOT NULL, maker TEXT NOT NULL, is_open INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS poll_films (n INTEGER PRIMARY KEY, code TEXT NOT NULL, film TEXT NOT NULL, UNIQUE (code, film));
    CREATE TABLE IF NOT EXISTS poll_votes (n INTEGER PRIMARY KEY, code TEXT NOT NULL, voter TEXT NOT NULL, name TEXT NOT NULL, picks TEXT NOT NULL, UNIQUE (code, voter));`);
  const films = (code) => db.prepare('SELECT film FROM poll_films WHERE code = ? ORDER BY n').all(code).map((r) => r.film);

  function read(code, voter = '') {
    const p = db.prepare('SELECT * FROM polls WHERE code = ?').get(code);
    if (!p) return null;
    return { code, name: p.name, by: p.maker, open: Boolean(p.is_open), films: films(code),
      votes: db.prepare('SELECT * FROM poll_votes WHERE code = ? ORDER BY n').all(code).map((v) => ({ name: v.name, picks: JSON.parse(v.picks), you: v.voter === voter })) };
  }

  /** body: the request as text. Returns [status, answer]. */
  function handle(body) {
    let q;
    try { q = JSON.parse(body); } catch { /* answered below */ }
    if (!q || typeof q !== 'object') return [400, { error: 'bad' }];
    let voter = q.voter ?? '';
    if (voter !== '' && (typeof voter !== 'string' || !/^[a-z0-9]{16,40}$/.test(voter))) return [400, { error: 'bad' }];
    if (voter) voter = hash('voter', voter);

    if (q.action === 'create') {
      const name = text(q.name, 60), by = text(q.by ?? '', 30), list = filmList(q.films);
      if (!name || by === null || !list || list.length < 2 || list.length > FILMS) return [400, { error: 'bad' }];
      const old = Date.now() - DAYS * 864e5;
      for (const t of ['poll_votes', 'poll_films']) db.prepare(`DELETE FROM ${t} WHERE code IN (SELECT code FROM polls WHERE created < ?)`).run(old);
      db.prepare('DELETE FROM polls WHERE created < ?').run(old);
      if (db.prepare('SELECT COUNT(*) AS n FROM polls WHERE created > ?').get(Date.now() - 864e5).n >= MAX_NEW) return [507, { error: 'busy' }];
      const code = Array.from({ length: 8 }, () => LETTERS[randomInt(32)]).join(''), key = randomBytes(16).toString('hex');
      db.prepare('INSERT INTO polls (code, secret, name, maker, created) VALUES (?, ?, ?, ?, ?)').run(code, hash('poll', key), name, by, Date.now());
      for (const f of list) db.prepare('INSERT INTO poll_films (code, film) VALUES (?, ?)').run(code, f);
      return [200, { key, ...read(code, voter) }];
    }

    if (typeof q.code !== 'string' || !/^[0-9A-HJKMNP-TV-Z]{8}$/.test(q.code)) return [404, { error: 'unknown' }];
    const poll = db.prepare('SELECT * FROM polls WHERE code = ?').get(q.code);
    if (!poll) return [404, { error: 'unknown' }];
    if (q.action === 'vote' || q.action === 'add') {
      if (!voter) return [400, { error: 'bad' }];
      if (!poll.is_open) return [409, { error: 'closed' }];
    }
    if (q.action === 'vote') {
      const name = text(q.name, 30), picks = filmList(q.picks);
      if (!name || !picks) return [400, { error: 'bad' }];
      const known = db.prepare('SELECT 1 FROM poll_votes WHERE code = ? AND voter = ?').get(q.code, voter);
      if (!known && db.prepare('SELECT COUNT(*) AS n FROM poll_votes WHERE code = ?').get(q.code).n >= VOTERS) return [409, { error: 'full' }];
      const there = films(q.code);
      db.prepare('INSERT INTO poll_votes (code, voter, name, picks) VALUES (?, ?, ?, ?) ON CONFLICT (code, voter) DO UPDATE SET name = excluded.name, picks = excluded.picks')
        .run(q.code, voter, name, JSON.stringify(picks.filter((f) => there.includes(f))));
    } else if (q.action === 'add') {
      const film = filmList([q.film])?.[0], there = films(q.code);
      if (!film) return [400, { error: 'bad' }];
      if (!there.includes(film)) {
        if (there.length >= FILMS) return [409, { error: 'full' }];
        db.prepare('INSERT INTO poll_films (code, film) VALUES (?, ?)').run(q.code, film);
      }
    } else if (q.action === 'open' || q.action === 'delete') {
      if (typeof q.key !== 'string' || hash('poll', q.key) !== poll.secret) return [403, { error: 'key' }];
      if (q.action === 'delete') {
        for (const t of ['poll_votes', 'poll_films', 'polls']) db.prepare(`DELETE FROM ${t} WHERE code = ?`).run(q.code);
        return [200, { ok: true }];
      }
      db.prepare('UPDATE polls SET is_open = ? WHERE code = ?').run(q.open ? 1 : 0, q.code);
    } else if (q.action !== 'get') return [400, { error: 'bad' }];
    return [200, read(q.code, voter)];
  }
  return { handle, read };
}
