// Unit tests for tracking logic: node --test tests/
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { addEventListener() {} };

const store = await import('../web/js/store.js');
const movie = { id: 'movie:1', type: 'movie', title: 'Test Movie', year: 2020, runtime: 100, genres: ['Drama'] };
const show = { id: 'tv:2', type: 'tv', title: 'Test Show', year: 2021, runtime: 30, episodes: 3, genres: ['Comedy'] };

beforeEach(() => { store.clearAll(); store.updateSettings({ showsEnabled: false, scoreFormat: 'point10' }); });

test('shows are hidden until enabled', () => {
  store.saveEntry(movie, { status: 'planning' });
  store.saveEntry(show, { status: 'watching' });
  assert.equal(store.getEntries().length, 1);
  store.updateSettings({ showsEnabled: true });
  assert.equal(store.getEntries().length, 2);
  assert.equal(store.getEntries({ type: 'tv' }).length, 1);
});

test('completing a movie sets finish and start dates', () => {
  const e = store.saveEntry(movie, { status: 'completed' });
  assert.match(e.finishedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(e.startedAt, e.finishedAt);
});

test('a film seen on an unknown day keeps it unknown', () => {
  store.saveEntry(movie, { status: 'completed' }, { quiet: true, undated: true });
  assert.equal(store.saveEntry(movie, { score: 80 }).finishedAt, '');
  assert.equal(store.saveEntry(movie, { finishedAt: '2020-01-02' }).startedAt, '2020-01-02');
});

test('a film without a date is sorted by the day it was added', () => {
  const undated = store.saveEntry(movie, { status: 'completed' }, { quiet: true, undated: true });
  assert.equal(store.seenDay(undated), store.today());
  assert.equal(store.seenDay({ ...undated, finishedAt: '2020-01-02' }), '2020-01-02');
  assert.equal(store.seenDay({ status: 'watching', finishedAt: '', createdAt: 1, updatedAt: Date.now() }), store.today());
  for (const createdAt of [undefined, 0, 'soon', 1e99]) assert.equal(store.seenDay({ finishedAt: '', createdAt }), '');
});

test('reaching the last episode completes a show', () => {
  store.updateSettings({ showsEnabled: true });
  store.saveEntry(show, { status: 'watching' });
  store.bumpProgress(show.id); store.bumpProgress(show.id);
  assert.equal(store.getEntry(show.id).status, 'watching');
  store.bumpProgress(show.id); store.bumpProgress(show.id);
  const e = store.getEntry(show.id);
  assert.equal(e.status, 'completed');
  assert.equal(e.progress, 3);
});

test('scores convert between formats', () => {
  assert.equal(store.fromDisplayScore(7, 'point10'), 70);
  assert.equal(store.toDisplayScore(75, 'point10d'), 7.5);
  assert.equal(store.toDisplayScore(80, 'star5'), 4);
  assert.equal(store.formatScore(85, 'point100'), '85');
  assert.equal(store.formatScore(0), '–');
});

test('export and import round-trip', () => {
  store.saveEntry(movie, { status: 'completed', score: 90 });
  const json = store.exportData();
  store.clearAll();
  assert.equal(store.importData(json), 1);
  assert.equal(store.getEntry(movie.id).score, 90);
});

test('restoring keeps the newer copy of a title', () => {
  store.saveEntry(movie, { status: 'planning' });
  const old = JSON.parse(store.exportData());
  old.entries[movie.id].updatedAt -= 1000;
  store.saveEntry(movie, { status: 'completed', score: 80 });
  old.entries['movie:9'] = { ...old.entries[movie.id], id: 'movie:9' };
  store.importData(JSON.stringify(old));
  assert.equal(store.getEntry(movie.id).score, 80);
  assert.ok(store.getEntry('movie:9'));
  assert.throws(() => store.importData('{"entries":null}'), /Not a Kinora backup/);
});

test('the backup note waits for a real library, and stays away after a backup or “Not now”', () => {
  const add = (n) => { for (let i = 0; i < n; i++) store.saveEntry({ ...movie, id: `movie:b${i}` }, { status: 'completed' }); };
  const later = Date.now() + 31 * 24 * 60 * 60 * 1000;
  add(4);
  assert.equal(store.backupDue(), false);
  add(5);
  assert.equal(store.backupDue(), true);
  store.updateDevice({ backupNoteAt: Date.now() });
  assert.equal(store.backupDue(), false);
  assert.equal(store.backupDue(later), true);
  store.updateDevice({ backupAt: Date.now() + 1 });
  assert.equal(store.backupDue(later), false); // nothing changed since the backup
  store.updateDevice({ backupAt: Date.now() - 1000 });
  assert.equal(store.backupDue(later), true);
});

test('a backup leaves out what belongs to this browser, and restoring into an empty one counts as backed up', () => {
  store.updateDevice({ welcomeClosed: true });
  store.saveEntry(movie, { status: 'planning' });
  const json = store.exportData();
  assert.equal(JSON.parse(json).device, undefined);
  store.clearAll();
  assert.equal(store.getDevice().backupAt, 0);
  store.importData(json);
  assert.equal(store.getDevice().backupAt, Date.parse(JSON.parse(json).exportedAt));
  assert.equal(store.getDevice().welcomeClosed, true);
});

test('today is the local date, also on a US evening', () => {
  const before = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    assert.equal(store.today(new Date('2026-12-01T04:30:00Z')), '2026-11-30'); // 8:30 PM in Los Angeles
    assert.equal(store.today(new Date('2026-12-01T20:00:00Z')), '2026-12-01');
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
});

test('sync state stays out of backups, survives a restore, and ends when the library is cleared', () => {
  const sync = { code: 'X', server: '', rev: 'a.1', base: null };
  store.saveEntry(movie, { status: 'planning' });
  store.setSync(sync);
  const json = store.exportData();
  assert.equal(JSON.parse(json).sync, undefined);
  store.importData(json);
  assert.deepEqual(store.getSync(), sync);
  store.reload();
  assert.deepEqual(store.getSync(), sync);
  assert.ok(store.getEntry(movie.id));
  store.clearAll();
  assert.equal(store.getSync(), null);
});

test('undo puts a title back exactly, and only drops its own activity line', () => {
  store.saveEntry(movie, { status: 'planning', notes: 'From Sam' });
  const before = structuredClone(store.getEntry(movie.id));
  store.undoable(movie.id, () => store.saveEntry(movie, { status: 'completed' }))();
  assert.deepEqual(store.getEntry(movie.id), before);
  store.undoable(movie.id, () => store.removeEntry(movie.id))();
  assert.deepEqual(store.getEntry(movie.id), before);
  store.undoable(movie.id, () => store.saveEntry(movie, { notes: '' }))(); // logs nothing
  assert.deepEqual(store.getActivity().map((a) => a.text), ['Added to Plan to watch']);
});

test('undo keeps a rating given after the change it takes back', async () => {
  store.saveEntry(movie, { status: 'planning' });
  const undo = store.undoable(movie.id, () => store.saveEntry(movie, { status: 'completed' }));
  await new Promise((r) => setTimeout(r, 5));
  store.saveEntry(movie, { score: 80 });
  undo();
  const e = store.getEntry(movie.id);
  assert.deepEqual([e.status, e.score, e.finishedAt], ['planning', 80, '']);
  assert.equal(store.getActivity()[0].text, 'Rated 8');
});

test('a damaged title in a backup is skipped instead of breaking the library', () => {
  const good = structuredClone(store.saveEntry(movie, { status: 'completed' }));
  store.clearAll();
  assert.equal(store.importData(JSON.stringify({ entries: { [movie.id]: good, 'movie:9': { id: 'movie:9', status: 'completed' }, 'movie:8': null } })), 1);
  assert.equal(store.librarySize(), 1);
});

test('saved data that can’t be read is set aside before anything replaces it', async () => {
  const kept = mem.get('kinora:v1');
  mem.set('kinora:v1', '{"entries":{"movie:1":');
  const fresh = await import('../web/js/store.js?damaged');
  fresh.saveEntry(movie, { status: 'planning' });
  assert.equal(mem.get('kinora:v1:damaged'), '{"entries":{"movie:1":');
  mem.set('kinora:v1', kept);
});

test('moving the day a film was watched moves both dates, and a rewatch keeps the first one', () => {
  const film = { id: 'movie:Q9', type: 'movie', title: 'Heat', year: 1995 };
  store.saveEntry(film, { status: 'completed' });
  store.saveEntry(film, { finishedAt: '2026-05-01' });
  assert.equal(store.getEntry(film.id).startedAt, '2026-05-01');
  store.saveEntry(film, { rewatches: 1, finishedAt: '2026-06-01' });
  assert.deepEqual([store.getEntry(film.id).startedAt, store.getEntry(film.id).finishedAt], ['2026-05-01', '2026-06-01']);
});

test('a full browser is reported, and the change stays in memory', () => {
  const events = [], { setItem } = globalThis.localStorage;
  globalThis.window.dispatchEvent = (e) => events.push(e.type);
  globalThis.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  try {
    store.saveEntry(movie, { status: 'planning' });
    assert.deepEqual(events, ['kinora:unsaved']);
    assert.equal(store.getEntry(movie.id).status, 'planning');
    // A restore that doesn't fit is taken back whole.
    const backup = JSON.stringify({ entries: { [show.id]: { id: show.id, status: 'watching', media: show } } });
    assert.throws(() => store.importData(backup), /enough room/);
    assert.equal(store.getEntry(show.id), null);
  } finally { globalThis.localStorage.setItem = setItem; }
});

test('a backup with settings this version doesn’t know still opens', () => {
  store.importData(JSON.stringify({ entries: {}, activity: 'none', settings: { scoreFormat: 'point7', theme: 'sepia', follows: 'nobody' } }));
  const s = store.getSettings();
  assert.equal(s.scoreFormat, 'point10');
  assert.equal(s.theme, 'dark');
  assert.deepEqual(s.follows, []);
  assert.equal(store.formatScore(80), '8');
});

test('one bad value in a saved title is emptied, and good titles stay as they were', () => {
  const good = { id: movie.id, status: 'completed', media: movie, score: 85, finishedAt: '2026-05-01' };
  const { [movie.id]: same, [show.id]: fixed, ...rest } = store.usableEntries({
    [movie.id]: good, 'movie:nameless': { id: 'movie:nameless', status: 'planning', media: { id: 'movie:nameless' } },
    [show.id]: { id: show.id, status: 'watching', media: { ...show, genres: null }, score: 1000, progress: -3, finishedAt: 'soon', notes: null },
  });
  assert.equal(same, good);
  assert.deepEqual(rest, {});
  assert.deepEqual([fixed.score, fixed.progress, fixed.finishedAt, fixed.notes, fixed.media.genres], [100, 0, '', '', []]);
  assert.deepEqual(store.usableEntries('nonsense'), {});
});

test('a film that comes out later this year isn’t out yet', () => {
  assert.equal(store.isOut({ date: '2026-12-30', year: 2026 }, '2026-12-23'), false);
  assert.equal(store.isOut({ date: '2026-12-23', year: 2026 }, '2026-12-23'), true);
  assert.equal(store.isOut({ year: 2027 }, '2026-12-23'), false);
  assert.equal(store.isOut({ year: 2026 }, '2026-12-23'), true);
});

test('the catalog’s news reaches the library without counting as a change of yours', () => {
  const later = `${Number(store.today().slice(0, 4)) + 1}-05-01`;
  const planned = store.saveEntry({ ...movie, poster: '', date: later }, { status: 'planning' });
  assert.equal(planned.media.date, later, 'a day that’s still ahead is kept');
  assert.equal(store.isOut(planned.media), false);
  store.saveEntry(show, { status: 'watching', progress: 2 });
  assert.equal(store.refreshMedia([{ ...movie, poster: 'https://x/p.jpg', runtime: 0, date: '2020-02-01' }, { ...show, episodes: 10 }, { id: 'movie:9', title: 'Not mine' }]), true);
  const now = store.getEntry(movie.id);
  assert.deepEqual([now.media.poster, now.media.runtime, now.media.date, now.updatedAt], ['https://x/p.jpg', 100, undefined, planned.updatedAt]);
  store.bumpProgress(show.id);
  assert.equal(store.getEntry(show.id).status, 'watching', 'there are more episodes now');
  assert.equal(store.refreshMedia([{ ...show, episodes: 10 }]), false);
  store.saveEntry({ ...show, episodes: 10 }, { status: 'completed' });
  store.refreshMedia([{ ...show, episodes: 20 }]);
  assert.equal(store.getEntry(show.id).media.episodes, 10, 'finished stays finished');
});

test('the last episode there is finishes a show that ended, and leaves one that goes on caught up', () => {
  store.updateSettings({ showsEnabled: true });
  assert.equal(store.saveEntry({ ...show, status: 'Ended' }, { status: 'watching', progress: 3 }).status, 'completed');
  const e = store.saveEntry({ ...show, id: 'tv:3', status: 'Running' }, { status: 'watching', progress: 3 });
  assert.equal(e.status, 'watching');
  assert.ok(store.caughtUp(e));
  // The next season is there one day, from the list the app asks for once a day.
  store.refreshMedia([{ ...show, id: 'tv:3', status: 'Running', episodes: 6, perSeason: [3, 3] }]);
  assert.ok(!store.caughtUp(store.getEntry('tv:3')));
  assert.deepEqual(store.episodeAt(store.getEntry('tv:3').media, 4), { s: 2, e: 1 });
  // It ends: no more to wait for.
  store.refreshMedia([{ ...show, id: 'tv:3', status: 'Ended', episodes: 6 }]);
  assert.ok(!store.getEntry('tv:3').media.airing);
});

test('progress in a show is told as season and episode', () => {
  store.updateSettings({ showsEnabled: true });
  const seasonList = [{ n: 1, episodes: 7 }, { n: 2, episodes: 13 }];
  const e = store.saveEntry({ ...show, episodes: 20, seasons: 2, seasonList }, { status: 'watching' });
  assert.deepEqual(e.media.perSeason, [7, 13]);
  assert.deepEqual(store.episodeAt(e.media, 7), { s: 1, e: 7 });
  assert.deepEqual(store.episodeAt(e.media, 8), { s: 2, e: 1 });
  assert.equal(store.episodeAt(e.media, 21), null);
  // Saved again from a list, which doesn't bring the seasons: they stay.
  assert.deepEqual(store.saveEntry({ ...show, episodes: 20 }, { progress: 3 }).media.perSeason, [7, 13]);
  // Seasons numbered by year can't be told this way.
  assert.equal(store.episodeAt({ seasonList: [{ n: 2019, episodes: 5 }] }, 2), null);
});

test('episodes that aren’t out yet don’t keep a show from being caught up', () => {
  store.updateSettings({ showsEnabled: true });
  const day = (n) => store.today(new Date(Date.now() + n * 864e5));
  const running = { ...show, id: 'tv:5', status: 'Running', episodes: 5, seasons: 1, seasonList: [{ n: 1, episodes: 5 }], ahead: [day(0), day(3), day(10)] };
  const e = store.saveEntry(running, { status: 'watching', progress: 2 });
  assert.equal(store.episodesOut(e.media), 3, 'today’s can be watched');
  assert.ok(!store.caughtUp(e));
  store.bumpProgress('tv:5');
  store.bumpProgress('tv:5'); // nothing more to watch: stays
  assert.equal(store.getEntry('tv:5').progress, 3);
  assert.ok(store.caughtUp(store.getEntry('tv:5')));
  assert.equal(store.nextEpisodeOn(store.getEntry('tv:5').media), day(3));
  assert.equal(store.saveEntry(running, { status: 'completed' }).progress, 3);
});
