import { getEntries, getSettings, updateSettings, librarySize, updateDevice, backupDue, STATUS_ORDER, STATUSES, statusLabel, toDisplayScore } from '../store.js';
import { h, icon, poster, titleHref, metaLine, formatScore, statusPicker, progressBar, plusOne, episodesSeen, card, markWatched, ratePrompt, scoreBucket, longList, rowsTall, gridTall, emptyState, emptyLibrary } from '../ui.js';
import { downloadBackup } from '../backup.js';
import { norm } from '../match.js';
import { accountsHere } from '../account.js';

const SORTS = [
  ['watched', 'Date watched'],
  ['updated', 'Last updated'],
  ['title', 'Title'],
  ['score', 'Your rating'],
  ['year', 'Release year'],
  ['added', 'Date added'],
  ['length', 'Shortest first'],
];

const byName = new Intl.Collator();
const sorters = {
  watched: (a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || '') || b.updatedAt - a.updatedAt,
  updated: (a, b) => b.updatedAt - a.updatedAt,
  added: (a, b) => b.createdAt - a.createdAt,
  title: (a, b) => byName.compare(a.media.title, b.media.title),
  score: (a, b) => b.score - a.score || byName.compare(a.media.title, b.media.title),
  length: (a, b) => (a.media.runtime || Infinity) - (b.media.runtime || Infinity) || byName.compare(a.media.title, b.media.title),
  year: (a, b) => (b.media.year || 0) - (a.media.year || 0),
};
// Watched titles read as a diary, newest first; everything else starts with what changed last.
const defaultSort = (status) => (status === 'completed' ? 'watched' : 'updated');

// "All" is an overview: a long group shows its first few and links to the rest.
const LONG_GROUP = 12;
const PREVIEW = 6;

let filtersOpen = false; // on phones the genre and order menus stay away until asked for

const monthName = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export default async function library({ query }) {
  const settings = getSettings();
  const type = settings.showsEnabled ? (query.type === 'tv' ? 'tv' : query.type === 'movie' ? 'movie' : '') : 'movie';
  const status = STATUSES[query.status] ? query.status : 'all';
  const sorts = SORTS.filter(([v]) => (v !== 'watched' || status === 'completed') && (v !== 'score' || status !== 'planning')) // planned films have no date or rating yet;
  const sort = sorts.some(([v]) => v === query.sort) ? query.sort : defaultSort(status);
  const favOnly = query.fav === '1';
  const { genre = '', decade = '', score = '', month = '' } = query;
  const view = settings.defaultListView;
  const href = (patch) => {
    const p = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...p]) if (!v || v === 'all') p.delete(k);
    if (p.get('sort') === defaultSort(p.get('status'))) p.delete('sort');
    return '#/list' + (p.toString() ? '?' + p : '');
  };

  const unfiltered = () => href({ genre: '', decade: '', score: '', month: '', fav: '' });

  const all = getEntries({ type: type || undefined });
  // Nothing to filter, sort or count yet.
  if (!librarySize()) return h('div.page', h('header.page-head', h('h1', 'Library')), emptyLibrary('Every movie you plan, watch or rate is kept here.'));
  const pool = all.filter((e) => (!favOnly || e.favorite)
    && (!genre || e.media.genres?.includes(genre))
    && (!decade || Math.floor(e.media.year / 10) * 10 === Number(decade))
    && (!score || (e.score && scoreBucket(e.score) === Number(score)))
    && (!month || (e.status === 'completed' && e.finishedAt?.startsWith(month))));
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, pool.filter((e) => e.status === s).length]));
  const labelType = type || 'tv'; // generic labels when mixing movies and shows
  const genres = [...new Set([...all.flatMap((e) => e.media.genres || []), ...(genre ? [genre] : [])])].sort();

  const filterInput = h('input', { type: 'search', placeholder: 'Find in library', 'aria-label': 'Find in library by title, director or note', value: query.q || '', dataset: { focusKey: 'find' } });
  const listHost = h('div');

  /** The list in parts: by status for everything, by month for the diary of watched titles, otherwise as one. */
  function groupsOf(items, searching) {
    if (status === 'all') {
      const alone = STATUS_ORDER.filter((s) => counts[s]).length === 1;
      return STATUS_ORDER.map((s) => {
        const group = items.filter((e) => e.status === s);
        const cut = !searching && !alone && group.length > LONG_GROUP;
        return { title: statusLabel(s, labelType), color: STATUSES[s].color, count: group.length, items: cut ? group.slice(0, PREVIEW) : group, more: cut && href({ status: s }) };
      }).filter((g) => g.count);
    }
    if (sort !== 'watched') return [{ items }];
    const months = new Map();
    for (const e of items) {
      const key = (e.finishedAt || '').slice(0, 7);
      if (!months.has(key)) months.set(key, []);
      months.get(key).push(e);
    }
    return [...months].map(([key, group]) => ({ title: key ? monthName(key) : 'No date', count: group.length, items: group, diary: Boolean(key) }));
  }

  // Titles, directors and notes, spelled as they'd be typed: "amelie" and "spider man" match too.
  const words = new Map();
  const textOf = (e) => words.get(e) ?? words.set(e, norm(`${e.media.title} ${e.media.director} ${e.notes}`)).get(e);

  function draw() {
    const q = norm(filterInput.value);
    const items = pool
      .filter((e) => status === 'all' || e.status === status)
      .filter((e) => !q || textOf(e).includes(q))
      .sort(sorters[sort]);

    if (!items.length) {
      const narrowed = genre || decade || score || month || favOnly;
      listHost.replaceChildren(emptyState(q ? `Nothing in your library matches “${filterInput.value.trim()}”.` : narrowed ? 'No titles match these filters.' : 'Nothing here yet.',
        q && h('a.btn-ghost', { href: `#/search?q=${encodeURIComponent(filterInput.value.trim())}` }, 'Search the catalog'),
        narrowed && h('a.btn-ghost', { href: unfiltered() }, 'Clear filters')));
      return;
    }

    let before = 0;
    const part = (g) => { // a list's rows or posters
      const at = { before, name: g.title };
      before += g.items.length;
      return view === 'grid' ? longList('div.grid', g.items, (e) => card(e.media), gridTall, at) : longList(`div.table${g.diary ? '.diary' : ''}`, g.items, g.diary ? diaryRow(g.items) : (e) => row(e), rowsTall, at);
    };
    listHost.replaceChildren(...groupsOf(items, Boolean(q)).map((g) => h('section.list-group',
      g.title && h('header.list-group-head',
        h(`h2.list-group-title${g.color ? '.dotted' : ''}`, { style: { '--c': g.color || '' } }, g.title, h('span.count', g.count)),
        g.more && h('a.more', { href: g.more, 'aria-label': `View all: ${g.title}` }, 'View all', icon('chevron'))),
      part(g))));
  }

  filterInput.addEventListener('input', () => {
    draw();
    // In the address too, so it's still there after opening a title and coming back, or marking one watched from the list.
    query.q = filterInput.value.trim();
    history.replaceState(history.state, '', href({}));
    for (const a of root.querySelectorAll('.page-head a[role=tab], .status-tabs a, .active-filters a')) {
      const p = new URLSearchParams(a.hash.split('?')[1]);
      if (query.q) p.set('q', query.q); else p.delete('q');
      a.href = `#/list${p.size ? `?${p}` : ''}`;
    }
  });

  // What narrows the list, shown and cleared as on Browse. All but the genre arrive from a chart on Stats.
  const chips = [
    genre && ['genre', genre],
    decade && ['decade', `${decade}s`],
    score && ['score', settings.scoreFormat === 'point100' ? `Rated ${score * 10 - 9} to ${score * 10}` : `Rated ${score}`],
    month && ['month', `Watched in ${monthName(month)}`],
  ].filter(Boolean);

  const root = h('div.page',
    h('header.page-head',
      h('h1', 'Library'),
      h('a.btn-ghost.small.lib-stats', { href: '#/stats' }, 'Your stats'),
      settings.showsEnabled && h('div.segmented', { role: 'tablist', 'aria-label': 'Media type' },
        [['', 'All'], ['movie', 'Movies'], ['tv', 'Shows']].map(([t, label]) =>
          h(`a${type === t ? '.on' : ''}`, { href: href({ type: t }), role: 'tab', 'aria-selected': String(type === t) }, label)))),
    h('nav.status-tabs', { 'aria-label': 'Status' },
      h(`a${status === 'all' ? '.on' : ''}`, { href: href({ status: '' }) }, h('span.figure', pool.length), 'All'),
      STATUS_ORDER.filter((s) => counts[s] || s !== 'paused').map((s) =>
        h(`a${status === s ? '.on' : ''}`, { href: href({ status: s }), style: { '--c': STATUSES[s].color } }, h('span.figure', counts[s]), statusLabel(s, labelType))),
      h(`a.fav-tab${favOnly ? '.on' : ''}`, { href: href({ fav: favOnly ? '' : '1' }) }, h('span.figure', icon('heart')), 'Favorites')),
    h(`div.filters${filtersOpen ? '.open' : ''}`,
        filterInput,
        h('button.icon-btn.filter-toggle', { type: 'button', 'aria-label': 'Filter and sort', 'aria-expanded': String(filtersOpen), onclick: (e) => {
          filtersOpen = e.currentTarget.parentElement.classList.toggle('open');
          e.currentTarget.setAttribute('aria-expanded', String(filtersOpen));
        } }, icon('filter')),
        h('select', { 'aria-label': 'Genre', onchange: (e) => (location.hash = href({ genre: e.target.value })) },
          h('option', { value: '' }, 'Any genre'), genres.map((g) => h('option', { value: g, selected: g === genre }, g))),
        h('select', { 'aria-label': 'Sort', onchange: (e) => (location.hash = href({ sort: e.target.value })) },
          sorts.map(([v, l]) => h('option', { value: v, selected: v === sort }, l))),
        h('div.segmented.icons', { role: 'group', 'aria-label': 'View' },
          h(`button${view === 'rows' ? '.on' : ''}`, { type: 'button', 'aria-label': 'Rows', 'aria-pressed': String(view === 'rows'), onclick: () => updateSettings({ defaultListView: 'rows' }) }, icon('rows')),
          h(`button${view === 'grid' ? '.on' : ''}`, { type: 'button', 'aria-label': 'Grid', 'aria-pressed': String(view === 'grid'), onclick: () => updateSettings({ defaultListView: 'grid' }) }, icon('grid')))),
    chips.length ? h('div.active-filters', chips.map(([k, label]) => h('a.filter-chip', { href: href({ [k]: '' }), title: 'Remove filter' }, label, icon('x'))), h('a.clear-all', { href: unfiltered() }, 'Clear all')) : null,
    listHost);

  if (backupDue() && !query.q && status === 'all' && pool.length === all.length) root.insertBefore(backupNote(), listHost);
  draw();
  return root;
}

/** Rows of a film diary: the day it was watched leads, once for everything seen that day. */
function diaryRow(items) {
  const firstOfDay = new Set(items.filter((e, i) => e.finishedAt !== items[i - 1]?.finishedAt));
  return (e) => {
    const date = new Date(`${e.finishedAt}T00:00:00Z`);
    return row(e, h(`span.day${firstOfDay.has(e) ? '' : '.same'}`, { 'aria-label': finishedDay.format(date) }, h('strong', date.getUTCDate() || ''), h('span', Number.isNaN(+date) ? '' : weekday.format(date))));
  };
}

function row(e, lead = null) {
  const m = e.media;
  return h('div.tr', // the title's link covers the row; its buttons sit on top
    lead,
    h('span', poster(m, 'xs')),
    h('span.cell-title',
      h('span.t', h('a.cover-link', { href: titleHref(m) }, m.title), e.favorite && h('span.fav-dot', { role: 'img', 'aria-label': 'Favorite', title: 'Favorite' }, icon('heart'))),
      h('span.muted.small', m.type === 'tv' && e.status === 'watching' ? episodesSeen(e) : metaLine(m)),
      e.notes && h('span.note', e.notes)),
    h('span.c.score', scoreCell(e)),
    h('span.c.hide-sm', m.type === 'tv'
      ? h('span.progress-cell', progressBar(e), e.status === 'watching' ? plusOne(e) : h('span.muted', `${e.progress}/${m.episodes || '?'}`))
      : h('span.muted.small', dateCell(e))),
    h('span.c', h('button.icon-btn', {
      type: 'button', 'aria-haspopup': 'menu', 'aria-label': `Change ${m.title}`, // the same menu as on a poster
      onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); statusPicker(m, ev.currentTarget); },
    }, icon('edit'))));
}

/** Your score, or the next step when there isn't one: rate it if you've seen it, mark it watched if you haven't. */
function scoreCell(e) {
  const m = e.media;
  if (e.score) return h('span.your-score', { role: 'img', 'aria-label': `Your rating: ${formatScore(e.score)}` }, icon('star'), getSettings().scoreFormat === 'star5' ? toDisplayScore(e.score) : formatScore(e.score)); // one star and a number fits a row on any phone
  const act = (name, label, fn) => h('button.btn-ghost.small.row-act', {
    type: 'button', 'aria-label': `${label} ${m.title}`, onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); fn(); },
  }, icon(name), h('span', label));
  if (e.status === 'completed') return act('star', 'Rate', () => ratePrompt(m));
  if (m.type === 'movie' && e.status !== 'dropped') return act('check', 'Watched', () => markWatched(m));
  // Shows: the next episode. Wider screens have it in the progress column.
  if (e.status === 'watching') return [h('span.only-sm', plusOne(e)), h('span.hide-sm', '–')];
  return '–';
}

// One formatter for all rows: making a new one per date is slow in Safari, and a library can have over a thousand.
const DAY = { day: 'numeric', month: 'short', year: 'numeric' };
const finishedDay = new Intl.DateTimeFormat(undefined, { ...DAY, timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const addedDay = new Intl.DateTimeFormat(undefined, DAY);
function dateCell(e) {
  if (e.status === 'completed' && e.finishedAt) return finishedDay.format(new Date(`${e.finishedAt}T00:00:00Z`));
  return `Added ${addedDay.format(new Date(e.createdAt))}`;
}

/** Shown now and then under a library worth keeping (see backupDue). */
function backupNote() {
  return h('section.backup-note', { 'aria-label': 'Back up your library' },
    h('p', h('strong', `Your ${librarySize()} titles are saved only in this browser. `),
      accountsHere() ? 'Sign in to have them on every device, or keep a backup file.' : 'Sync them with your other devices, or keep a backup file. ', !accountsHere() && h('a', { href: '#/settings?at=backup' }, 'How it works')),
    h('div.row',
      accountsHere() && h('a.btn-ghost.small', { href: '#/signin?from=settings' }, 'Sign in'),
      h('button.btn-ghost.small', { type: 'button', onclick: downloadBackup }, 'Download backup'),
      h('button.backup-later', { type: 'button', onclick: () => updateDevice({ backupNoteAt: Date.now() }) }, 'Not now')));
}
