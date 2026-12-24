// The daily backup of people's libraries (scripts/backup.mjs): the encrypted file, what is kept, and restoring.
// With KINORA_BACKUP_URL and KINORA_DB_PASSWORD it also runs against the PHP API (README, "Backups"; the database is emptied!).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { lock, unlock, save, restore, openShelf, readLibraries, putBack } from '../scripts/backup.mjs';

const quiet = () => {};
const id = (n) => createHash('sha256').update(String(n)).digest('hex');
const row = (n, patch = {}) => ({ id: id(n), data: gzipSync(JSON.stringify({ v: 1, entries: { [`movie:Q${n}`]: { notes: `Secret ${n} é🎬` } } })).toString('base64'),
  created: '2026-12-01 10:00:00', updated: '2026-12-02 10:00:00', account: 1, ...patch });
const byId = (rows) => rows.toSorted((a, b) => (a.id < b.id ? -1 : 1));
/** A site with these libraries, three to an answer. */
const site = (rows) => async ({ after }) => {
  const some = byId(rows).filter((r) => r.id > after).slice(0, 3);
  return { total: rows.length, rows: some, next: some.at(-1)?.id ?? null };
};

/** As much of GitHub as the backups use. */
async function github(t) {
  const state = { release: null, assets: [], n: 0 };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks), url = new URL(req.url, 'http://x'), base = `http://localhost:${server.address().port}`;
    const json = (v, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    const page1 = (list) => (url.searchParams.get('page') > 1 ? [] : list);
    const asset = state.assets.find((a) => url.pathname === `/asset/${a.id}`);
    if (req.headers.authorization !== 'Bearer t') return json({}, 401);
    if (url.pathname === '/repos/o/r/releases' && req.method === 'GET') return json(page1(state.release ? [state.release] : []));
    if (url.pathname === '/repos/o/r/releases') { state.release = { id: 1, upload_url: `${base}/upload{?name,label}`, ...JSON.parse(body) }; return json(state.release, 201); }
    if (url.pathname === '/repos/o/r/releases/1/assets') return json(page1(state.assets.map(({ body: _, ...a }) => a)));
    if (url.pathname === '/upload') {
      const a = { id: ++state.n, url: `${base}/asset/${state.n}`, state: 'uploaded', name: url.searchParams.get('name'), label: url.searchParams.get('label'), body };
      state.assets.push(a);
      return json(a, 201);
    }
    if (asset && req.method === 'DELETE') { state.assets = state.assets.filter((a) => a !== asset); res.writeHead(204); return res.end(); }
    if (asset) return res.end(state.spoil ? asset.body.subarray(0, -1) : asset.body);
    json({}, 404);
  });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  return { state, shelf: openShelf({ repo: 'o/r', token: 't', api: `http://localhost:${server.address().port}` }) };
}
const older = (state, days, label) => state.assets.push({ id: ++state.n, url: '', state: 'uploaded', label, body: Buffer.alloc(0),
  name: `libraries-${new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')}.kinora` });
const withUrls = (state, shelf) => state.assets.forEach((a) => { a.url ||= state.release.upload_url.replace(/upload.*/, `asset/${a.id}`); }) || shelf;

test('a backup opens only with its password, whole', () => {
  const backup = { v: 1, taken: 'x', rows: [row(1)] };
  const file = lock(backup, 'right');
  assert.deepEqual(unlock(file, ['', 'wrong', 'right']), backup);
  assert.ok(!file.includes('movie') && !file.includes(id(1)));
  assert.throws(() => unlock(file, ['wrong']), /None of the passwords/);
  assert.throws(() => unlock(file.subarray(0, -1), ['right']), /None of the passwords/);
  assert.throws(() => unlock(Buffer.from('hello'), ['right']), /isn't a Kinora backup/);
});

test('every library is saved, on a draft release, and says nothing about anyone in the log', async (t) => {
  const { state, shelf } = await github(t);
  const rows = Array.from({ length: 8 }, (_, i) => row(i, i === 7 ? { data: null } : {}));
  const said = [];
  await save({ call: site(rows), shelf, passwords: ['', 'pw'], log: (s) => said.push(s) });
  assert.equal(state.release.draft, true);
  assert.equal(state.assets[0].label, '7 libraries');
  assert.deepEqual(unlock(state.assets[0].body, ['pw']).rows, byId(rows));
  assert.ok(!rows.some((r) => said.join().includes(r.id)));
});

test('backups older than 30 days go, unless libraries seem lost or damaged', async (t) => {
  const { state, shelf } = await github(t);
  const go = (rows) => save({ call: site(rows), shelf: withUrls(state, shelf), passwords: ['pw'], log: quiet });
  const ten = Array.from({ length: 10 }, (_, i) => row(i));
  await go(ten);
  older(state, 29, '10 libraries'); older(state, 31, '10 libraries');
  await assert.rejects(go(ten.slice(0, 4)), /has 4 libraries, and an earlier backup has 10/);
  await assert.rejects(go(ten.slice(0, 4)), /has 4 libraries/, 'still the next day');
  await assert.rejects(go([]), /has 0 libraries/);
  await assert.rejects(go([...ten.slice(1), row(0, { data: 'AAAA' })]), /1 of 10 libraries/);
  assert.equal(state.assets.length, 7);
  await go([...ten, row(11, { data: gzipSync('{nonsense').toString('base64') })]); // whole, so not damaged
  assert.equal(state.assets.length, 7); // one more, one less
});

test('a backup that arrives damaged is removed, and a published release is refused', async (t) => {
  const { state, shelf } = await github(t);
  const go = () => save({ call: site([row(1)]), shelf, passwords: ['pw'], log: quiet });
  state.spoil = true;
  await assert.rejects(go(), /couldn't be used/);
  assert.equal(state.assets.length, 0);
  state.release.draft = false;
  await assert.rejects(go(), /no longer a draft/);
});

test('an incomplete answer is not a backup', async () => {
  await assert.rejects(readLibraries(async ({ after }) => ({ total: 5, rows: after ? [] : [row(1)], next: after ? null : id(1) })), /Only 1 of 5/);
  await assert.rejects(readLibraries(async () => ({ error: 'x' })), /isn't a list/);
});

test('restoring sends every library once, big ones apart', async () => {
  const rows = [row(1), row(2, { data: 'A'.repeat(3e6) }), row(3), row(4)], sent = [];
  const sum = await putBack(async (b) => { sent.push(b.restore.length); return { put: b.restore.length, kept: 0 }; }, { rows, taken: 'x' }, false);
  assert.deepEqual(sent, [1, 1, 2]);
  assert.equal(sum.put, 4);
});

const { KINORA_BACKUP_URL: live, KINORA_DB_PASSWORD: password } = process.env;
test('the PHP API gives every library and puts back the lost ones', { skip: !live }, async (t) => {
  const post = async (path, body) => { const r = await fetch(live + path, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
  const token = createHash('sha256').update(`kinora-backup:${password}`).digest('hex');
  const call = async (body) => { const r = await post('/api/backup.php', { ...body, token }); if (r.status !== 200) throw new Error(r.error); return r; };
  const code = (n) => String(n).padStart(20, '0'), sync = (action, n, more) => post('/api/sync', { action, code: code(n), ...more });
  const pack = (n) => JSON.stringify({ v: 1, entries: { a: { notes: `Note ${n} é🎬` } } });
  assert.equal((await post('/api/backup.php', { token: 'x' })).status, 403);
  assert.equal((await fetch(`${live}/api/backup.php?token=${token}`)).status, 405);

  const { state, shelf } = await github(t);
  const revs = {};
  for (let n = 1; n <= 4; n++) revs[n] = (await sync('create', n, { data: pack(n) })).rev;
  await sync('delete', 4);
  await save({ call, shelf, passwords: ['pw'], log: quiet });
  assert.equal(state.assets[0].label, '3 libraries');

  // Nothing lost: nothing changes, and a library deleted since stays deleted.
  const said = [], back = (lost) => restore({ call, shelf, passwords: ['pw'], name: 'latest', lost, log: (s) => said.push(s) });
  await sync('delete', 3);
  await back(true);
  assert.match(said.pop(), /put back 0 libraries, left 4/);
  assert.equal((await sync('pull', 1, { rev: '' })).rev, revs[1]);
  assert.equal((await sync('pull', 3, { rev: '' })).status, 410);

  // Everything lost, and one person has started again with an empty library.
  const { execFileSync } = await import('node:child_process');
  execFileSync('sh', ['-c', process.env.KINORA_DB_DROP]);
  await assert.rejects(readLibraries(call), /no table/);
  await new Promise((r) => setTimeout(r, 1100));
  const again = (await sync('create', 2, { data: '{"v":1,"entries":{}}' })).rev;
  await back(false);
  assert.match(said.pop(), /put back 3 libraries, left 1/);
  assert.equal((await sync('pull', 2, { rev: '' })).rev, again);
  await back(true);
  assert.match(said.pop(), /put back 1 libraries, left 3/);
  for (const n of [1, 2, 3]) {
    const r = await sync('pull', n, { rev: '' });
    assert.equal(r.data, pack(n));
    assert.notEqual(r.rev.split('.')[0], revs[n].split('.')[0], 'a new line, so devices combine');
  }
  assert.equal((await sync('pull', 4, { rev: '' })).status, 410); // deleted before the backup
  assert.equal((await sync('push', 1, { rev: (await sync('pull', 1, { rev: '' })).rev, data: pack(9) })).status, 200);
});
