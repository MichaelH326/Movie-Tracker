// What videos on the web are, as people using the browser extension have confirmed, for the Node server: the same requests
// and answers as web/api/watched.php, where they're described. Kept in data/watched.db (or KINORA_WATCHED_DB).
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const PEOPLE = 3, AGREE = 0.75, SAME_LENGTH = 0.03, DAYS = 400, MOST = 200, MAX_NEW = 3000;
export const MAX_WATCHED_BODY = 2000;
const hash = (s) => createHash('sha256').update(s).digest('hex');
const whole = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

/** The value most people gave, if that's nearly all of them. votes: [[value, person]]. */
function most(votes) {
  const people = new Map();
  for (const [value, person] of votes) people.set(value, (people.get(value) || new Set()).add(person));
  const [value, who] = [...people].sort((a, b) => b[1].size - a[1].size)[0] || [null, new Set()];
  return who.size >= AGREE * [...people.values()].reduce((n, x) => n + x.size, 0) ? { value, n: who.size } : { value: null, n: 0 };
}

export function openWatched(path = process.env.KINORA_WATCHED_DB || 'data/watched.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS watched (video TEXT NOT NULL, viewer TEXT NOT NULL, net TEXT NOT NULL, title TEXT NOT NULL, s INTEGER NOT NULL, e INTEGER NOT NULL,
      len INTEGER NOT NULL, day INTEGER NOT NULL, PRIMARY KEY (video, viewer));
    CREATE INDEX IF NOT EXISTS watched_day ON watched (day);
    CREATE TABLE IF NOT EXISTS watched_salt (salt TEXT NOT NULL)`);
  if (!db.prepare('SELECT 1 FROM watched_salt').get()) db.prepare('INSERT INTO watched_salt VALUES (?)').run(randomBytes(16).toString('hex'));
  const { salt } = db.prepare('SELECT salt FROM watched_salt').get();

  /** body: the request as text. ip: whose. Returns [status, answer]. */
  return function handle(body, ip = '') {
    let q;
    try { q = JSON.parse(body); } catch { /* answered below */ }
    const bad = [400, { error: 'bad' }];
    if (!q || typeof q !== 'object' || typeof q.video !== 'string' || !/^[0-9a-f]{64}$/.test(q.video)) return bad;
    const today = Math.floor(Date.now() / 864e5);

    if (q.action === 'look') {
      if (!whole(q.of, 86400)) return bad;
      const rows = db.prepare('SELECT * FROM watched WHERE video = ? AND day > ?').all(q.video, today - DAYS).filter((r) => Math.abs(r.len - q.of) <= Math.max(r.len, q.of) * SAME_LENGTH);
      const title = most(rows.map((r) => [r.title, r.net]));
      if (title.n < PEOPLE) return [200, { title: null }];
      const at = most(rows.filter((r) => r.title === title.value).map((r) => [`${r.s} ${r.e}`, r.net]));
      const [s, e] = at.n >= PEOPLE ? at.value.split(' ').map(Number) : [0, 0]; // one address for every episode: only the show is sure
      return [200, { title: title.value, s, e }];
    }

    if (typeof q.viewer !== 'string' || !/^[a-z0-9]{16,40}$/.test(q.viewer)) return bad;
    const viewer = hash(`kinora-viewer:${q.video}:${q.viewer}`);
    if (q.action === 'withdraw') {
      db.prepare('DELETE FROM watched WHERE video = ? AND viewer = ?').run(q.video, viewer);
      return [200, { ok: true }];
    }
    if (q.action !== 'confirm' || typeof q.title !== 'string' || !/^(movie:Q|tv:tvm)\d{1,12}$/.test(q.title) || !whole(q.of, 86400) || q.of < 600 || !whole(q.s, 999) || !whole(q.e, 9999)) return bad;
    db.prepare('DELETE FROM watched WHERE day <= ?').run(today - DAYS);
    const known = db.prepare('SELECT 1 FROM watched WHERE video = ? AND viewer = ?').get(q.video, viewer);
    if (!known && (db.prepare('SELECT COUNT(*) AS n FROM watched WHERE video = ?').get(q.video).n >= MOST || db.prepare('SELECT COUNT(*) AS n FROM watched WHERE day = ?').get(today).n >= MAX_NEW)) return [507, { error: 'busy' }];
    db.prepare(`INSERT INTO watched (video, viewer, net, title, s, e, len, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (video, viewer) DO UPDATE SET net = excluded.net, title = excluded.title, s = excluded.s, e = excluded.e, len = excluded.len, day = excluded.day`)
      .run(q.video, viewer, hash(`${salt}:${q.video}:${network(ip)}`).slice(0, 16), q.title, q.s, q.e, q.of, today);
    return [200, { ok: true }];
  };
}

/** One home counts once: an IPv6 address changes within its first four groups' worth. */
const network = (ip) => {
  const v4 = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!v4.includes(':')) return v4;
  const [head, tail] = v4.split('::').map((x) => (x ? x.split(':') : []));
  const all = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return all.slice(0, 4).map((x) => parseInt(x, 16) || 0).join(':');
};
