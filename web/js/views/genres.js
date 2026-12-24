// Genres: their names, and a page for each with its most popular, highest rated and newest titles.
import { getSettings, getEntries } from '../store.js';
import { h, icon, shelf, fold, emptyState } from '../ui.js';
import { genres, discover, provider, sectionsFor } from '../api.js';
import { typeSwitch } from './browse.js';

const genreHref = (name, type) => `#/genre/${encodeURIComponent(name)}${type === 'tv' ? '?type=tv' : ''}`;
const DECADES = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950, 1940, 1930, 1920];

export default async function genresView({ query }) {
  const showsOn = getSettings().showsEnabled;
  const type = showsOn && query.type === 'tv' ? 'tv' : 'movie';
  const all = await genres(type);
  const broad = all.filter((g) => g.kind !== 'subgenre' && g.kind !== 'language');
  const subs = all.filter((g) => g.kind === 'subgenre' && g.count >= 3).sort((a, b) => b.count - a.count);
  const spoken = all.filter((g) => g.kind === 'language' && g.count >= 10).sort((a, b) => b.count - a.count);
  const names = (list) => h('div.name-list', list.map((g) => h('a', { href: genreHref(g.name, type) }, g.name)));
  return h('div.page.genres-page',
    h('header.page-head', h('h1', 'Genres'), typeSwitch(type, (t) => `#/genres${t === 'tv' ? '?type=tv' : ''}`)),
    names(broad),
    subs.length ? fold('subgenres', 'More genres', names(subs)) : null,
    spoken.length ? fold('languages', 'By language', names(spoken)) : null,
    provider() !== 'tmdb' ? fold('decades', 'By decade', h('div.name-list', DECADES.map((d) => h('a', { href: `#/browse?${type === 'tv' ? 'type=tv&' : ''}decade=${d}` }, `${d}s`)))) : null,
    sectionsFor(type).some((s) => s.key === 'classics') && link(`#/browse?${type === 'tv' ? 'type=tv&' : ''}section=classics`, 'Classics'),
    link(`#/browse${type === 'tv' ? '?type=tv' : ''}`, type === 'tv' ? 'All shows' : 'All movies'));
}
const link = (href, label) => h('a.fold-link', { href }, label, icon('chevron'));

export async function genreView({ params: [raw], query }) {
  let name = raw;
  try { name = decodeURIComponent(raw); } catch { /* a mangled link: no genre is called that */ }
  const showsOn = getSettings().showsEnabled;
  let type = showsOn && query.type === 'tv' ? 'tv' : 'movie', all = await genres(type);
  if (showsOn && !query.type && !all.some((x) => x.name === name)) { type = 'tv'; all = await genres(type); } // only shows are Reality
  const g = all.find((x) => x.name === name);
  if (!g) return h('div.page', h('header.page-head', h('h1', name)), emptyState(`No ${type === 'tv' ? 'shows' : 'movies'} in this genre yet.`, h('a.btn-ghost', { href: '#/genres' }, 'All genres')));
  const id = g.id, both = showsOn && (await genres(type === 'tv' ? 'movie' : 'tv').catch(() => all)).some((x) => x.name === name);
  const mine = getEntries({ type }).filter((e) => e.media.genres?.includes(name)).length;
  const [popular, rated, recent] = await Promise.all([
    discover(type, { genre: id, sort: 'popularity', page: 1 }),
    discover(type, { genre: id, sort: 'rating', page: 1 }),
    discover(type, { genre: id, sort: 'newest', status: 'released', page: 1 }),
  ].map((p) => p.catch(() => ({ items: [] }))));

  // Related: the genres and subgenres its most popular titles share most often.
  const freq = new Map();
  for (const m of popular.items) for (const x of [...(m.genres || []), ...(m.subgenres || [])]) if (x !== name) freq.set(x, (freq.get(x) || 0) + 1);
  const related = [...freq].sort((a, b) => b[1] - a[1]).map(([x]) => all.find((y) => y.name === x)).filter(Boolean).slice(0, 10);
  const browseHref = (extra = '') => `#/browse?${type === 'tv' ? 'type=tv&' : ''}genre=${encodeURIComponent(name)}${extra}`;

  const page = h('div.page.genre-page',
    h('header.page-head', h('h1', name), both ? typeSwitch(type, (t) => genreHref(name, t)) : null),
    mine > 0 && h('p.muted', h('a.link', { href: `#/list?${type === 'tv' ? 'type=tv&' : ''}genre=${encodeURIComponent(name)}` }, `${mine} in your library`)));
  page.append(shelf('Popular', popular.items, browseHref()));
  if (rated.items.some((m) => m.rating)) page.append(shelf('Highest rated', rated.items.filter((m) => m.rating), browseHref('&sort=rating')));
  page.append(shelf('New', recent.items, browseHref('&sort=newest&status=released')));
  if (related.length) page.append(fold('related', 'Similar genres', h('div.name-list', related.map((r) => h('a', { href: genreHref(r.name, type) }, r.name)))));
  page.append(fold('decades', 'By decade', h('div.name-list', DECADES.map((d) => h('a', { href: browseHref(`&decade=${d}`) }, `${d}s`)))));
  return page;
}
