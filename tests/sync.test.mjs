// Library sync: merging, and the server's side of it (Node, and PHP when KINORA_SYNC_URL names a running one, e.g.
//   php -S 127.0.0.1:8788 -t web tests/php-router.php  with web/api/config.php pointing at a MySQL or MariaDB database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge, baseOf, matches, sameLibrary } from '../web/js/merge.js';
import { qrMatrix } from '../web/js/qr.js';
import { openSync } from '../server/sync.mjs';

const entry = (n, patch = {}) => ({ id: `movie:${n}`, status: 'completed', score: 0, notes: '', rewatches: 0, startedAt: '', finishedAt: '',
  createdAt: 1000, updatedAt: 1000, media: { id: `movie:${n}`, type: 'movie', title: `Movie ${n}` }, ...patch });
const lib = (entries, patch = {}) => ({ entries: Object.fromEntries(entries.map((e) => [e.id, e])), activity: [], prefs: { showsEnabled: false, scoreFormat: 'point10' }, ...patch });
const ids = (l) => Object.keys(l.entries).sort().map((id) => id.slice(6)).join();

test('a first sync keeps everything from both libraries', () => {
  const a = lib([entry(1), entry(2, { score: 80, notes: 'Loved it', updatedAt: 1000 })]);
  const b = lib([entry(2, { notes: 'With Sam', updatedAt: 2000 }), entry(3)]);
  const m = merge(a, b);
  assert.equal(ids(m), '1,2,3');
  assert.equal(m.entries['movie:2'].score, 80); // the later copy had no score
  assert.equal(m.entries['movie:2'].notes, 'With Sam\n\nLoved it');
  assert.ok(sameLibrary(m, merge(b, a)), 'the same result on either device');
  assert.ok(sameLibrary(merge(a, m), merge(m, m)), 'merging again adds nothing');
});

test('later syncs carry over additions, changes and removals from each side', () => {
  const start = lib([entry(1), entry(2), entry(3)]);
  const base = baseOf(start);
  const a = lib([entry(2, { score: 70, updatedAt: 1500 }), entry(3), entry(4)]); // removed 1, rated 2, added 4
  const b = lib([entry(1), entry(2), entry(5)]);                                 // removed 3, added 5
  const m = merge(a, b, base);
  assert.equal(ids(m), '2,4,5');
  assert.equal(m.entries['movie:2'].score, 70);
});

test('a title removed on one device but changed on another is kept', () => {
  const base = baseOf(lib([entry(1), entry(2)]));
  assert.equal(ids(merge(lib([entry(2)]), lib([entry(1, { score: 90, updatedAt: 2000 }), entry(2)]), base)), '1,2');
});

test('people followed on either device are kept, and one no longer followed goes on both', () => {
  const person = (id, at) => ({ id, name: `Person ${id}`, photo: '', at });
  const follows = (...list) => lib([entry(1)], { prefs: { showsEnabled: false, scoreFormat: 'point10', follows: list } });
  const names = (l) => l.prefs.follows.map((p) => p.id).join();
  const start = follows(person('a', 1), person('b', 2));
  assert.equal(names(merge(follows(person('a', 1)), follows(person('b', 2)))), 'b,a');
  const m = merge(follows(person('b', 2)), follows(person('c', 3), person('a', 1), person('b', 2)), baseOf(start)); // a went here, c came there
  assert.equal(names(m), 'c,b');
  // A device with an older Kinora sends no list at all.
  assert.equal(names(merge(start, lib([entry(1)]), null)), 'a,b');
});

test('an undo, which puts the older copy back, is synced as the change it is', () => {
  const rated = lib([entry(1, { score: 90, updatedAt: 5000 })]);
  assert.equal(merge(lib([entry(1)]), rated, baseOf(rated)).entries['movie:1'].score, 0);
});

test('a device that lost its library gets it back instead of emptying the others', () => {
  const full = lib([entry(1), entry(2), entry(3)]);
  assert.equal(ids(merge(lib([]), full, baseOf(full))), '1,2,3');
});

test('activity merges without repeats, and an undone line stays gone', () => {
  const x = { ts: 1, id: 'movie:1', text: 'Watched' }, y = { ts: 2, id: 'movie:2', text: 'Watched' }, z = { ts: 3, id: 'movie:3', text: 'Watched' };
  assert.deepEqual(merge(lib([], { activity: [x] }), lib([], { activity: [y, x] })).activity.map((a) => a.ts), [2, 1]);
  assert.deepEqual(merge(lib([], { activity: [x] }), lib([], { activity: [z, y, x] }), baseOf(lib([], { activity: [y, x] }))).activity.map((a) => a.ts), [3, 1]);
});

test('preferences: the changed one wins, and joining never hides shows', () => {
  const p = (showsEnabled, scoreFormat) => lib([], { prefs: { showsEnabled, scoreFormat } });
  assert.deepEqual(merge(p(true, 'point10'), p(false, 'star5')).prefs, { showsEnabled: true, scoreFormat: 'star5' });
  assert.deepEqual(merge(p(false, 'point10'), p(true, 'star5'), baseOf(p(true, 'point10'))).prefs, { showsEnabled: false, scoreFormat: 'star5' });
});

test('three devices making random changes always end up the same, and lose nothing they added', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 40; round++) {
    let server = lib([]), clock = 1000;
    const removed = new Set(), added = new Set();
    const devices = [0, 1, 2].map(() => ({ lib: lib([]), base: null }));
    const sync = (d) => {
      server = merge(d.lib, server, d.base);
      d.lib = structuredClone(server);
      d.base = baseOf(server);
    };
    for (let step = 0; step < 60; step++) {
      const d = devices[rnd(3)], n = rnd(25), id = `movie:${n}`;
      clock += 10;
      const op = rnd(10);
      if (op < 5) { d.lib.entries[id] = entry(n, { score: rnd(100), updatedAt: clock }); added.add(id); }
      else if (op === 5 && d.lib.entries[id]) { delete d.lib.entries[id]; removed.add(id); }
      else sync(d);
    }
    for (const d of [...devices, ...devices]) sync(d);
    assert.ok(devices.every((d) => sameLibrary(d.lib, server) && matches(d.lib, d.base)));
    for (const id of added) if (!removed.has(id)) assert.ok(server.entries[id], `${id} was lost`);
  }
});

test('QR codes have the right size and fixed patterns', () => {
  const m = qrMatrix('http://kinora.xo.je/?sync=0123456789ABCDEFGHJK');
  assert.equal(m.length, 33); // version 4
  assert.deepEqual(m[0].slice(0, 8), [true, true, true, true, true, true, true, false]);
  assert.throws(() => qrMatrix('x'.repeat(300)), /Too long/);
});

// ---------- the server, whichever is asked ----------

const node = openSync(':memory:');
const servers = [['Node', async (body) => node(typeof body === 'string' ? body : JSON.stringify(body))]];
if (process.env.KINORA_SYNC_URL) {
  servers.push(['PHP', async (body) => {
    const res = await fetch(process.env.KINORA_SYNC_URL, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
    return [res.status, await res.json()];
  }]);
}
const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const newCode = () => [...crypto.getRandomValues(new Uint8Array(20))].map((b) => A[b & 31]).join('');

for (const [name, ask] of servers) {
  test(`${name} server: create, read, write, and refuse a write based on an old copy`, async () => {
    const code = newCode(), v1 = '{"entries":{"é":"🎬"}}', v2 = '{"entries":{}}';
    assert.deepEqual(await ask({ action: 'pull', code, rev: '' }), [404, { error: 'unknown' }]);
    const [, { rev }] = await ask({ action: 'create', code, data: v1 });
    assert.match(rev, /^[0-9a-f]{8}\.1$/);
    assert.deepEqual(await ask({ action: 'create', code, data: v2 }), [409, { error: 'conflict' }]);
    assert.deepEqual(await ask({ action: 'pull', code, rev: '' }), [200, { rev, data: v1 }]);
    assert.deepEqual(await ask({ action: 'pull', code, rev }), [200, { rev }]);
    const [, next] = await ask({ action: 'push', code, rev, data: v2 });
    assert.equal(next.rev, rev.replace(/1$/, '2'));
    assert.deepEqual(await ask({ action: 'push', code, rev, data: v1 }), [409, { error: 'conflict' }]);
    assert.deepEqual(await ask({ action: 'pull', code, rev }), [200, { rev: next.rev, data: v2 }]);
  });

  test(`${name} server: of many writes at once, exactly one gets in`, async () => {
    const code = newCode();
    const [, { rev }] = await ask({ action: 'create', code, data: '{}' });
    const res = await Promise.all(Array.from({ length: 12 }, (_, i) => ask({ action: 'push', code, rev, data: `{"n":${i}}` })));
    assert.equal(res.filter(([s]) => s === 200).length, 1);
    assert.equal(res.filter(([s]) => s === 409).length, 11);
  });

  test(`${name} server: a deleted library says so`, async () => {
    const code = newCode();
    const [, { rev }] = await ask({ action: 'create', code, data: '{"a":1}' });
    assert.deepEqual(await ask({ action: 'delete', code }), [200, { ok: true }]);
    assert.deepEqual(await ask({ action: 'pull', code, rev }), [410, { error: 'deleted' }]);
    assert.deepEqual(await ask({ action: 'push', code, rev, data: '{}' }), [410, { error: 'deleted' }]);
  });

  test(`${name} server: turns away bad requests and oversized libraries`, async () => {
    for (const bad of ['', 'nonsense', '[]', '"x"', { action: 'pull' }, { action: 'pull', code: 'short' }, { action: 'nope', code: newCode() }, { action: 'create', code: newCode(), data: [1] }, { action: 'create', code: newCode(), data: '<b>' }]) {
      const [status] = await ask(bad);
      assert.ok(status === 400 || status === 404, `${JSON.stringify(bad)} → ${status}`);
    }
    assert.deepEqual(await ask({ action: 'create', code: newCode(), data: `{"x":"${'a'.repeat(3 * 1024 * 1024)}"}` }), [413, { error: 'big' }]);
  });
}

test('a library survives being packed into an address and unpacked again', async () => {
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  globalThis.window ??= { addEventListener() {} };
  const { packMove, unpackMove } = await import('../web/js/move.js');
  const data = lib(Array.from({ length: 300 }, (_, i) => entry(i, { notes: `É 🎬 ${i}` })));
  const packed = await packMove(data);
  assert.match(packed, /^[\w-]+$/);
  assert.deepEqual(await unpackMove(packed), data);
});
