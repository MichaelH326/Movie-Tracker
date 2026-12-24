// The browser extension's own thinking: reading a page's clues, finding the title, and what watching does to the library.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { addEventListener() {} };

const store = await import('../web/js/store.js');
const { DEFAULTS } = await import('../extension/src/prefs.js');
const { isPublic, cleanLink, parseTitle, readClues, videoKey } = await import('../extension/src/clues.js');
const { pick } = await import('../extension/src/pick.js');
const { stoppedAt, applyWatch, putBack, episodeNumber, nextEpisode, atTheEnd, reallyWatched, newEpisodes, toRemind, timeToLook, timeToAskBlind } = await import('../extension/src/rules.js');
const { searchDocs, titleDoc } = await import('../web/js/match.js');

const parsed = (t) => { const { title, year, s, e } = parseTitle(t); return [title, year, s, e]; };

test('titles as sites write them', () => {
  assert.deepEqual(parsed('Watch The Office (US) S02E03 HD'), ['The Office (US)', 0, 2, 3]);
  assert.deepEqual(parsed('Severance Season 1 Episode 4 - The You You Are'), ['Severance', 0, 1, 4]);
  assert.deepEqual(parsed('Severance: Season 2, Episode 10'), ['Severance', 0, 2, 10]);
  assert.deepEqual(parsed('Fargo 1x02'), ['Fargo', 0, 1, 2]);
  assert.deepEqual(parsed('Dune (2021) Full Movie Free Online'), ['Dune', 2021, 0, 0]);
  assert.deepEqual(parsed('Blade Runner 2049'), ['Blade Runner 2049', 0, 0, 0]);
  assert.deepEqual(parsed('1917'), ['1917', 0, 0, 0]);
  assert.deepEqual(parsed('The.Third.Man.1949.1080p.mkv'), ['The Third Man 1949', 0, 0, 0]);
  assert.deepEqual(parsed('S1:E2 Pilot'), ['', 0, 1, 2]);
  assert.deepEqual(parsed('Naruto Episode 12'), ['Naruto', 0, 1, 12]);
  assert.deepEqual(parsed(''), ['', 0, 0, 0]);
});

const page = (more) => ({ host: 'www.example.com', path: '/watch/1', title: '', siteName: '', ogTitle: '', ogType: '', h1: '', player: [], media: {}, ld: [], ...more });

test('clues: structured data, player labels, page titles', () => {
  const ld = readClues(page({ title: 'Stream it now', ld: [JSON.stringify({ '@type': 'TVEpisode', name: 'Pilot', episodeNumber: 3, partOfSeason: { seasonNumber: 2 }, partOfSeries: { name: 'Fargo' } })] }));
  assert.equal(ld.names[0].text, 'Fargo');
  assert.deepEqual([ld.type, ld.s, ld.e], ['tv', 2, 3]);
  const netflix = readClues(page({ host: 'www.netflix.com', title: 'Netflix', player: ['Dark', 'S1:E2 Lies'] }));
  assert.equal(netflix.names[0].text, 'Dark');
  assert.deepEqual([netflix.type, netflix.s, netflix.e], ['tv', 1, 2]);
  assert.equal(readClues(page({ host: 'www.cinema.com', title: 'Spider-Man: Homecoming | Cinema' })).names[0].text, 'Spider-Man: Homecoming');
  const media = readClues(page({ media: { title: 'S1 E2 Lies', artist: 'Dark', album: '' } }));
  assert.equal(media.names[0].text, 'Dark');
  assert.equal(readClues(page({ path: '/film/the-third-man-1949' })).names[0].text, 'the third man 1949');
});

test('clues: how real players and sites dress up a name', () => {
  const first = (more) => { const c = readClues(page(more)); return [c.names[0]?.text, c.s, c.e]; };
  assert.deepEqual(first({ host: 'www.netflix.com', title: 'Netflix', player: ['Stranger Things', 'Stranger Things E3 Chapter Three'] }), ['Stranger Things', 1, 3]);
  assert.deepEqual(first({ host: 'www.netflix.com', title: 'Netflix', labels: ['The Crown', 'S3:E2 Margaretology'] }), ['The Crown', 3, 2]);
  assert.deepEqual(first({ host: 'www.primevideo.com', title: 'Prime Video: Fargo' }), ['Fargo', 0, 0]);
  assert.deepEqual(first({ host: 'app.plex.tv', title: '▶ Breaking Bad - S1 · E2' }), ['Breaking Bad', 1, 2]);
  assert.deepEqual(first({ host: 'www.youtube.com', title: '(3) NIGHT OF THE LIVING DEAD | Full Movie | Horror - YouTube' }).slice(1), [0, 0]);
  const has = (more, text) => assert.ok(readClues(page(more)).names.some((n) => n.text === text), text);
  has({ host: 'www.youtube.com', title: '(3) NIGHT OF THE LIVING DEAD | Full Movie | Horror - YouTube' }, 'NIGHT OF THE LIVING DEAD');
  has({ player: ['Marvel Studios’ Avengers: Endgame'] }, 'Avengers: Endgame');
  has({ player: ['Alien (Director’s Cut)'] }, 'Alien');
  has({ player: ['Spider-Man™: Into the Spider-Verse'] }, 'Spider-Man: Into the Spider-Verse');
});

test('a page that lists many films, or only names itself, gives no clue', () => {
  const list = JSON.stringify([{ '@type': 'Movie', name: 'Dune' }, { '@type': 'Movie', name: 'Heat' }]);
  assert.deepEqual(readClues(page({ title: 'Example', ld: [list, 'not json {'] })).names, []);
  assert.deepEqual(readClues(page({ host: 'www.netflix.com', title: 'Netflix', h1: 'Home' })).names, []);
});

test('the same video has the same key, whatever else is in its address', () => {
  assert.equal(videoKey('https://www.youtube.com/watch?v=abc&t=60s'), videoKey('https://www.youtube.com/watch?t=5&v=abc&list=x'));
  assert.notEqual(videoKey('https://www.youtube.com/watch?v=abc'), videoKey('https://www.youtube.com/watch?v=abd'));
});

const catalog = [
  { id: 'movie:d84', type: 'movie', title: 'Dune', year: 1984, runtime: 137, popularity: 60 },
  { id: 'movie:d21', type: 'movie', title: 'Dune', year: 2021, runtime: 155, popularity: 90 },
  { id: 'movie:home', type: 'movie', title: 'Homecoming', year: 1996, runtime: 105, popularity: 30 },
  { id: 'movie:third', type: 'movie', title: 'The Third Man', year: 1949, runtime: 104, popularity: 70 },
  { id: 'tv:fargo', type: 'tv', title: 'Fargo', year: 2014, runtime: 53, episodes: 51, popularity: 80 },
  { id: 'movie:fargo', type: 'movie', title: 'Fargo', year: 1996, runtime: 98, popularity: 85 },
].map((m) => titleDoc(m));
const search = async (q) => searchDocs(q, catalog).items;
const name = (text, sure = 1, year = 0) => ({ names: [{ text, sure, year }], type: '', s: 0, e: 0 });

test('the length and the year tell films of the same name apart', async () => {
  assert.equal((await pick(name('Dune', 2), search, 136)).media.id, 'movie:d84');
  assert.equal((await pick(name('Dune', 2), search, 156)).media.id, 'movie:d21');
  assert.equal((await pick(name('Dune', 1, 1984), search, 0)).media.id, 'movie:d84');
  assert.equal((await pick(name('the third man 1949', 0), search, 100)).media.id, 'movie:third');
});
test('an episode number means the show, not the film', async () => {
  assert.equal((await pick({ ...name('Fargo'), type: 'tv', s: 1, e: 2 }, search, 52)).media.id, 'tv:fargo');
  assert.equal((await pick(name('Fargo'), search, 97)).media.id, 'movie:fargo');
});
test('no guess rather than a bad one', async () => {
  assert.equal((await pick(name('Homecoming', 1), search, 45)).media, null); // a heading that happens to be a film
  assert.equal((await pick(name('Weekly planning call'), search, 60)).media, null);
  assert.equal((await pick({ names: [], type: '', s: 0, e: 0 }, search, 60)).media, null);
  const { options } = await pick(name('Dun', 2), search, 60);
  assert.ok(options.some((m) => m.title === 'Dune')); // but close names are offered
});

test('when to ask, and when it is over', () => {
  assert.equal(timeToLook({ of: 25 * 60, played: 0 }, DEFAULTS), false);
  assert.equal(timeToLook({ of: 25 * 60, played: 31 }, DEFAULTS), true);
  assert.equal(timeToLook({ of: 40 * 60, played: 0 }, DEFAULTS), true); // loaded is enough
  assert.equal(timeToLook({ of: 45 * 60, played: 0 }, { ...DEFAULTS, limit: 60 }), false);
  assert.equal(timeToLook({ of: 25 * 60, played: 99 }, { ...DEFAULTS, shorter: false }), false);
  assert.equal(timeToAskBlind({ host: 'www.youtube.com', of: 25 * 60, played: 80 }, DEFAULTS), false);
  assert.equal(timeToAskBlind({ host: 'www.netflix.com', of: 25 * 60, played: 80 }, DEFAULTS), true);
  assert.equal(timeToAskBlind({ host: 'www.youtube.com', of: 41 * 60, played: 0, heard: 1 }, DEFAULTS), false); // its name may still come
  assert.equal(timeToAskBlind({ host: 'www.youtube.com', of: 41 * 60, played: 0, heard: 2 }, DEFAULTS), true);
  assert.equal(atTheEnd({ at: 5500, of: 6000, state: 'playing' }), false);
  assert.equal(atTheEnd({ at: 5500, of: 6000, state: 'left' }), true);
  assert.equal(atTheEnd({ at: 5800, of: 6000, state: 'playing' }), true);
  assert.equal(reallyWatched({ played: 200, of: 6000 }), false);
});

const movie = { id: 'movie:1', type: 'movie', title: 'Test Movie', year: 2020, runtime: 100 };
const show = { id: 'tv:2', type: 'tv', title: 'Test Show', runtime: 30, episodes: 5, seasonList: [{ n: 1, episodes: 3 }, { n: 2, episodes: 2 }] };
beforeEach(() => { store.clearAll(); store.updateSettings({ showsEnabled: true }); });

test('a film goes from planned to watching to watched, with where they stopped', () => {
  store.saveEntry(movie, { status: 'planning' });
  applyWatch(store, { media: movie, at: 1200, of: 6000 });
  let e = store.getEntry(movie.id);
  assert.equal(e.status, 'watching');
  assert.deepEqual([e.resume.at, e.resume.of], [1200, 6000]);
  e = applyWatch(store, { media: movie, at: 5900, of: 6000, finished: true });
  assert.equal(e.status, 'completed');
  assert.equal(e.finishedAt, store.today());
  assert.equal(e.resume, undefined);
});
test('seeing a film again keeps it watched and counts once', () => {
  store.saveEntry(movie, { status: 'completed', finishedAt: '2020-01-01', score: 80 });
  applyWatch(store, { media: movie, at: 1200, of: 6000 });
  assert.equal(store.getEntry(movie.id).status, 'completed');
  applyWatch(store, { media: movie, at: 5900, of: 6000, finished: true });
  applyWatch(store, { media: movie, at: 5950, of: 6000, finished: true });
  assert.deepEqual([store.getEntry(movie.id).rewatches, store.getEntry(movie.id).score], [1, 80]);
});
test('episodes count across seasons, and the last one completes the show', () => {
  assert.equal(episodeNumber(show, 2, 1), 4);
  assert.equal(episodeNumber({ episodeList: [{ s: 1, e: 1 }, { s: 1, e: 2 }, { s: 2, e: 1 }] }, 2, 1), 3);
  assert.equal(episodeNumber({}, 3, 1), 0);
  assert.deepEqual(nextEpisode(show, 3), { s: 2, e: 1 });
  applyWatch(store, { media: show, n: 4, s: 2, e: 1, at: 600, of: 1800 });
  assert.deepEqual([store.getEntry(show.id).progress, store.getEntry(show.id).resume.e], [3, 1]); // the three before it
  applyWatch(store, { media: show, n: 4, s: 2, e: 1, finished: true });
  assert.deepEqual([store.getEntry(show.id).progress, store.getEntry(show.id).resume], [4, undefined]);
  applyWatch(store, { media: show, n: 2, s: 1, e: 2, finished: true }); // an old episode again
  assert.equal(store.getEntry(show.id).progress, 4);
  applyWatch(store, { media: show, n: 5, s: 2, e: 2, finished: true });
  assert.equal(store.getEntry(show.id).status, 'completed');
});
test('where someone stopped is offered only when it fits', () => {
  const r = { at: 3000, of: 6000 };
  assert.equal(stoppedAt(r, { at: 10, of: 6010 }), 3000);
  assert.equal(stoppedAt(r, { at: 2950, of: 6000 }), 0); // the site remembered
  assert.equal(stoppedAt(r, { at: 10, of: 7200 }), 0); // another cut
  assert.equal(stoppedAt({ ...r, s: 1, e: 2 }, { at: 10, of: 6000, s: 1, e: 3 }), 0);
  assert.equal(stoppedAt({ ...r, s: 1, e: 2 }, { at: 10, of: 6000, s: 1, e: 2 }), 3000);
  assert.equal(stoppedAt(undefined, { at: 10, of: 6000 }), 0);
});
test('a new episode counts once they had seen them all, until they have looked or watched it', () => {
  const at = (out, seen) => [{ id: 'tv:a', out, seen }];
  let s = newEpisodes({}, at(8, 3));
  assert.equal(s['tv:a'].isNew, false); // in the middle of it
  s = newEpisodes(s, at(9, 3));
  assert.equal(s['tv:a'].isNew, false);
  s = newEpisodes(newEpisodes(s, at(9, 9)), at(10, 9));
  assert.deepEqual([s['tv:a'].isNew, s['tv:a'].told], [true, false]);
  s = newEpisodes({ 'tv:a': { ...s['tv:a'], told: true } }, at(10, 9));
  assert.deepEqual([s['tv:a'].isNew, s['tv:a'].told], [true, true]);
  assert.equal(newEpisodes(s, at(11, 9))['tv:a'].told, false); // and another
  assert.equal(newEpisodes(s, at(10, 10))['tv:a'].isNew, false);
  assert.deepEqual(newEpisodes(s, []), {});
});
test('only addresses anyone can open are shared, and no front pages', () => {
  for (const url of ['https://www.netflix.com/watch/81234567?trackId=1', 'https://a.example.co.uk/film/x', 'https://www.youtube.com/watch?v=abc']) assert.equal(isPublic(videoKey(url)), true, url);
  for (const url of ['http://localhost/film', 'http://192.168.1.4/film', 'http://media.example.com:8096/web/#/details?id=1', 'http://nas/film', 'http://nas.local/film', 'http://[::1]/film', 'https://example.com/', 'http://tv.lan/x']) assert.equal(isPublic(videoKey(url)), false, url);
});
test('the page comes along with the title, and goes when it is finished', () => {
  const film = { id: 'movie:Q9', type: 'movie', title: 'Linked', year: 2000 }, link = 'https://tv.example.com/watch/9';
  applyWatch(store, { media: film, at: 600, of: 6000, link });
  assert.equal(store.getEntry(film.id).link, link);
  applyWatch(store, { media: film, at: 900, of: 6000 }); // switched off since
  assert.equal(store.getEntry(film.id).link, link);
  applyWatch(store, { media: film, finished: true, link });
  assert.equal(store.getEntry(film.id).link, undefined);
  const tv = { id: 'tv:tvm9', type: 'tv', title: 'Linked show', episodes: 3 };
  applyWatch(store, { media: tv, n: 1, s: 1, e: 1, finished: true, link });
  assert.equal(store.getEntry(tv.id).link, link); // on to the next episode from there
  applyWatch(store, { media: tv, n: 3, s: 1, e: 3, finished: true, link });
  assert.equal(store.getEntry(tv.id).link, undefined);
  for (const id of [film.id, tv.id]) store.removeEntry(id);
});
test('a link from a file or another device is a web page or nothing', () => {
  const e = (link) => ({ id: 'movie:Q1', status: 'watching', score: 0, media: { id: 'movie:Q1', title: 'A' }, link });
  const kept = (link) => store.usableEntries({ 'movie:Q1': e(link) })['movie:Q1'].link;
  assert.equal(kept('https://a.example/x'), 'https://a.example/x');
  for (const bad of ['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 7, {}, `https://a.example/${'x'.repeat(1000)}`]) assert.equal(kept(bad), undefined);
});
test('saved links leave out what would let someone else in', () => {
  assert.equal(cleanLink('https://me:pw@tv.example.com/w/1?ep=2&token=abc&X-Plex-Token=x&api_key=1#t=5'), 'https://tv.example.com/w/1?ep=2#t=5');
  assert.equal(cleanLink('http://10.0.0.2:8096/web/#/details?id=4&api_key=secret'), 'http://10.0.0.2:8096/web/#/details?id=4');
  assert.equal(cleanLink('http://10.0.0.2:8096/web/#/details?api_key=secret&id=4'), 'http://10.0.0.2:8096/web/#/details?id=4');
  assert.equal(cleanLink('file:///home/me/film.mkv'), '');
});
test('reminders: after some days, a week apart, three times, and anew once they went on', () => {
  const day = 864e5, now = 1000 * day, a = { id: 'a', since: now - 4 * day };
  assert.equal(toRemind([{ id: 'x', since: now - day }], {}, 3, now), null);
  assert.equal(toRemind([{ id: 'x', since: now - day }, a], {}, 3, now), a);
  assert.equal(toRemind([a], { a: { since: a.since, at: now - day, n: 1 } }, 3, now), null);
  assert.equal(toRemind([a], { a: { since: a.since, at: now - 8 * day, n: 1 } }, 3, now), a);
  assert.equal(toRemind([a], { a: { since: a.since, at: now - 8 * day, n: 3 } }, 3, now), null);
  assert.equal(toRemind([a], { a: { since: a.since - 9 * day, at: now - 5 * day, n: 3 } }, 3, now), a);
});
test('undo puts a title back as it was', () => {
  store.saveEntry(movie, { status: 'planning', notes: 'from Ana' });
  const before = structuredClone(store.getEntry(movie.id));
  applyWatch(store, { media: movie, at: 5900, of: 6000, finished: true });
  putBack(store, movie.id, before);
  const e = store.getEntry(movie.id);
  assert.deepEqual([e.status, e.finishedAt, e.startedAt, e.notes], ['planning', '', '', 'from Ana']);
  store.clearAll();
  applyWatch(store, { media: movie, at: 100, of: 6000 });
  putBack(store, movie.id, null);
  assert.equal(store.getEntry(movie.id), null);
});
test('finishing by hand forgets where they stopped', () => {
  applyWatch(store, { media: movie, at: 1200, of: 6000 });
  store.saveEntry(movie, { score: 70 });
  assert.equal(store.getEntry(movie.id).resume.at, 1200);
  store.saveEntry(movie, { status: 'completed' });
  assert.equal(store.getEntry(movie.id).resume, undefined);
});
