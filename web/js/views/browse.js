// All films as one wall of posters, narrowed by the filters behind one button. Finding something by name is the search
// box's job (search.js).
import { getSettings, getEntry } from '../store.js';
import { h, icon, card, cardGrid, loadPages, showMore } from '../ui.js';
import { wordsFor } from '../kinds.js';
import { sectionsFor, sortsFor, section, genres, discover } from '../api.js';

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
  const { sort = '', section: sectionKey = '', year = '', decade = '', status = '', language = '', about = '' } = query, unseen = query.seen === 'no';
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
    gs.filter((g) => !['subgenre', 'language'].includes(g.kind)).map((g) => h('option', { value: g.id, selected: String(g.id) === genre }, g.name)),
    gs.some((g) => g.kind === 'subgenre') ? h('optgroup', { label: 'Subgenres' },
      gs.filter((g) => g.kind === 'subgenre').map((g) => h('option', { value: g.id, selected: String(g.id) === genre }, g.name))) : null,
    gs.some((g) => g.kind === 'language') ? h('optgroup', { label: 'Languages' },
      gs.filter((g) => g.kind === 'language').map((g) => h('option', { value: g.id, selected: String(g.id) === genre }, g.name))) : null);
  // Year select: decades first ("1990s"), then single years.
  const yearValue = decade ? `d${decade}` : year;
  const yearSelect = () => h('select', { 'aria-label': 'year', onchange: (e) => { const v = e.target.value; go(v.startsWith('d') ? { decade: v.slice(1), year: '' } : { year: v, decade: '' }); } },
    h('option', { value: '' }, 'Any year'),
    h('optgroup', { label: 'Decades' }, [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950, 1940, 1930, 1920].map((d) => h('option', { value: `d${d}`, selected: yearValue === `d${d}` }, `${d}s`))),
    h('optgroup', { label: 'Years' }, years.map((y) => h('option', { value: y, selected: String(y) === yearValue }, y))));

  const active = [
    about && ['about', `About “${about}”`], language && ['language', language], genre && ['genre', genreName], year && ['year', year], decade && ['decade', `${decade}s`],
    status && ['status', STATUS[type].find(([v]) => v === status)?.[1] || status],
    unseen && ['seen', 'Not watched'],
    sort && ['sort', sortsFor(type).find(([v]) => v === sort)?.[1] || sort],
  ].filter(Boolean);
  const bar = h(`div.filter-bar${filtersOpen ? '.open' : ''}`,
    h('div.filter-chips',
      field('Genres', genreSelect()),
      field('Year', yearSelect()),
      field('Status', select('status', status, STATUS[type], 'Any status')),
      field('Watched', h('select', { 'aria-label': 'watched', onchange: (e) => { location.hash = href({ seen: e.target.value, page: '' }); } },
        h('option', { value: '' }, 'Watched or not'), h('option', { value: 'no', selected: unseen }, 'Not watched'))),
      field('Sort', select('sort', sort, sortsFor(type), 'Popularity'))));

  const chips = active.length ? h('div.active-filters', active.map(([k, label]) => h('a.filter-chip', { href: href({ [k]: '', page: '' }), title: 'Remove filter' }, label, icon('x')))) : null;

  const part = sectionKey ? sectionsFor(type).find((s) => s.key === sectionKey)?.title : '';
  const root = h('div.page.browse', h('header.page-head', h('h1', part || (type === 'tv' ? 'All shows' : 'All movies')),
    typeSwitch(type, (t) => href({ type: t, genre: '', section: '', page: '' })),
    h('button.icon-btn.filter-toggle', { type: 'button', 'aria-label': 'Filter and sort', 'aria-expanded': String(filtersOpen), onclick: (e) => {
      filtersOpen = bar.classList.toggle('open');
      e.currentTarget.setAttribute('aria-expanded', String(filtersOpen));
    } }, icon('filter'))),
  bar, chips);
  const fetchPage = (page) => (sectionKey
    ? section(type, sectionKey, page)
    : discover(type, { genre, language, about: about && wordsFor(about), sort: sort || sortsFor(type)[0][0], page, year, decade, status }));
  const load = async (page) => {
    const res = await fetchPage(page);
    return unseen ? { ...res, items: res.items.filter((m) => getEntry(m.id)?.status !== 'completed') } : res;
  };
  let res = await loadPages(load, query.page);
  while (unseen && res.items.length < 18 && res.page < Math.min(res.totalPages, 10)) res = await loadPages(load, res.page + 1); // enough to fill a screen, for someone who has seen most of them
  const grid = cardGrid(res.items, 'No titles match these filters.');
  root.append(grid, showMore({ ...res, load, add: (items) => grid.append(...items.map((m) => card(m))), hrefFor: (page) => href({ page }) }) || '');
  return root;
}
