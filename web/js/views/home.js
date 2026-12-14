import { getEntries, getEntry, getActivity, getSettings, statusLabel, saveEntry } from '../store.js';
import { h, icon, poster, titleHref, shelf, metaLine, progressBar, plusOne, formatScore, paletteFor, toast, runtime } from '../ui.js';
import { section, sectionsFor, provider } from '../api.js';
import { libraryStats } from './stats.js';

function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const units = [[60, 'm'], [24, 'h'], [7, 'd'], [4.35, 'w'], [12, 'mo'], [Infinity, 'y']];
  let v = s / 60;
  for (const [n, u] of units) {
    if (v < n) return `${Math.floor(v)}${u} ago`;
    v /= n;
  }
}

export default async function home() {
  const { showsEnabled } = getSettings();
  const entries = getEntries();
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  const watchingShows = entries.filter((e) => e.status === 'watching' && e.media.type === 'tv').sort(byUpdated);
  const watchingMovies = entries.filter((e) => e.status === 'watching' && e.media.type === 'movie').sort(byUpdated);
  const planning = entries.filter((e) => e.status === 'planning').sort((a, b) => b.createdAt - a.createdAt);
  const activity = getActivity(12);
  const st = libraryStats(entries);

  const page = h('div.page.home');

  if (provider() === 'demo') {
    page.append(h('div.notice',
      h('div', h('strong', 'Demo catalog.'), ' Browsing a small built-in set of titles. Connect a Reeltrack catalog server to browse every movie',
        showsEnabled ? ' and show' : '', '.'),
      h('a.btn.small', { href: '#/settings' }, 'Settings')));
  }

  // Spotlight: a well-known title that isn't in the library yet (changes daily).
  try {
    const [ms] = sectionsFor('movie');
    const { items } = await section('movie', ms.key);
    const pool = items.filter((m) => !getEntry(m.id) && m.overview).slice(0, 20);
    if (pool.length) page.append(spotlight(pool[new Date().getDate() % pool.length]));
  } catch { /* the shelves below report errors */ }

  // Summary strip: the numbers MAL/AniList users check first.
  page.append(h('section.summary',
    [
      ['Watched', st.completed],
      ['Hours', st.hours.toFixed(0)],
      ['Mean score', st.mean ? formatScore(st.mean) : '–'],
      ['Planned', st.byStatus.planning || 0],
    ].map(([label, value]) => h('div.stat', h('div.stat-value', value), h('div.stat-label', label)))));

  if (!entries.length) {
    page.append(h('section.onboard',
      h('h1', 'Start your library'),
      h('p', 'Track what you’ve watched, score it, and keep a list of what’s next. Everything is saved in this browser.'),
      h('div.row', h('a.btn', { href: '#/browse' }, 'Browse movies'), h('a.btn-ghost', { href: '#/settings' }, showsEnabled ? 'Settings' : 'Turn on shows'))));
  }

  const continueItems = [...watchingShows, ...watchingMovies];
  if (continueItems.length) {
    page.append(h('section.shelf',
      h('header.shelf-head', h('h2', 'Continue watching'), h('a.more', { href: '#/list?status=watching' }, 'See all')),
      h('div.continue', continueItems.slice(0, 8).map((e) =>
        h('a.continue-item', { href: titleHref(e.media) },
          poster(e.media, 'sm'),
          h('div.continue-body',
            h('div.continue-title', e.media.title),
            h('div.muted', metaLine(e.media)),
            e.media.type === 'tv' && progressBar(e)),
          e.media.type === 'tv' ? plusOne(e) : h('span.muted.small', statusLabel(e.status, 'movie')))))));
  }

  const cols = h('div.home-cols');
  const left = h('div');
  if (planning.length) left.append(shelf('Up next', planning.slice(0, 12).map((e) => e.media), '#/list?status=planning'));

  // Something to discover even with an empty library.
  try {
    const [ms] = sectionsFor('movie');
    const { items } = await section('movie', ms.key);
    left.append(shelf(provider() === 'demo' ? 'Movies' : `${ms.title} movies`, items.slice(0, 12), '#/browse'));
    if (showsEnabled) {
      const [ts] = sectionsFor('tv');
      const tv = await section('tv', ts.key);
      left.append(shelf(provider() === 'demo' ? 'Shows' : `${ts.title} shows`, tv.items.slice(0, 12), '#/browse?type=tv'));
    }
  } catch (err) {
    left.append(h('p.empty', `Couldn’t load trending titles: ${err.message}`));
  }

  const feed = h('aside.feed',
    h('h2', 'Activity'),
    activity.length
      ? h('ol.feed-list', activity.map((a) => h('li',
          h('a', { href: `#/title/${a.id}` }, poster({ title: a.title, poster: a.poster, genres: a.genres, year: a.year }, 'xs')),
          h('div', h('div', h('a.feed-title', { href: `#/title/${a.id}` }, a.title)), h('div.muted.small', a.text, ' · ', timeAgo(a.ts))))))
      : h('p.empty', 'Your updates will show up here.'));

  cols.append(left, feed);
  page.append(cols);
  return page;
}

function spotlight(m) {
  const [bg, ac] = paletteFor(m);
  const facts = [m.year, m.type === 'tv' ? (m.episodes ? `${m.episodes} episodes` : 'Series') : m.runtime ? runtime(m.runtime) : null, m.director && `Dir. ${m.director.split(', ')[0]}`].filter(Boolean);
  return h('section.spotlight', { style: { '--hero-bg': bg, '--hero-ac': ac } },
    h('a.spotlight-art', { href: titleHref(m), 'aria-label': m.title }, poster(m)),
    h('div.spotlight-body',
      h('div.eyebrow', 'Spotlight'),
      h('h2.spotlight-title', h('a', { href: titleHref(m) }, m.title)),
      h('div.facts', facts.join(' · ')),
      m.genres?.length ? h('div.tags', m.genres.map((g) => h('span.tag', g))) : null,
      h('p.spotlight-text', m.overview),
      h('div.row',
        h('button.btn', { type: 'button', onclick: () => { saveEntry(m, { status: 'planning' }); toast(`Added “${m.title}” to Plan to watch`); } }, icon('plus'), 'Plan to watch'),
        h('a.btn-ghost', { href: titleHref(m) }, 'Details'))));
}
