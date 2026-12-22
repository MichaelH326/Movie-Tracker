// The synced copies of people's libraries (web/js/sync.js) for the Node server: the same requests and answers as
// web/api/sync.php, where they're described. Kept in its own file (data/sync.db, or KINORA_SYNC_DB), apart from the
// catalog, which is rebuilt.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { accountId } from './account.mjs';

const MAX = 3 * 1024 * 1024;
export const MAX_BODY = 2 * MAX; // the library is a string inside JSON, so its quotes are escaped

export function openSync(path = process.env.KINORA_SYNC_DB || 'data/sync.db', whoIs = accountId) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS sync_libraries (id TEXT PRIMARY KEY, line TEXT NOT NULL, n INTEGER NOT NULL, data BLOB,
    created TEXT NOT NULL, updated TEXT NOT NULL)`);

  /** body: the request as text. Returns [status, answer]. */
  return async function handle(body) {
    let q;
    try { q = JSON.parse(body); } catch { return [400, { error: 'bad' }]; }
    const account = typeof q?.token === 'string';
    let name;
    if (account) {
      let uid;
      try { uid = await whoIs(q.token); } catch { return [503, { error: 'keys' }]; }
      if (!uid) return [401, { error: 'token' }];
      name = `kinora-account:${uid}`;
    } else {
      if (typeof q?.code !== 'string' || !/^[0-9A-HJKMNP-TV-Z]{20}$/.test(q.code)) return [400, { error: 'bad' }];
      name = `kinora-sync:${q.code}`;
    }
    const id = createHash('sha256').update(name).digest('hex');
    const now = new Date().toISOString();
    let blob;
    if (q.action === 'create' || q.action === 'push') {
      if (typeof q.data !== 'string' || q.data[0] !== '{') return [400, { error: 'bad' }];
      if (Buffer.byteLength(q.data) > MAX) return [413, { error: 'big' }];
      blob = gzipSync(q.data);
    }

    if (q.action === 'create') {
      const line = randomBytes(4).toString('hex');
      let { changes } = db.prepare('INSERT OR IGNORE INTO sync_libraries (id, line, n, data, created, updated) VALUES (?, ?, 1, ?, ?, ?)').run(id, line, blob, now, now);
      if (!changes && account) ({ changes } = db.prepare('UPDATE sync_libraries SET line = ?, n = 1, data = ?, created = ?, updated = ? WHERE id = ? AND data IS NULL').run(line, blob, now, now, id));
      return changes ? [200, { rev: `${line}.1` }] : [409, { error: 'conflict' }];
    }

    const row = db.prepare('SELECT line, n, data FROM sync_libraries WHERE id = ?').get(id);
    if (!row) return [404, { error: 'unknown' }];
    if (row.data === null && account && !q.rev) return [404, { error: 'unknown' }];
    if (row.data === null) return [410, { error: 'deleted' }];
    const rev = `${row.line}.${row.n}`;

    if (q.action === 'pull') return [200, q.rev === rev ? { rev } : { rev, data: gunzipSync(row.data).toString() }];
    if (q.action === 'push') {
      if (q.rev !== rev) return [409, { error: 'conflict' }];
      const { changes } = db.prepare('UPDATE sync_libraries SET data = ?, n = n + 1, updated = ? WHERE id = ? AND line = ? AND n = ?').run(blob, now, id, row.line, row.n);
      return changes ? [200, { rev: `${row.line}.${row.n + 1}` }] : [409, { error: 'conflict' }];
    }
    if (q.action === 'delete') {
      db.prepare('UPDATE sync_libraries SET data = NULL, n = n + 1, updated = ? WHERE id = ?').run(now, id);
      return [200, { ok: true }];
    }
    return [400, { error: 'bad' }];
  };
}
