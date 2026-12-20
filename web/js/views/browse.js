// Browse / search, after AniList's search page: a labelled filter bar (search, genre, year, status, sort,
// format), active-filter chips, then either section rows or a results grid.
import { getSettings } from '../store.js';
import { h, icon, shelf, cardGrid, personCard } from '../ui.js';
import { sectionsFor, sortsFor, section, genres, discover, search, searchPeople, provider } from '../api.js';

/** Movies | Shows switch, shown only when shows are enabled. */
export function typeSwitch(current, hrefFor) {
  if (!getSettings().showsEnabled) return null;
  return h('div.segmented', { role: 'tablist', 'aria-label': 'Media type' },
    [['movie', 'Movies'], ['tv', 'Shows']].map(([t, label]) =>
      h(`a${current === t ? '.on' : ''}`, { href: hrefFor(t), role: 'tab', 'aria-selected': String(current === t) }, label)));
}

const STATUS = {
  movie: [['released', 'Released'], ['upcoming', 'Upcoming']],
  tv: [['airing', 'Airing'], ['released', 'Started']],
};

export default async function browse({ query }) {
  const showsOn = getSettings().showsEnabled;
  const type = showsOn && query.type === 'tv' ? 'tv' : 'movie';
  let genre = query.genre || '';
  const { sort = '', section: sectionKey = '', year = '', decade = '', status = '', q = '' } = query;
  const page = Math.max(1, Number(query.page) || 1);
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
    h('option', { value: '' }, 'Genre'),
    gs.filter((g) => g.kind !== 'subgenre').map((g) => h('option', { value: g.id, selected: String(g.id) === genre }, g.name)),
    gs.some((g) => g.kind === 'subgenre') ? h('optgroup', { label: 'Subgenres' },
      gs.filter((g) => g.kind === 'subgenre').map((g) => h('option', { value: g.id, selected: String(g.id) === genre }, g.name))) : null);
  // Year select: decades first ("1990s"), then single years.
  const yearValue = decade ? `d${decade}` : year;
  const yearSelect = () => h('select', { 'aria-label': 'year', onchange: (e) => { const v = e.target.value; go(v.startsWith('d') ? { decade: v.slice(1), year: '' } : { year: v, decade: '' }); } },
    h('option', { value: '' }, 'Year'),
    h('optgroup', { label: 'Decades' }, [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950, 1940, 1930, 1920].map((d) => h('option', { value: `d${d}`, selected: yearValue === `d${d}` }, `${d}s`))),
    h('optgroup', { label: 'Years' }, years.map((y) => h('option', { value: y, selected: String(y) === yearValue }, y))));

  const searchBox = h('input', { type: 'search', value: q, placeholder: 'Any', 'aria-label': 'Search',
    onkeydown: (e) => { if (e.key === 'Enter') go({ q: e.target.value.trim() }); } });

  const bar = h('div.filter-bar',
    field('Search', h('div.filter-search', icon('search'), searchBox)),
    // Grouped so phones can show them as one swipeable row of chips (on desktop the group is display: contents).
    h('div.filter-chips',
      field('Genres', genreSelect()),
      field('Year', yearSelect()),
      field('Status', select('status', status, STATUS[type], 'Status')),
      field('Sort', select('sort', sort, sortsFor(type), 'Popularity')),
      showsOn && field('Format', typeSwitch(type, (t) => href({ type: t, genre: '', page: '' })))));

  const active = [
    q && ['q', `“${q}”`], genre && ['genre', genreName], year && ['year', year], decade && ['decade', `${decade}s`],
    status && ['status', STATUS[type].find(([v]) => v === status)?.[1] || status],
    sort && ['sort', sortsFor(type).find(([v]) => v === sort)?.[1] || sort],
  ].filter(Boolean);
  const chips = active.length ? h('div.active-filters', icon('grid'),
    active.map(([k, label]) => h('a.filter-chip', { href: href({ [k]: '', page: '' }), title: 'Remove filter' }, label, icon('x'))),
    h('a.clear-all', { href: href({ q: '', genre: '', year: '', decade: '', status: '', sort: '', page: '' }) }, 'Clear all')) : null;

  const root = h('div.page.browse', h('h1.sr-only', type === 'tv' ? 'Browse shows' : 'Browse movies'),
    bar, chips);
  // With no filters, Browse is the hub: every genre and decade one tap away.
  const filtered = q || genre || sort || year || decade || status || sectionKey;
  if (!filtered) {
    const tq = type === 'tv' ? '?type=tv' : '';
    const broad = gs.filter((g) => g.kind !== 'subgenre' && (g.count ?? 1)).sort((a, b) => (b.count || 0) - (a.count || 0));
    root.append(h('section.hub',
      h('div.hub-head', h('h2', 'Genres'), h('a.more', { href: `#/genres${tq}` }, 'All genres & subgenres', icon('chevron'))),
      h('div.hub-row', broad.map((g) => h('a.hub-chip', { href: `#/genre/${encodeURIComponent(g.name)}${tq}`, style: { '--tile-h': [...g.name].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 11) % 360 } }, g.name))),
      h('div.hub-head', h('h2', 'Decades')),
      h('div.hub-row', [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950, 1940, 1930, 1920].map((d) => h('a.hub-chip.decade', { href: href({ decade: String(d) }) }, `${d}s`)))));
  } // h() skips null children

  const pager = (totalPages) => totalPages > 1 && h('nav.pager', { 'aria-label': 'Pages' },
    page > 1 && h('a.btn-ghost', { href: href({ page: page - 1 }) }, 'Previous'),
    h('span.muted', `Page ${page} of ${totalPages}`),
    page < totalPages && h('a.btn-ghost', { href: href({ page: page + 1 }) }, 'Next'));

  // Text search, narrowed by the other filters.
  if (q) {
    const people = await searchPeople(q, [type]).catch(() => []);
    if (people.length) root.append(h('section.shelf', h('header.shelf-head', h('h2', 'People')), h('div.people-grid.row-scroll', people.map((p) => personCard(p)))));
    let items = await search(q, { types: [type] });
    items = items.filter((m) => (!genreName || m.genres?.includes(genreName) || m.subgenres?.includes(genreName)) && (!year || m.year === Number(year)));
    root.append(cardGrid(items, 'No matches.'));
    return root;
  }

  if (genre || sort || year || decade || status || sectionKey) {
    const res = sectionKey
      ? await section(type, sectionKey, page)
      : await discover(type, { genre, sort: sort || sortsFor(type)[0][0], page, year, decade, status });
    const title = sectionKey ? sectionsFor(type).find((s) => s.key === sectionKey)?.title : null;
    // append() would print null/false, so drop the parts that don't apply.
    root.append(...[title && h('h2.section-title', title), cardGrid(res.items, 'No titles match these filters.'), pager(res.totalPages)].filter(Boolean));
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
