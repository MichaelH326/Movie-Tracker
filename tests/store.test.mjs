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
