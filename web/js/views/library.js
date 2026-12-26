// Library: your films as posters, in two lists, what to watch and what you've watched, each in the order you like. Finding
// is behind the first button at the top; the order, filters, the other lists, the row view and sharing are behind the second.
// The people you follow have a list of their own beside them.
import { getFollows, getEntries, getSettings, updateSettings, getDevice, updateDevice, librarySize, STATUS_ORDER, STATUSES, statusLabel, toDisplayScore, caughtUp, episodesOut, seenDay } from '../store.js';
import { h, icon, poster, titleHref, metaLine, formatScore, episodesSeen, timeLeft, card, personCard, scoreBucket, longList, rowsTall, gridTall, rowCols, gridCols, inRows, emptyState, emptyLibrary, openDialog } from '../ui.js';
import { shareList } from '../share.js';
import { norm } from '../match.js';

const SORTS = [
  ['score', 'Highest rated'],
  ['watched', 'Latest first'],
  ['length', 'Shortest first'],
  ['longest', 'Longest first'],
  ['year', 'Newest films'],
  ['oldest', 'Oldest films'],
  ['title', 'Title'],
  ['added', 'Date added'],
  ['updated', 'Last updated'],
];

const collator = new Intl.Collator(undefined, { numeric: true });
const sortName = (e) => e.media.title.replace(/^(the|a|an) (?=.)/i, ''); // "The Matrix" goes under M
const byName = (a, b) => collator.compare(sortName(a), sortName(b));
const sorters = {
  watched: (a, b) => seenDay(b).localeCompare(seenDay(a)) || b.updatedAt - a.updatedAt,
  updated: (a, b) => b.updatedAt - a.updatedAt,
  added: (a, b) => b.createdAt - a.createdAt,
  title: byName,
  score: (a, b) => b.score - a.score || sorters.watched(a, b), // the same rating, or none: the latest first
  length: (a, b) => (a.media.runtime || Infinity) - (b.media.runtime || Infinity) || byName(a, b),
  longest: (a, b) => (b.media.runtime || 0) - (a.media.runtime || 0) || byName(a, b),
  year: (a, b) => (b.media.year || 0) - (a.media.year || 0) || byName(a, b),
  oldest: (a, b) => (a.media.year || Infinity) - (b.media.year || Infinity) || byName(a, b),
};
// Your highest rated first, and what you plan by the latest added, until you choose for a list.
const defaultSort = (status) => getDevice().sorts?.[status] || (status === 'planning' ? 'watched' : 'score');

const sortsFor = (status) => SORTS.filter(([v]) => v !== 'score' || status !== 'planning'); // planned films have no rating yet

let finding = false; // the find field stays away until asked for

const monthName = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export default async function library({ query }) {
  const settings = getSettings();
  const type = settings.showsEnabled ? (query.type === 'tv' ? 'tv' : query.type === 'movie' ? 'movie' : '') : 'movie';
  const { genre = '', decade = '', score = '', month = '' } = query;
  const favOnly = query.fav === '1', unrated = query.unrated === '1';
  const all = getEntries({ type: type || undefined });
  const labelType = settings.showsEnabled && type !== 'movie' ? 'tv' : 'movie'; // generic labels when mixing movies and shows
  const follows = getFollows();
  if (query.status === 'following') return following(follows, query, all, labelType);
  if (!librarySize()) return h('div.page', h('header.page-head', h('h1', 'Library')), emptyLibrary('Every movie you plan or watch is kept here.'),
    follows.length ? h('section.shelf', h('header.shelf-head', h('h2', 'Following')), h('div.people-grid', follows.map((p) => personCard(p, '')))) : null);

  // Opened from the tab bar, the library starts with what's left to watch. A link that narrows it looks at everything.
  const narrowed = genre || decade || score || month || favOnly || unrated;
  const status = STATUSES[query.status] ? query.status : query.status === 'all' || narrowed ? 'all'
    : all.some((e) => e.status === 'planning') ? 'planning' : 'completed';
  const sort = [query.sort, defaultSort(status)].find((s) => sortsFor(status).some(([v]) => v === s)) || 'watched';
  const view = settings.libraryView;
  const href = (patch) => {
    const p = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    if (p.get('sort') === defaultSort(p.get('status') || status)) p.delete('sort');
    return '#/list' + (p.toString() ? '?' + p : '');
  };
  const tabHref = (s) => href({ status: s, sort: '', ...(s === 'all' ? {} : { month: '', score: '', unrated: '' }) });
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

  /** One list. Only shows with nothing new to see come after those you're in the middle of. */
  function groupsOf(items) {
    if (status === 'watching') return [{ items: items.filter((e) => !caughtUp(e)) }, { title: 'Caught up', items: items.filter(caughtUp) }].filter((g) => g.items.length);
    return [{ items }];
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
    const captioned = items.some((e) => yourScore(e) || seenSoFar(e)); // without any, the space under the posters goes too
    let before = 0;
    listHost.replaceChildren(...groupsOf(items).map((g) => {
      const at = { before, name: g.title };
      before += g.items.length;
      return h('section.list-group', g.title && h('h2.group-title', g.title),
        view === 'rows' ? longList('div.table', g.items, (e) => row(e, status === 'all'), rowsTall, { ...at, batch: inRows(rowCols()) })
          : longList(`div.grid${captioned ? '.captioned' : ''}`, g.items, (e) => card(e.media, { caption: captioned ? yourScore(e) || seenSoFar(e) : null, ticked: status === 'all' }), (n) => gridTall(n, captioned), { ...at, batch: inRows(gridCols()) }));
    }));
  }

  /** What you typed goes in the address too, so it's still there after opening a title and coming back. */
  function keepAddress() {
    history.replaceState(history.state, '', href({}));
    for (const a of root.querySelectorAll('.active-filters a')) a.href = href({ [a.dataset.filter]: '' });
    for (const a of root.querySelectorAll('.tabs a')) if (a.dataset.list !== 'following') a.href = tabHref(a.dataset.list);
  }
  filterInput.addEventListener('input', () => {
    draw();
    query.q = filterInput.value.trim();
    keepAddress();
  });
  const { find, findBar } = finder(filterInput, 'Find in library');

  // What narrows the list. Most arrive from the filters or from a chart on Stats.
  const chips = [
    favOnly && ['fav', 'Favorites'],
    unrated && ['unrated', 'Not rated'],
    genre && ['genre', genre],
    decade && ['decade', `${decade}s`],
    score && ['score', settings.scoreFormat === 'point100' ? `Rated ${score * 10 - 9} to ${score * 10}` : `Rated ${score}`],
    month && ['month', `Watched in ${monthName(month)}`],
  ].filter(Boolean);

  const shareName = () => (chips.length === 1 && !genre ? chips[0][1] : genre ? `${genre} films` : status === 'planning' ? 'Films to watch' : status === 'completed' ? 'Films I’ve watched' : 'My films');
  const rateThem = unrated && pool.length > 1 && h('div.row.rate-them', h('a.btn-ghost', { href: '#/rate' }, 'Rate them one by one'));
  const root = h('div.page.library',
    h('header.page-head', h('h1', 'Library'), h('a.btn-text', { href: '#/stats' }, 'Stats'), find,
      h('button.icon-btn', { type: 'button', 'aria-haspopup': 'dialog', 'aria-label': 'Order and filter', onclick: () => openFilters({ share: () => shareList(shareName(), shown), all, status, sort, view, genre, query, settings, labelType, href }) }, icon('filter'))),
    listTabs(all, status, labelType, tabHref),
    findBar,
    chips.length ? h('div.active-filters', chips.map(([k, label]) => h('a.filter-chip', { href: href({ [k]: '' }), title: 'Remove filter', dataset: { filter: k } }, label, icon('x')))) : null,
    rateThem, listHost);
  draw();
  return root;
}

/** Two lists, what you're in the middle of if there is any, the people you follow if there are any, and whichever other one you're looking at. */
function listTabs(all, status, labelType, tabHref) {
  const lists = ['planning', ...(all.some((e) => e.status === 'watching') ? ['watching'] : []), 'completed', ...(getFollows().length ? ['following'] : [])];
  const tabs = lists.includes(status) ? lists : [...lists, status];
  return h('nav.tabs', { 'aria-label': 'Lists' }, tabs.map((s) =>
    h(`a${status === s ? '.on' : ''}`, { href: s === 'following' ? '#/list?status=following' : tabHref(s), dataset: { list: s }, 'aria-current': status === s ? 'page' : null },
      s === 'all' ? 'Everything' : s === 'following' ? 'Following' : statusLabel(s, labelType))));
}

/** The find field and the button that shows it. */
function finder(input, label) {
  const findBar = h('div.find', { hidden: !(finding || input.value) }, input);
  const find = h('button.icon-btn', { type: 'button', 'aria-label': label, 'aria-expanded': String(!findBar.hidden), onclick: () => {
    finding = findBar.hidden;
    findBar.hidden = !finding;
    find.setAttribute('aria-expanded', String(finding));
    if (finding) input.focus(); else if (input.value) { input.value = ''; input.dispatchEvent(new Event('input')); }
  } }, icon('search'));
  return { find, findBar };
}

/** The people you follow, the latest first. */
function following(people, query, all, labelType) {
  const input = h('input', { type: 'search', placeholder: 'Find someone you follow', 'aria-label': 'Find someone you follow', value: query.q || '', dataset: { focusKey: 'find' } });
  const { find, findBar } = finder(input, 'Find someone you follow');
  const listHost = h('div.lib-list');
  function draw() {
    const q = norm(input.value), found = people.filter((p) => !q || norm(p.name).includes(q));
    listHost.replaceChildren(found.length ? h('div.people-grid', found.map((p) => personCard(p, '')))
      : q ? emptyState(`You don’t follow anyone called “${input.value.trim()}”.`, h('a.btn-ghost', { href: `#/search?q=${encodeURIComponent(input.value.trim())}` }, 'Search for them'))
        : emptyState('You don’t follow anyone yet. Follow actors and directors from their page.', h('a.btn', { href: '#/people' }, 'Find people')));
  }
  input.addEventListener('input', () => {
    draw();
    query.q = input.value.trim();
    history.replaceState(history.state, '', `#/list?${new URLSearchParams({ status: 'following', ...(query.q ? { q: query.q } : {}) })}`);
  });
  draw();
  return h('div.page.library', h('header.page-head', h('h1', 'Library'), h('a.btn-text', { href: '#/stats' }, 'Stats'), people.length ? find : null),
    listTabs(all, 'following', labelType, (s) => `#/list?status=${s}`), people.length ? findBar : null, listHost);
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
  // The order belongs to the list it's shown with, so choosing another list shows that one's.
  const [sortField, sortSel] = select('Order', sort, sortsFor(status));
  let picked = '';
  sortSel.addEventListener('change', () => { picked = sortSel.value; });
  list.addEventListener('change', () => {
    const now = picked || (list.value === status ? sort : defaultSort(list.value)), can = sortsFor(list.value);
    sortSel.replaceChildren(...can.map(([v, l]) => h('option', { value: v }, l)));
    sortSel.value = can.some(([v]) => v === now) ? now : 'watched';
  });
  const [onlyField, only] = select('Only', query.fav === '1' ? 'fav' : query.unrated === '1' ? 'unrated' : '', [['', 'All of them'], ['fav', 'Favorites'], ['unrated', 'Watched, not rated']]);
  const [genreField, genreSel] = select('Genre', genre, [['', 'Any genre'], ...genres.map((g) => [g, g])]);
  const [viewField, viewSel] = select('Show as', view, [['grid', 'Posters'], ['rows', 'List']]);
  const [typeField, typeSel] = select('Type', query.type || '', [['', 'Movies and shows'], ['movie', 'Movies'], ['tv', 'Shows']]);
  const close = openDialog({ label: 'Order and filter' },
    h('form.sheet-form', { onsubmit: (e) => {
      e.preventDefault();
      close();
      const s = only.value === 'unrated' ? 'completed' : list.value;
      if (picked && picked === sortSel.value) updateDevice({ sorts: { ...getDevice().sorts, [s]: sortSel.value } }); // a link's own order gives way to yours
      const to = href({ status: s, fav: only.value === 'fav' ? '1' : '', unrated: only.value === 'unrated' ? '1' : '', genre: genreSel.value,
        ...(s === status && !picked ? {} : { sort: '' }), ...(settings.showsEnabled ? { type: typeSel.value } : {}) });
      if (viewSel.value !== view) updateSettings({ libraryView: viewSel.value });
      location.hash = to;
    } }, sortField, listField, onlyField, settings.showsEnabled && typeField, genreField, viewField,
    h('button.btn', { type: 'submit' }, 'Show'), h('div.row.sheet-links', h('button.btn-text', { type: 'button', onclick: () => { close(); share(); } }, 'Share this list'))));
}

/** "3 of 62", under a show you're partway through. */
const seenSoFar = (e) => (e.media.type === 'tv' && e.status === 'watching' && e.media.episodes ? `${e.progress} of ${episodesOut(e.media)}` : '');
/** Your rating as it stands under a poster or at the end of a row. */
function yourScore(e) {
  if (!e.score) return '';
  return h('span.your-score', { role: 'img', 'aria-label': `Your rating: ${formatScore(e.score)}` }, icon('star'), getSettings().scoreFormat === 'star5' ? toDisplayScore(e.score) : formatScore(e.score));
}

function row(e, ticked) {
  const m = e.media;
  return h('a.tr', { href: titleHref(m) }, poster(m, 'xs'),
    h('span.cell-title', h('span.t', m.title), h('span.muted.small', timeLeft(e) || (m.type === 'tv' && e.status === 'watching' ? episodesSeen(e) : metaLine(m))), e.notes && h('span.note', e.notes)),
    h('span.row-end', yourScore(e), ticked && e.status === 'completed' && h('span.row-seen', { role: 'img', 'aria-label': 'Watched' }, icon('check'))));
}
