// Cover links: looked up through TMDB's API (a local stand-in here) once, stored in the catalog, then served
// from the database with no further API calls.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, upsertTitle, rebuildSearch } from '../server/db.mjs';

const dir = mkdtempSync(join(tmpdir(), 'reeltrack-covers-'));
const dbPath = join(dir, 'test.db');
const PORT = 19000 + Math.floor(Math.random() * 500);
const TMDB_PORT = PORT + 600;
let server, fake, calls = 0;

before(async () => {
  const db = openDb(dbPath);
  upsertTitle(db, { id: 'movie:Q25188', type: 'movie', title: 'Inception', tmdb_id: '27205', imdb_id: 'tt1375666', genres: [], popularity: 90 });
  upsertTitle(db, { id: 'tv:tvm169', type: 'tv', title: 'Breaking Bad', imdb_id: 'tt0903747', genres: [], popularity: 99 });
  upsertTitle(db, { id: 'movie:Q1', type: 'movie', title: 'No Ids', genres: [], popularity: 1 });
  upsertTitle(db, { id: 'movie:Q2', type: 'movie', title: 'Unknown to TMDB', imdb_id: 'tt0000001', genres: [], popularity: 1 });
  upsertTitle(db, { id: 'movie:Q3', type: 'movie', title: 'Has a free poster', tmdb_id: '27205', poster: 'https://upload.wikimedia.org/free.jpg', genres: [], popularity: 1 });
  rebuildSearch(db);
  db.close();

  fake = createServer((req, res) => {
    calls++;
    const u = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'application/json');
    if (u.searchParams.get('api_key') !== 'k') { res.statusCode = 401; res.end('{}'); return; }
    if (u.pathname === '/3/movie/27205') res.end(JSON.stringify({ poster_path: '/inc.jpg', backdrop_path: '/incb.jpg' }));
    else if (u.pathname === '/3/find/tt0903747') res.end(JSON.stringify({ movie_results: [], tv_results: [{ poster_path: '/bb.jpg' }] }));
    else { res.statusCode = 404; res.end('{}'); }
  }).listen(TMDB_PORT);

  server = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, REELTRACK_DB: dbPath, PORT: String(PORT), NODE_NO_WARNINGS: '1',
      TMDB_API_KEY: 'k', TMDB_API_BASE: `http://localhost:${TMDB_PORT}/3`, TMDB_IMAGE_BASE: 'https://img.example/t/p' },
    stdio: 'pipe',
  });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => d.toString().includes('http://localhost') && resolve());
    server.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
});

after(() => { server?.kill(); fake?.close(); rmSync(dir, { recursive: true, force: true }); });

test('covers: looked up once through the API, stored, then served from the database', async () => {
  const get = async () => (await fetch(`http://localhost:${PORT}/api/covers?ids=movie:Q25188,tv:tvm169,movie:Q1,movie:Q2,movie:Q3`)).json();
  const { covers, enabled } = await get();
  assert.equal(enabled, true);
  assert.deepEqual(covers['movie:Q25188'], { poster: 'https://img.example/t/p/w342/inc.jpg', backdrop: 'https://img.example/t/p/w1280/incb.jpg' });
  assert.equal(covers['tv:tvm169'].poster, 'https://img.example/t/p/w342/bb.jpg');
  assert.equal(covers['movie:Q1'], null);                       // no id to look up by
  assert.equal(covers['movie:Q2'], null);                       // TMDB has nothing
  assert.equal(covers['movie:Q3'].poster, 'https://upload.wikimedia.org/free.jpg'); // free poster kept
  assert.equal(covers['movie:Q3'].backdrop, 'https://img.example/t/p/w1280/incb.jpg'); // missing backdrop filled

  // Stored in the catalog, with TMDB credited and recorded as a source.
  const db = openDb(dbPath);
  const row = db.prepare("SELECT poster, backdrop, poster_credit FROM titles WHERE id = 'movie:Q25188'").get();
  const src = db.prepare("SELECT source_id FROM sources WHERE title_id = 'movie:Q2' AND source = 'tmdb'").get();
  db.close();
  assert.equal(row.poster, 'https://img.example/t/p/w342/inc.jpg');
  assert.equal(row.backdrop, 'https://img.example/t/p/w1280/incb.jpg');
  assert.equal(row.poster_credit, 'TMDB');
  assert.equal(src.source_id, 'none');

  // Every later request is answered from the database: no third-party calls at all.
  const before = calls;
  const again = await get();
  assert.equal(calls, before);
  assert.deepEqual(again.covers, covers);
  const title = await (await fetch(`http://localhost:${PORT}/api/title/movie:Q25188`)).json();
  assert.equal(title.poster, 'https://img.example/t/p/w342/inc.jpg');
  assert.equal(calls, before);
});
