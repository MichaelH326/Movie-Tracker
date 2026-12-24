// What people confirmed a video to be: the Node server, and PHP when KINORA_WATCHED_URL names a running one, set up as
// tests/sync.test.mjs describes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { openWatched } from '../server/watched.mjs';

const node = openWatched(':memory:');
const servers = [['Node', async (body, ip) => node(JSON.stringify(body), ip)]];
if (process.env.KINORA_WATCHED_URL) {
  servers.push(['PHP', async (body, ip) => {
    const res = await fetch(process.env.KINORA_WATCHED_URL, { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': ip } });
    return [res.status, await res.json()];
  }]);
}
const film = 'movie:Q44578', other = 'movie:Q47703', show = 'tv:tvm44933', of = 6240;
const none = [200, { title: null }], ok = [200, { ok: true }], bad = [400, { error: 'bad' }];

for (const [name, ask] of servers) {
  const fresh = () => createHash('sha256').update(randomBytes(8)).digest('hex');
  /** Person n, on a network of their own. */
  const say = (video, n, title, more = {}, ip = `10.0.0.${n}`) => ask({ action: 'confirm', video, viewer: `viewer0000000000${n}`, title, of, s: 0, e: 0, ...more }, ip);
  const look = (video, length = of) => ask({ action: 'look', video, of: length }, '10.9.9.9');

  test(`${name}: a video is known once three people agree, and not before`, async () => {
    const v = fresh();
    assert.deepEqual(await look(v), none);
    assert.deepEqual(await say(v, 1, film), ok);
    await say(v, 1, film);
    await say(v, 2, film);
    assert.deepEqual(await look(v), none, 'the same person twice is one');
    await say(v, 3, film);
    assert.deepEqual(await look(v), [200, { title: film, s: 0, e: 0 }]);
    assert.deepEqual(await look(v, 6300), [200, { title: film, s: 0, e: 0 }]);
    assert.deepEqual(await look(v, 3000), none, 'another length is another video');
    await ask({ action: 'withdraw', video: v, viewer: 'viewer00000000003' });
    assert.deepEqual(await look(v), none, 'taken back');
  });

  test(`${name}: one network counts once, however many people it says it is`, async () => {
    const v = fresh(), six = fresh();
    for (let n = 1; n <= 6; n++) await say(v, n, film, {}, '10.0.0.1');
    assert.deepEqual(await look(v), none);
    for (let n = 1; n <= 6; n++) await say(six, n, film, {}, `2001:db8:1:2::${n}`);
    assert.deepEqual(await look(six), none);
  });

  test(`${name}: no answer while people disagree`, async () => {
    const v = fresh();
    for (const n of [1, 2, 3]) await say(v, n, film);
    await say(v, 4, other);
    assert.equal((await look(v))[1].title, film); // three in four
    await say(v, 5, other);
    assert.deepEqual(await look(v), none);
    await say(v, 5, film); // changed their mind
    assert.equal((await look(v))[1].title, film);
  });

  test(`${name}: the episode only when they agree on that too`, async () => {
    const a = fresh(), b = fresh();
    for (const n of [1, 2, 3]) { await say(a, n, show, { s: 1, e: 2 }); await say(b, n, show, { s: 1, e: n }); }
    assert.deepEqual(await look(a), [200, { title: show, s: 1, e: 2 }]);
    assert.deepEqual(await look(b), [200, { title: show, s: 0, e: 0 }]);
  });

  test(`${name}: refuses what isn't a confirmation`, async () => {
    const v = fresh();
    assert.deepEqual(await say('https://example.com/film', 1, film), bad);
    assert.deepEqual(await say(v, 1, '<script>'), bad);
    assert.deepEqual(await say(v, 1, film, { of: 30 }), bad);
    assert.deepEqual(await say(v, 1, film, { e: -1 }), bad);
    assert.deepEqual(await say(v, 1, film, { e: '1' }), bad);
    assert.deepEqual(await say(v, 1, film, { viewer: 'x' }), bad);
    assert.deepEqual(await ask({ action: 'nothing', video: v, viewer: 'viewer00000000001' }), bad);
  });
}
