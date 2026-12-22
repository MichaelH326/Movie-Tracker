// Browse, after AniList's search page: a labelled filter bar (genre, year, status, sort, format), active-filter
// chips, then either section rows or a results grid. Finding something by name is the search box's job (search.js).
import { getSettings } from '../store.js';
import { h, icon, shelf, card, cardGrid, loadPages, showMore } from '../ui.js';
import { genreTile, varied } from './genres.js';
import { sectionsFor, sortsFor, section, genres, discover, provider } from '../api.js';

/** Movies | Shows switch, shown only when shows are enabled. */
export function typeSwitch(current, hrefFor) {
  if (!getSettings().showsEnabled) return null;
  return h('div.segmented', { role: 'tablist', 'aria-label': 'Media type' },
    [['movie', 'Movies'], ['tv', 'Shows']].map(([t, label]) =>
      h(`a${current === t ? '.on' : ''}`, { href: hrefFor(t), role: 'tab', 'aria-selected': String(current === t) }, label)));
}

let filtersOpen = false; // on phones the menus stay away until asked for, as in Library

const STATUS = {
  movie: [['released', 'Released'], ['upcoming', 'Upcoming']],
  tv: [['airing', 'Airing'], ['released', 'Started']],
};

export default async function browse({ query }) {
  // Browse once had its own search box; old links to its results open the search page.
  if (query.q) { location.replace(`#/search?q=${encodeURIComponent(query.q)}`); return h('div.page'); }
  const showsOn = getSettings().showsEnabled;
  const type = showsOn && query.type === 'tv' ? 'tv' : 'movie';
  let genre = query.genre || '';
  const { sort = '', section: sectionKey = '', year = '', decade = '', status = '' } = query;
  const href = (patch) => {
    const p = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return '#/browse' + (p.toString() ? '?' + p : '');
  };
  const go = (patch) => { location.hash = href({ ...patch, section: '', page: '' }); };

  const gs = await genres(type);
  const byName = gs.find((g) => g.name === genre); // title pages link genres by name; TMDB filters by id
  if (byName) genre = String(byName.id);
  const genreName = gs.find((g) => String(g.id) === genre)?.name || genre;

  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: thisYear + 2 - 1920 }, (_, i) => thisYear + 1 - i);
  const field = (label, control) => h('label.filter', h('span.filter-label', label), control);
  const select = (name, value, options, placeholder) => h('select', { 'aria-label': name, onchange: (e) => go({ [name]: e.target.value }) },
    h('option', { value: '' }, placeholder), options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
  // Genres first, then subgenres in their own group.
  const genreSelect = () => h('select', { 'aria-label': 'genre', onchange: (e) => go({ genre: e.target.value }) },
    h('option', { value: '' }, 'Any genre'),
    gs.filter((g) => g.kind !== 'subgenre').map((g) => h('option', { value: g.id, selected: String(g.id) === genre }, g.name)),
    gs.some((g) => g.kind === 'subgenre') ? h('optgroup', { label: 'Subgenres' },
      gs.filter((g) => g.kind === 'subgenre').map((g) => h('option', { value: g.id, selected: String(g.id) === genre }, g.name))) : null);
  // Year select: decades first ("1990s"), then single years.
  const yearValue = decade ? `d${decade}` : year;
  const yearSelect = () => h('select', { 'aria-label': 'year', onchange: (e) => { const v = e.target.value; go(v.startsWith('d') ? { decade: v.slice(1), year: '' } : { year: v, decade: '' }); } },
    h('option', { value: '' }, 'Any year'),
    h('optgroup', { label: 'Decades' }, [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950, 1940, 1930, 1920].map((d) => h('option', { value: `d${d}`, selected: yearValue === `d${d}` }, `${d}s`))),
    h('optgroup', { label: 'Years' }, years.map((y) => h('option', { value: y, selected: String(y) === yearValue }, y))));

  const active = [
    genre && ['genre', genreName], year && ['year', year], decade && ['decade', `${decade}s`],
    status && ['status', STATUS[type].find(([v]) => v === status)?.[1] || status],
    sort && ['sort', sortsFor(type).find(([v]) => v === sort)?.[1] || sort],
  ].filter(Boolean);
  const bar = h(`div.filter-bar${filtersOpen || active.length ? '.open' : ''}`,
    h('div.filter-chips',
      field('Genres', genreSelect()),
      field('Year', yearSelect()),
      field('Status', select('status', status, STATUS[type], 'Any status')),
      field('Sort', select('sort', sort, sortsFor(type), 'Popularity'))));

  const chips = active.length ? h('div.active-filters', active.map(([k, label]) => h('a.filter-chip', { href: href({ [k]: '', page: '' }), title: 'Remove filter' }, label, icon('x'))),
    h('a.clear-all', { href: href({ genre: '', year: '', decade: '', status: '', sort: '', page: '' }) }, 'Clear all')) : null;

  const root = h('div.page.browse', h('header.page-head', h('h1', 'Browse'), typeSwitch(type, (t) => href({ type: t, genre: '', page: '' })),
    h('button.btn-ghost.small.filter-toggle', { type: 'button', hidden: active.length > 0, 'aria-expanded': String(filtersOpen), onclick: (e) => {
      filtersOpen = bar.classList.toggle('open');
      e.currentTarget.setAttribute('aria-expanded', String(filtersOpen));
    } }, icon('filter'), 'Filters')),
    bar, chips);
  // With no filters, Browse opens with the genres; decades are in the Year filter.
  const filtered = genre || sort || year || decade || status || sectionKey;
  if (!filtered) {
    const tq = type === 'tv' ? '?type=tv' : '';
    const broad = gs.filter((g) => g.kind !== 'subgenre' && (g.count ?? 1)).sort((a, b) => (b.count || 0) - (a.count || 0));
    if (broad.length) root.append(h('section.shelf',
      h('header.shelf-head', h('h2', 'Genres'), h('a.more', { href: `#/genres${tq}` }, 'View all', icon('chevron'))),
      h('div.rail-body', h('div.rail-track.genre-track', varied(broad).map((g) => genreTile(g, type))))));
  } // h() skips null children

  if (genre || sort || year || decade || status || sectionKey) {
    const load = (page) => (sectionKey
      ? section(type, sectionKey, page)
      : discover(type, { genre, sort: sort || sortsFor(type)[0][0], page, year, decade, status }));
    const res = await loadPages(load, query.page);
    const grid = cardGrid(res.items, 'No titles match these filters.');
    const title = sectionKey ? sectionsFor(type).find((s) => s.key === sectionKey)?.title : null;
    // append() would print null/false, so drop the parts that don't apply.
    root.append(...[
      title && h('h2.section-title', title),
      res.total > 1 && h('p.result-count', `${res.total.toLocaleString()} titles`),
      grid,
      showMore({ ...res, load, add: (items) => grid.append(...items.map(card)), hrefFor: (page) => href({ page }) }),
    ].filter(Boolean));
    return root;
  }

  if (provider() === 'demo') {
    root.append(cardGrid((await section(type, 'popular')).items));
    return root;
  }
  const secs = sectionsFor(type);
  const results = await Promise.allSettled(secs.map((s) => section(type, s.key)));
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') root.append(shelf(secs[i].title, r.value.items, href({ section: secs[i].key })));
  });
  return root;
}
