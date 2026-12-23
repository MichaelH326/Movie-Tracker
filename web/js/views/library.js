// Library: your films as posters, in two lists, what to watch and what you've watched. Finding, filtering, sorting,
// the other lists and the row view are behind the two buttons at the top.
import { getEntries, getSettings, updateSettings, getDevice, updateDevice, librarySize, STATUS_ORDER, STATUSES, statusLabel, toDisplayScore, caughtUp, episodesOut } from '../store.js';
import { h, icon, poster, titleHref, metaLine, formatScore, episodesSeen, card, scoreBucket, longList, rowsTall, gridTall, emptyState, emptyLibrary, openDialog } from '../ui.js';
import { shareList } from '../share.js';
import { norm } from '../match.js';

const SORTS = [
  ['watched', 'Date watched'],
  ['updated', 'Last updated'],
  ['title', 'Title'],
  ['score', 'Your rating'],
  ['year', 'Release year'],
  ['added', 'Date added'],
  ['length', 'Shortest first'],
];

const collator = new Intl.Collator(undefined, { numeric: true });
const sortName = (e) => e.media.title.replace(/^(the|a|an) (?=.)/i, ''); // "The Matrix" goes under M
const byName = (a, b) => collator.compare(sortName(a), sortName(b));
const sorters = {
  watched: (a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || '') || b.updatedAt - a.updatedAt,
  updated: (a, b) => b.updatedAt - a.updatedAt,
  added: (a, b) => b.createdAt - a.createdAt,
  title: byName,
  score: (a, b) => b.score - a.score || byName(a, b),
  length: (a, b) => (a.media.runtime || Infinity) - (b.media.runtime || Infinity) || byName(a, b),
  year: (a, b) => (b.media.year || 0) - (a.media.year || 0),
};
// Watched titles go by the day you saw them, everything else starts with what changed last, until you choose for a list.
const defaultSort = (status) => getDevice().sorts?.[status] || (status === 'completed' ? 'watched' : 'updated');

let finding = false; // the find field stays away until asked for

const monthName = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export default async function library({ query }) {
  const settings = getSettings();
  const type = settings.showsEnabled ? (query.type === 'tv' ? 'tv' : query.type === 'movie' ? 'movie' : '') : 'movie';
  const { genre = '', decade = '', score = '', month = '' } = query;
  const favOnly = query.fav === '1', unrated = query.unrated === '1';
  const all = getEntries({ type: type || undefined });
  const labelType = settings.showsEnabled && type !== 'movie' ? 'tv' : 'movie'; // generic labels when mixing movies and shows
  if (!librarySize()) return h('div.page', h('header.page-head', h('h1', 'Library')), emptyLibrary('Every movie you plan or watch is kept here.'));

  // Opened from the tab bar, the library starts with what's left to watch. A link that narrows it looks at everything.
  const narrowed = genre || decade || score || month || favOnly || unrated;
  const status = STATUSES[query.status] ? query.status : query.status === 'all' || narrowed ? 'all'
    : all.some((e) => e.status === 'planning') ? 'planning' : 'completed';
  const sorts = SORTS.filter(([v]) => (v !== 'watched' || status === 'completed') && (v !== 'score' || status !== 'planning')); // planned films have no date or rating yet
  const sort = [query.sort, defaultSort(status)].find((s) => sorts.some(([v]) => v === s)) || 'updated';
  const view = settings.libraryView;
  const href = (patch) => {
    const p = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    if (p.get('sort') === defaultSort(p.get('status'))) p.delete('sort');
    return '#/list' + (p.toString() ? '?' + p : '');
  };
  const unfiltered = () => href({ genre: '', decade: '', score: '', month: '', fav: '', unrated: '', status: query.status === 'all' ? '' : query.status });

  const pool = all.filter((e) => (!favOnly || e.favorite)
    && (!unrated || (e.status === 'completed' && !e.score))
    && (!genre || e.media.genres?.includes(genre))
    && (!decade || Math.floor(e.media.year / 10) * 10 === Number(decade))
    && (!score || (e.score && scoreBucket(e.score) === Number(score)))
    && (!month || (e.status === 'completed' && e.finishedAt?.startsWith(month)))
    && (status === 'all' || e.status === status));

  const filterInput = h('input', { type: 'search', placeholder: 'Find in library', 'aria-label': 'Find in library by title, director or note', value: query.q || '', dataset: { focusKey: 'find' } });
  const listHost = h('div.lib-list');

  /** By month for what you've watched. Shows with nothing new to see come after those you're in the middle of. */
  function groupsOf(items) {
    if (status === 'watching') return [{ items: items.filter((e) => !caughtUp(e)) }, { title: 'Caught up', items: items.filter(caughtUp) }].filter((g) => g.items.length);
    if (sort !== 'watched') return [{ items }];
    const months = new Map();
    for (const e of items) {
      const key = (e.finishedAt || '').slice(0, 7);
      if (!months.has(key)) months.set(key, []);
      months.get(key).push(e);
    }
    return [...months].map(([key, group]) => ({ title: key ? monthName(key) : 'No date', items: group }));
  }

  // Titles, directors and notes, spelled as they'd be typed: "amelie" and "spider man" match too.
  const words = new Map();
  const textOf = (e) => words.get(e) ?? words.set(e, norm(`${e.media.title} ${e.media.director} ${e.notes}`)).get(e);

  let shown = []; // what sharing this list sends
  function draw() {
    shown = [];
    const q = norm(filterInput.value);
    const items = pool.filter((e) => !q || textOf(e).includes(q)).sort(sorters[sort]);
    if (!items.length) {
      // It may well be on the list you're not looking at.
      const others = q ? all.filter((e) => textOf(e).includes(q)) : [], on = new Set(others.map((e) => e.status));
      const where = on.size > 1 ? 'all' : [...on][0];
      listHost.replaceChildren(emptyState(q ? `Nothing here matches “${filterInput.value.trim()}”.` : narrowed ? 'No titles match these filters.' : 'Nothing here yet.',
        where && h('a.btn-ghost', { href: `#/list?${new URLSearchParams({ status: where, q: filterInput.value.trim() })}` }, `See ${others.length} in ${where === 'all' ? 'your whole library' : statusLabel(where, labelType)}`),
        q && h('a.btn-ghost', { href: `#/search?q=${encodeURIComponent(filterInput.value.trim())}` }, 'Search all movies'),
        narrowed && h('a.btn-ghost', { href: unfiltered() }, 'Clear filters')));
      return;
    }
    shown = items.map((e) => e.media);
    listHost.classList.toggle('months', view !== 'rows');
    const captioned = items.some((e) => yourScore(e) || seenSoFar(e)); // without any, the space under the posters goes too
    let before = 0;
    listHost.replaceChildren(...groupsOf(items).map((g) => {
      const at = { before, name: g.title };
      before += g.items.length;
      return h('section.list-group', { dataset: g.items.length < 5 ? { few: g.items.length } : {} }, g.title && h('h2.group-title', g.title),
        view === 'rows' ? longList('div.table', g.items, (e) => row(e), rowsTall, at)
          : longList(`div.grid${captioned ? '.captioned' : ''}`, g.items, (e) => card(e.media, { caption: captioned ? yourScore(e) || seenSoFar(e) : null }), (n) => gridTall(n, captioned), at));
    }));
  }

  const findBar = h('div.find', { hidden: !(finding || query.q) }, filterInput);
  filterInput.addEventListener('input', () => {
    draw();
    // In the address too, so it's still there after opening a title and coming back.
    query.q = filterInput.value.trim();
    history.replaceState(history.state, '', href({}));
    for (const a of root.querySelectorAll('.tabs a, .active-filters a')) {
      const p = new URLSearchParams(a.hash.split('?')[1]);
      if (query.q) p.set('q', query.q); else p.delete('q');
      a.href = `#/list${p.size ? `?${p}` : ''}`;
    }
  });
  const find = h('button.icon-btn', { type: 'button', 'aria-label': 'Find in library', 'aria-expanded': String(!findBar.hidden), onclick: () => {
    finding = findBar.hidden;
    findBar.hidden = !finding;
    find.setAttribute('aria-expanded', String(finding));
    if (finding) filterInput.focus(); else if (filterInput.value) { filterInput.value = ''; filterInput.dispatchEvent(new Event('input')); }
  } }, icon('search'));

  // What narrows the list. Most arrive from the filters or from a chart on Stats.
  const chips = [
    favOnly && ['fav', 'Favorites'],
    unrated && ['unrated', 'Not rated'],
    genre && ['genre', genre],
    decade && ['decade', `${decade}s`],
    score && ['score', settings.scoreFormat === 'point100' ? `Rated ${score * 10 - 9} to ${score * 10}` : `Rated ${score}`],
    month && ['month', `Watched in ${monthName(month)}`],
  ].filter(Boolean);

  // Two lists, what you're in the middle of if there is any, and whichever other one you're looking at.
  const lists = ['planning', ...(all.some((e) => e.status === 'watching') ? ['watching'] : []), 'completed'];
  const tabs = lists.includes(status) ? lists : [...lists, status];
  const rateThem = unrated && pool.length > 1 && h('div.row.rate-them', h('a.btn-ghost', { href: '#/rate' }, 'Rate them one by one'));
  const root = h('div.page.library',
    h('header.page-head', h('h1', 'Library'), find,
      h('button.icon-btn', { type: 'button', 'aria-haspopup': 'dialog', 'aria-label': 'Filter and sort', onclick: () => openFilters({ share: () => shareList(chips.length === 1 && !genre ? chips[0][1] : genre ? `${genre} films` : status === 'planning' ? 'Films to watch' : status === 'completed' ? 'Films I’ve watched' : 'My films', shown), all, status, sort, view, genre, query, settings, labelType, href }) }, icon('filter'))),
    h('nav.tabs', { 'aria-label': 'Lists' }, tabs.map((s) =>
      h(`a${status === s ? '.on' : ''}`, { href: href({ status: s, sort: '', ...(s === 'all' ? {} : { month: '', score: '', unrated: '' }) }), 'aria-current': status === s ? 'page' : null }, s === 'all' ? 'Everything' : statusLabel(s, labelType)))),
    findBar,
    chips.length ? h('div.active-filters', chips.map(([k, label]) => h('a.filter-chip', { href: href({ [k]: '' }), title: 'Remove filter' }, label, icon('x')))) : null,
    rateThem, listHost);
  draw();
  return root;
}

/** Everything that changes what the list shows, on one sheet. Nothing moves until Show is pressed. */
function openFilters({ share, all, status, sort, view, genre, query, settings, labelType, href }) {
  const count = (s) => all.filter((e) => e.status === s).length;
  const genres = [...new Set([...all.flatMap((e) => e.media.genres || []), ...(genre ? [genre] : [])])].sort();
  const select = (label, value, options) => {
    const el = h('select', options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    return [h('label.field', h('span.field-label', label), el), el];
  };
  const [listField, list] = select('List', status, [...STATUS_ORDER.filter((s) => count(s) || s === status).map((s) => [s, `${statusLabel(s, labelType)} (${count(s)})`]), ['all', `Everything (${all.length})`]]);
  const [onlyField, only] = select('Only', query.fav === '1' ? 'fav' : query.unrated === '1' ? 'unrated' : '', [['', 'All of them'], ['fav', 'Favorites'], ['unrated', 'Watched, not rated']]);
  const [genreField, genreSel] = select('Genre', genre, [['', 'Any genre'], ...genres.map((g) => [g, g])]);
  const [sortField, sortSel] = select('Sort by', sort, SORTS);
  const [viewField, viewSel] = select('Show as', view, [['grid', 'Posters'], ['rows', 'List']]);
  const [typeField, typeSel] = select('Type', query.type || '', [['', 'Movies and shows'], ['movie', 'Movies'], ['tv', 'Shows']]);
  const chosen = sort;
  const close = openDialog({ label: 'Filter and sort' },
    h('form.sheet-form', { onsubmit: (e) => {
      e.preventDefault();
      close();
      const s = only.value === 'unrated' ? 'completed' : list.value;
      if (sortSel.value !== chosen) updateDevice({ sorts: { ...getDevice().sorts, [s]: sortSel.value } });
      const to = href({ status: s, fav: only.value === 'fav' ? '1' : '', unrated: only.value === 'unrated' ? '1' : '', genre: genreSel.value,
        sort: sortSel.value === chosen && s !== status ? '' : sortSel.value, ...(settings.showsEnabled ? { type: typeSel.value } : {}) });
      if (viewSel.value !== view) updateSettings({ libraryView: viewSel.value });
      location.hash = to;
    } }, listField, onlyField, settings.showsEnabled && typeField, genreField, sortField, viewField,
    h('button.btn', { type: 'submit' }, 'Show'), h('div.row.sheet-links', h('button.btn-text', { type: 'button', onclick: () => { close(); share(); } }, 'Share this list'), h('a.btn-text', { href: '#/stats', onclick: () => close() }, 'See your stats'))));
}

/** "3 of 62", under a show you're partway through. */
const seenSoFar = (e) => (e.media.type === 'tv' && e.status === 'watching' && e.media.episodes ? `${e.progress} of ${episodesOut(e.media)}` : '');
/** Your rating as it stands under a poster or at the end of a row. */
function yourScore(e) {
  if (!e.score) return '';
  return h('span.your-score', { role: 'img', 'aria-label': `Your rating: ${formatScore(e.score)}` }, icon('star'), getSettings().scoreFormat === 'star5' ? toDisplayScore(e.score) : formatScore(e.score));
}

function row(e) {
  const m = e.media;
  return h('a.tr', { href: titleHref(m) }, poster(m, 'xs'),
    h('span.cell-title', h('span.t', m.title), h('span.muted.small', m.type === 'tv' && e.status === 'watching' ? episodesSeen(e) : metaLine(m)), e.notes && h('span.note', e.notes)),
    yourScore(e));
}
