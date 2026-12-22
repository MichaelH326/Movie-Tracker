// Genres: an index of every genre and subgenre as poster tiles (plus decades), and a page per genre with rows of
// its most popular, highest-rated and newest titles and links to related subgenres.
import { getSettings, getEntries } from '../store.js';
import { h, icon, shelf, onImageFail, emptyState } from '../ui.js';
import { genres, discover, provider } from '../api.js';
import { typeSwitch } from './browse.js';
import { tint, tintIfKnown } from '../tint.js';

const genreHref = (name, type) => `#/genre/${encodeURIComponent(name)}${type === 'tv' ? '?type=tv' : ''}`;
const plural = (n, type) => `${n.toLocaleString()} ${type === 'tv' ? (n === 1 ? 'show' : 'shows') : (n === 1 ? 'movie' : 'movies')}`;
const DECADES = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950, 1940, 1930, 1920];

/** A tile: the genre's three best-known posters fanned on the right, name and count on the left. */
export function genreTile(g, type, size = '') {
  const spares = [...(g.spares || [])]; // most popular first, so probably loaded already by another tile
  return tintIfKnown(h(`a.genre-tile.film${size ? '.' + size : ''}`, { href: genreHref(g.name, type) },
    h('span.gt-fan', { 'aria-hidden': 'true' }, (g.posters || []).slice(0, 3).reverse().map((src) => { const img = h('img', { src, alt: '', loading: 'lazy' }); onImageFail(img, () => { const spare = spares.shift(); if (!spare) { img.remove(); return; } img.addEventListener('error', () => img.remove(), { once: true }); img.src = spare; }); return img; })),
    h('span.gt-text', h('span.gt-name', g.name), g.count ? h('span.gt-count', plural(g.count, type)) : null)), g.posters || []);
}

/** Big films belong to many genres, so a page of tiles would repeat them: each tile shows posters not used yet if it can. */
export function varied(list) {
  const used = new Map();
  return list.map((g) => {
    const posters = [...(g.posters || [])].map((src, i) => [src, (used.get(src) || 0) * 10 + i]).sort((a, b) => a[1] - b[1]).slice(0, 2).map(([src]) => src);
    for (const src of posters) used.set(src, (used.get(src) || 0) + 1);
    return { ...g, posters, spares: (g.posters || []).filter((src) => !posters.includes(src)) };
  });
}

export default async function genresView({ query }) {
  const showsOn = getSettings().showsEnabled;
  const type = showsOn && query.type === 'tv' ? 'tv' : 'movie';
  const all = await genres(type);
  const broad = all.filter((g) => g.kind !== 'subgenre');
  const subs = all.filter((g) => g.kind === 'subgenre' && g.count >= 3).sort((a, b) => b.count - a.count);
  const page = h('div.page.genres-page',
    h('header.page-head', h('h1', 'Genres'), typeSwitch(type, (t) => `#/genres${t === 'tv' ? '?type=tv' : ''}`)),
    h('section.shelf', h('div.genre-grid', varied(broad).map((g) => genreTile(g, type)))));
  if (subs.length) page.append(h('section.shelf', h('header.shelf-head', h('h2', 'Subgenres')), h('div.genre-grid.small', subs.map((g) => genreTile(g, type, 'small')))));
  if (provider() !== 'tmdb') {
    page.append(h('section.shelf', h('header.shelf-head', h('h2', 'By decade')),
      h('div.decade-row', DECADES.map((d) => h('a.decade-tile', { href: `#/browse?${type === 'tv' ? 'type=tv&' : ''}decade=${d}` },
        h('strong', `${d}s`))))));
  }
  return page;
}

export async function genreView({ params: [raw], query }) {
  const name = decodeURIComponent(raw);
  const showsOn = getSettings().showsEnabled;
  const type = showsOn && query.type === 'tv' ? 'tv' : 'movie';
  const all = await genres(type);
  const g = all.find((x) => x.name === name);
  if (!g) return h('div.page', h('header.page-head', h('h1', name)), emptyState(`No ${type === 'tv' ? 'shows' : 'movies'} in this genre yet.`, h('a.btn-ghost', { href: '#/genres' }, 'All genres')));
  const id = g.id;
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

  const hero = tint(h('section.genre-hero.film',
    h('div.container.genre-hero-inner',
      h('div.gh-text',
        h('a.gh-back', { href: `#/genres${type === 'tv' ? '?type=tv' : ''}` }, icon('chevron'), 'All genres'),
        h('h1.gh-title', name),
        h('p.gh-count', g.kind === 'subgenre' ? `Subgenre · ${plural(g.count, type)}` : plural(g.count, type),
          mine > 0 && h('a', { href: `#/list?${type === 'tv' ? 'type=tv&' : ''}genre=${encodeURIComponent(name)}` }, `${mine} in your library`)),
        related.length ? h('div.gh-related', h('span.muted', 'Often with'), related.map((r) => h('a', { href: genreHref(r.name, type) }, r.name))) : null,
        h('div.gh-actions', h('a.btn', { href: browseHref() }, 'Browse all'), typeSwitch(type, (t) => genreHref(name, t)))),
      h('div.gh-fan', { 'aria-hidden': 'true' }, (g.posters || []).slice(0, 3).reverse().map((src) => h('img', { src, alt: '', onerror: (e) => e.target.remove() }))))), g.posters?.[0]);

  const page = h('div.page.genre-page');
  page.append(shelf('Most popular', popular.items, browseHref()));
  if (rated.items.some((m) => m.rating)) page.append(shelf('Highest rated', rated.items.filter((m) => m.rating), browseHref('&sort=rating')));
  page.append(shelf('Recently released', recent.items, browseHref('&sort=newest&status=released')));
  page.append(h('section.shelf', h('header.shelf-head', h('h2', 'By decade')),
    h('div.decade-row', DECADES.map((d) => h('a.decade-tile', { href: browseHref(`&decade=${d}`) }, h('strong', `${d}s`))))));
  return h('div.genre-root', hero, page);
}
