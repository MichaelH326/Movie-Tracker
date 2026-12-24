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

/** A time as the app sends it, "2026-12-31T19:30Z". '' for none, null for anything else. */
const time = (s) => (s === '' ? '' : typeof s === 'string' && /^20\d\d-\d\d-\d\dT\d\d:\d\dZ$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString() === s.replace('Z', ':00.000Z') ? s : null);

export function openPolls(path = process.env.KINORA_POLLS_DB || 'data/polls.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS polls (code TEXT PRIMARY KEY, secret TEXT NOT NULL, name TEXT NOT NULL, is_open INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, starts TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS poll_films (n INTEGER PRIMARY KEY, code TEXT NOT NULL, film TEXT NOT NULL, UNIQUE (code, film));
    CREATE TABLE IF NOT EXISTS poll_votes (n INTEGER PRIMARY KEY, code TEXT NOT NULL, voter TEXT NOT NULL, picks TEXT NOT NULL, UNIQUE (code, voter));`);
  if (!db.prepare('PRAGMA table_info(polls)').all().some((c) => c.name === 'starts')) db.exec("ALTER TABLE polls ADD COLUMN starts TEXT NOT NULL DEFAULT ''"); // from before polls had a time
  const films = (code) => db.prepare('SELECT film FROM poll_films WHERE code = ? ORDER BY n').all(code).map((r) => r.film);

  function read(code, voter = '') {
    const p = db.prepare('SELECT * FROM polls WHERE code = ?').get(code);
    if (!p) return null;
    const votes = db.prepare('SELECT voter, picks FROM poll_votes WHERE code = ?').all(code).map((v) => ({ voter: v.voter, picks: JSON.parse(v.picks) }));
    const list = films(code);
    return { code, name: p.name, starts: p.starts, open: Boolean(p.is_open), films: list,
      counts: list.map((f) => votes.filter((v) => v.picks.includes(f)).length), voters: votes.length, mine: votes.find((v) => v.voter === voter)?.picks ?? null };
  }

  function removeOld() {
    const old = Date.now() - DAYS * 864e5;
    if (!db.prepare('SELECT 1 FROM polls WHERE created < ? LIMIT 1').get(old)) return;
    for (const t of ['poll_votes', 'poll_films']) db.prepare(`DELETE FROM ${t} WHERE code IN (SELECT code FROM polls WHERE created < ?)`).run(old);
    db.prepare('DELETE FROM polls WHERE created < ?').run(old);
  }

  /** body: the request as text. Returns [status, answer]. */
  function handle(body) {
    let q;
    try { q = JSON.parse(body); } catch { /* answered below */ }
    if (!q || typeof q !== 'object') return [400, { error: 'bad' }];
    let voter = q.voter ?? '';
    if (voter !== '' && (typeof voter !== 'string' || !/^[a-z0-9]{16,40}$/.test(voter))) return [400, { error: 'bad' }];
    if (voter) voter = hash('voter', voter);
    removeOld();

    if (q.action === 'create') {
      const name = text(q.name, 60), list = filmList(q.films), starts = time(q.starts ?? '');
      if (!name || starts === null || !list || list.length < 2 || list.length > FILMS) return [400, { error: 'bad' }];
      if (db.prepare('SELECT COUNT(*) AS n FROM polls WHERE created > ?').get(Date.now() - 864e5).n >= MAX_NEW) return [507, { error: 'busy' }];
      const code = Array.from({ length: 8 }, () => LETTERS[randomInt(32)]).join(''), key = randomBytes(16).toString('hex');
      db.prepare('INSERT INTO polls (code, secret, name, created, starts) VALUES (?, ?, ?, ?, ?)').run(code, hash('poll', key), name, Date.now(), starts);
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
      const picks = filmList(q.picks);
      if (!picks) return [400, { error: 'bad' }];
      const known = db.prepare('SELECT 1 FROM poll_votes WHERE code = ? AND voter = ?').get(q.code, voter);
      if (!known && db.prepare('SELECT COUNT(*) AS n FROM poll_votes WHERE code = ?').get(q.code).n >= VOTERS) return [409, { error: 'full' }];
      const there = films(q.code);
      db.prepare('INSERT INTO poll_votes (code, voter, picks) VALUES (?, ?, ?) ON CONFLICT (code, voter) DO UPDATE SET picks = excluded.picks')
        .run(q.code, voter, JSON.stringify(picks.filter((f) => there.includes(f))));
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

  /** The party as a calendar file, or null. The same as poll_calendar() in poll.php. */
  function calendar(code, host) {
    const p = db.prepare('SELECT name, starts, created FROM polls WHERE code = ?').get(code);
    if (!p?.starts) return null;
    const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, ''), start = Date.parse(p.starts);
    const fold = (l) => { // lines hold 75 bytes; longer ones go on after a space
      let out = '', n = 0;
      for (const c of l) { const size = Buffer.byteLength(c); if (n + size > 73) { out += '\r\n '; n = 1; } out += c; n += size; }
      return `${out}\r\n`;
    };
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kinora//Party poll//EN', 'BEGIN:VEVENT', `UID:poll-${code}@${host}`,
      `DTSTAMP:${stamp(p.created)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(start + 3 * 36e5)}`,
      `SUMMARY:${p.name.replace(/[\\,;]/g, '\\$&')}`, `URL:https://${host}/poll/${code}`, 'END:VEVENT', 'END:VCALENDAR'].map(fold).join('');
  }
  return { handle, read, calendar };
}
