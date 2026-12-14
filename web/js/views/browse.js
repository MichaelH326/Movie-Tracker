import { getSettings } from '../store.js';
import { h, shelf, cardGrid } from '../ui.js';
import { SECTIONS, section, genres, discover, isLive } from '../api.js';

/** Movies | Shows switch, shown only when shows are enabled. */
export function typeSwitch(current, hrefFor) {
  if (!getSettings().showsEnabled) return null;
  return h('div.segmented', { role: 'tablist', 'aria-label': 'Media type' },
    [['movie', 'Movies'], ['tv', 'Shows']].map(([t, label]) =>
      h(`a${current === t ? '.on' : ''}`, { href: hrefFor(t), role: 'tab', 'aria-selected': String(current === t) }, label)));
}

const SORTS = {
  movie: [['popularity.desc', 'Popularity'], ['vote_average.desc', 'Rating'], ['primary_release_date.desc', 'Newest'], ['title.asc', 'Title']],
  tv: [['popularity.desc', 'Popularity'], ['vote_average.desc', 'Rating'], ['first_air_date.desc', 'Newest'], ['name.asc', 'Title']],
};

export default async function browse({ query }) {
  const type = getSettings().showsEnabled && query.type === 'tv' ? 'tv' : 'movie';
  let genre = query.genre || '';
  const sort = query.sort || '';
  const sectionKey = query.section || '';
  const page = Math.max(1, Number(query.page) || 1);
  const href = (patch) => {
    const p = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return '#/browse' + (p.toString() ? '?' + p : '');
  };

  const gs = await genres(type);
  // Genre links from title pages use names; TMDB filters by id.
  const byName = gs.find((g) => g.name === genre);
  if (byName) genre = String(byName.id);
  const genreSel = h('select', { 'aria-label': 'Genre', onchange: (e) => (location.hash = href({ genre: e.target.value, section: '', page: '' })) },
    h('option', { value: '' }, 'All genres'), gs.map((g) => h('option', { value: g.id, selected: String(g.id) === genre }, g.name)));
  const sortSel = h('select', { 'aria-label': 'Sort', onchange: (e) => (location.hash = href({ sort: e.target.value, section: '', page: '' })) },
    h('option', { value: '' }, 'Sort by…'), SORTS[type].map(([v, l]) => h('option', { value: v, selected: v === sort }, l)));

  const root = h('div.page',
    h('header.page-head',
      h('h1', type === 'tv' ? 'Browse shows' : 'Browse movies'),
      typeSwitch(type, (t) => `#/browse?type=${t}`),
      h('div.filters', genreSel, sortSel)));

  const pager = (totalPages) => totalPages > 1 && h('nav.pager', { 'aria-label': 'Pages' },
    page > 1 && h('a.btn-ghost', { href: href({ page: page - 1 }) }, 'Previous'),
    h('span.muted', `Page ${page} of ${totalPages}`),
    page < totalPages && h('a.btn-ghost', { href: href({ page: page + 1 }) }, 'Next'));

  // Filtered or single-section view: a full grid with paging.
  if (genre || sort || sectionKey) {
    const res = sectionKey ? await section(type, sectionKey, page) : await discover(type, { genre, sort: sort || 'popularity.desc', page });
    const title = sectionKey ? SECTIONS[type].find((s) => s.key === sectionKey)?.title : null;
    root.append(title ? h('h2.section-title', title) : null, cardGrid(res.items, 'No titles match these filters.'), pager(res.totalPages));
    return root;
  }

  // Landing: shelves. The demo catalog is small, so show it as one grid instead.
  if (!isLive()) {
    const { items } = await section(type, 'popular');
    root.append(cardGrid(items));
    return root;
  }
  const results = await Promise.allSettled(SECTIONS[type].map((s) => section(type, s.key)));
  results.forEach((r, i) => {
    const s = SECTIONS[type][i];
    if (r.status === 'fulfilled') root.append(shelf(s.title, r.value.items, href({ section: s.key })));
  });
  return root;
}
