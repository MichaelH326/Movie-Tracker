// Party polls and shared links: the Node server, and PHP when KINORA_POLL_URL names a running one, set up as
// tests/sync.test.mjs describes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPolls } from '../server/polls.mjs';
import { openPage } from '../server/open.mjs';

const node = openPolls(':memory:');
const servers = [['Node', async (body) => node.handle(JSON.stringify(body))]];
if (process.env.KINORA_POLL_URL) {
  servers.push(['PHP', async (body) => {
    const res = await fetch(process.env.KINORA_POLL_URL, { method: 'POST', body: JSON.stringify(body) });
    return [res.status, await res.json()];
  }]);
}
const films = ['movie:Q44578', 'movie:Q47703', 'movie:Q83495'];
const ana = 'anaanaanaanaanaana', ben = 'benbenbenbenbenben';

for (const [name, ask] of servers) {
  test(`${name}: guests vote, change their vote and add a film; only the maker ends it`, async () => {
    const [status, made] = await ask({ action: 'create', name: '  Movie   night 🎬 ', films, voter: ana });
    assert.equal(status, 200);
    const { code, key } = made;
    assert.match(code, /^[0-9A-Z]{8}$/);
    assert.equal(made.name, 'Movie night 🎬');
    assert.deepEqual(made.films, films);

    await ask({ action: 'vote', code, voter: ana, picks: films.slice(0, 2) });
    await ask({ action: 'vote', code, voter: ben, picks: [films[2], 'movie:Q1'] }); // one that isn't in the poll
    const [, p] = await ask({ action: 'vote', code, voter: ana, picks: [films[1]] });
    assert.deepEqual(p, { code, name: 'Movie night 🎬', starts: '', open: true, films, counts: [0, 1, 1], voters: 2, mine: [films[1]] }, 'totals, and nobody else’s vote');
    assert.equal((await ask({ action: 'get', code, voter: 'someoneelse12345' }))[1].mine, null);
    assert.ok(!JSON.stringify(p).includes(ben) && !JSON.stringify(p).includes(key), 'secrets stay on the server');

    assert.equal((await ask({ action: 'add', code, voter: ben, film: 'movie:Q25188' }))[1].films.length, 4);
    assert.equal((await ask({ action: 'add', code, voter: ben, film: 'movie:Q25188' }))[1].films.length, 4);

    assert.deepEqual(await ask({ action: 'open', code, key: 'x', open: false }), [403, { error: 'key' }]);
    assert.equal((await ask({ action: 'open', code, key, open: false }))[1].open, false);
    assert.deepEqual(await ask({ action: 'vote', code, voter: ben, picks: [] }), [409, { error: 'closed' }]);
    assert.deepEqual(await ask({ action: 'delete', code, key: ben }), [403, { error: 'key' }]);
    assert.deepEqual(await ask({ action: 'delete', code, key }), [200, { ok: true }]);
    assert.deepEqual(await ask({ action: 'get', code }), [404, { error: 'unknown' }]);
  });

  test(`${name}: refuses what isn't a poll or a vote, and stops at its limits`, async () => {
    const bad = [400, { error: 'bad' }];
    assert.deepEqual(await ask({ action: 'create', name: 'x', films: films.slice(0, 1) }), bad);
    assert.deepEqual(await ask({ action: 'create', name: ' ', films }), bad);
    assert.deepEqual(await ask({ action: 'create', name: 'x', films: ['<script>', ...films] }), bad);
    assert.deepEqual(await ask({ action: 'create', name: 'x', films: Array.from({ length: 21 }, (_, i) => `movie:Q${i}`) }), bad);
    assert.deepEqual(await ask({ action: 'get', code: "' OR 1=1" }), [404, { error: 'unknown' }]);
    const [, { code }] = await ask({ action: 'create', name: 'x', films: Array.from({ length: 20 }, (_, i) => `movie:Q${i}`) });
    assert.deepEqual(await ask({ action: 'vote', code, picks: [] }), bad);
    assert.deepEqual(await ask({ action: 'add', code, voter: ben, film: 'movie:Q99' }), [409, { error: 'full' }]);
    for (let i = 0; i < 50; i++) await ask({ action: 'vote', code, voter: `voter${String(i).padStart(12, '0')}`, picks: [] });
    assert.deepEqual(await ask({ action: 'vote', code, voter: ben, picks: [] }), [409, { error: 'full' }]);
  });
}

test('Node and PHP: a party with a time comes as a calendar file', async () => {
  const name = 'Zoë’s party; films, snacks and a name to be folded';
  const seen = [];
  for (const [server, ask] of servers) {
    for (const starts of ['tomorrow', '2026-02-30T10:00Z', '2026-12-31 19:30', 5]) assert.equal((await ask({ action: 'create', name, starts, films }))[0], 400, String(starts));
    const [, p] = await ask({ action: 'create', name, starts: '2026-12-31T19:30Z', films });
    assert.equal(p.starts, '2026-12-31T19:30Z');
    const file = server === 'Node' ? node.calendar(p.code, 'kinora.example') : await (await fetch(process.env.KINORA_POLL_URL.replace(/poll$/, `calendar/${p.code}`))).text();
    assert.ok(file.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
    const lines = file.replaceAll('\r\n ', '').split('\r\n');
    assert.ok(lines.includes('DTSTART:20261231T193000Z') && lines.includes('DTEND:20261231T223000Z'));
    assert.ok(lines.includes('SUMMARY:Zoë’s party\\; films\\, snacks and a name to be folded'), file);
    seen.push(lines.map((l) => l.replace(/^(UID|DTSTAMP|URL):.*/, '$1')).join());
    const [, none] = await ask({ action: 'create', name, films });
    if (server === 'Node') assert.equal(node.calendar(none.code, 'x'), null);
  }
  assert.ok(seen.every((x) => x === seen[0]));
});

test('polls made before they had a time still open', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const path = join(mkdtempSync(join(tmpdir(), 'kinora-polls-')), 'polls.db');
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE polls (code TEXT PRIMARY KEY, secret TEXT NOT NULL, name TEXT NOT NULL, is_open INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL); INSERT INTO polls VALUES ('ABCD2345', 'x', 'Old', 1, 1)");
  old.close();
  const polls = openPolls(path);
  assert.equal(polls.read('ABCD2345').starts, '');
  // It's far older than 60 days, so the next request to the server removes it.
  assert.deepEqual(polls.handle(JSON.stringify({ action: 'get', code: 'ABCD2345' })), [404, { error: 'unknown' }]);
  assert.equal(polls.read('ABCD2345'), null);
});

test('a shared link shows its film in a preview, and nothing in it can run', () => {
  const titles = (ids) => ids.map((id) => ({ title: id === 'movie:Q1' ? 'A "<b>" film' : 'Heat', year: 1995, overview: 'x'.repeat(400), poster: 'https://upload.wikimedia.org/a.png' }));
  const html = openPage('film/Q1', new URLSearchParams(), { titles });
  assert.match(html, /og:title" content="A &#34;&#60;b&#62;&#34; film \(1995\)"/);
  assert.match(html, /og:image" content="https:\/\/upload/);
  assert.match(html, /location\.replace\("\/#\/title\/movie:Q1"\)/);
  const list = openPage('list', new URLSearchParams({ n: '</script><script>alert(1)', f: '1.t82' }), { titles });
  assert.ok(!list.includes('<script>alert'));
  assert.match(list, /#\/shared\?n=%3C%2Fscript/);
  assert.match(list, /2 titles: /);
});
