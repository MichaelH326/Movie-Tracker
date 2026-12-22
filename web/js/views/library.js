import { getEntries, getSettings, updateSettings, librarySize, updateDevice, backupDue, STATUS_ORDER, STATUSES, statusLabel } from '../store.js';
import { h, icon, poster, titleHref, metaLine, formatScore, openEditor, progressBar, plusOne, card, markWatched, ratePrompt } from '../ui.js';

const SORTS = [
  ['updated', 'Last updated'],
  ['title', 'Title'],
  ['score', 'Score'],
  ['year', 'Release year'],
  ['added', 'Date added'],
];

const sorters = {
  updated: (a, b) => b.updatedAt - a.updatedAt,
  added: (a, b) => b.createdAt - a.createdAt,
  title: (a, b) => a.media.title.localeCompare(b.media.title),
  score: (a, b) => b.score - a.score || a.media.title.localeCompare(b.media.title),
  year: (a, b) => (b.media.year || 0) - (a.media.year || 0),
};

import { downloadBackup } from '../backup.js';

export default async function library({ query }) {
  const settings = getSettings();
  const type = settings.showsEnabled ? (query.type === 'tv' ? 'tv' : query.type === 'movie' ? 'movie' : '') : 'movie';
  const status = STATUSES[query.status] ? query.status : 'all';
  const sort = sorters[query.sort] ? query.sort : 'updated';
  const favOnly = query.fav === '1';
  const view = settings.defaultListView;
  const href = (patch) => {
    const p = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...p]) if (!v || v === 'all') p.delete(k);
    return '#/list' + (p.toString() ? '?' + p : '');
  };

  const all = getEntries({ type: type || undefined });
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, all.filter((e) => e.status === s).length]));
  const labelType = type || 'tv'; // generic labels when mixing movies and shows

  const filterInput = h('input', { type: 'search', placeholder: 'Find in library', 'aria-label': 'Filter library', value: query.q || '' });
  const listHost = h('div');

  function draw() {
    const q = filterInput.value.trim().toLowerCase();
    let items = all
      .filter((e) => status === 'all' || e.status === status)
      .filter((e) => !favOnly || e.favorite)
      .filter((e) => !q || e.media.title.toLowerCase().includes(q) || e.notes?.toLowerCase().includes(q))
      .sort(sorters[sort]);

    if (!items.length) {
      listHost.replaceChildren(h('div.empty-state',
        h('p', all.length ? 'Nothing matches.' : 'Your library is empty.'),
        !all.length && h('div.row.empty-actions', h('a.btn', { href: '#/browse' }, 'Find something to watch'),
          h('a.btn-ghost', { href: '#/settings' }, 'Import from Letterboxd or IMDb'))));
      return;
    }

    if (view === 'grid') {
      listHost.replaceChildren(h('div.grid', items.map((e) => card(e.media))));
      return;
    }

    // Group rows by status when showing everything, like MAL/AniList list pages.
    const groups = status === 'all' ? STATUS_ORDER.map((s) => [s, items.filter((e) => e.status === s)]).filter(([, g]) => g.length) : [[status, items]];
    // One column header, on the first group: the others line up under it.
    listHost.replaceChildren(...groups.map(([s, group], gi) => h('section.list-group',
      h('h2.list-group-title', { style: { '--c': STATUSES[s].color } }, statusLabel(s, labelType), h('span.count', group.length)),
      h('div.table', { role: 'table' },
        gi === 0 && h('div.tr.th', { role: 'row' }, h('span', ''), h('span', 'Title'), h('span.c', 'Score'), h('span.c.hide-sm', type === 'movie' ? 'Date' : type === 'tv' ? 'Progress' : 'Progress / date'), h('span', '')),
        group.map(row)))));
  }

  filterInput.addEventListener('input', draw);

  const root = h('div.page',
    h('header.page-head',
      h('h1', 'Library'),
      h('a.btn-ghost.small.lib-stats', { href: '#/stats' }, 'Your stats'),
      settings.showsEnabled && h('div.segmented', { role: 'tablist', 'aria-label': 'Media type' },
        [['', 'All'], ['movie', 'Movies'], ['tv', 'Shows']].map(([t, label]) =>
          h(`a${type === t ? '.on' : ''}`, { href: href({ type: t }), role: 'tab', 'aria-selected': String(type === t) }, label))),
      h('div.filters',
        filterInput,
        h('select', { 'aria-label': 'Sort', onchange: (e) => (location.hash = href({ sort: e.target.value === 'updated' ? '' : e.target.value })) },
          SORTS.map(([v, l]) => h('option', { value: v, selected: v === sort }, l))),
        h('div.segmented.icons', { role: 'group', 'aria-label': 'View' },
          h(`button${view === 'rows' ? '.on' : ''}`, { type: 'button', 'aria-label': 'Rows', 'aria-pressed': String(view === 'rows'), onclick: () => updateSettings({ defaultListView: 'rows' }) }, icon('rows')),
          h(`button${view === 'grid' ? '.on' : ''}`, { type: 'button', 'aria-label': 'Grid', 'aria-pressed': String(view === 'grid'), onclick: () => updateSettings({ defaultListView: 'grid' }) }, icon('grid'))))),
    h('nav.status-tabs', { 'aria-label': 'Status' },
      h(`a${status === 'all' ? '.on' : ''}`, { href: href({ status: '' }) }, 'All', h('span.count', all.length)),
      STATUS_ORDER.filter((s) => counts[s] || s !== 'paused').map((s) =>
        h(`a${status === s ? '.on' : ''}`, { href: href({ status: s }), style: { '--c': STATUSES[s].color } }, statusLabel(s, labelType), h('span.count', counts[s]))),
      h(`a.fav-tab${favOnly ? '.on' : ''}`, { href: href({ fav: favOnly ? '' : '1' }) }, icon('heart'), 'Favorites')),
    listHost);

  if (backupDue()) root.insertBefore(backupNote(), listHost);
  draw();
  return root;
}

function row(e) {
  const m = e.media;
  return h('a.tr', { href: titleHref(m), role: 'row' },
    h('span', poster(m, 'xs')),
    h('span.cell-title',
      h('span.t', m.title, e.favorite && h('span.fav-dot', { title: 'Favorite' }, icon('heart'))),
      h('span.muted.small', metaLine(m)),
      e.notes && h('span.note', e.notes)),
    h('span.c.score', scoreCell(e)),
    h('span.c.hide-sm', m.type === 'tv'
      ? h('span.progress-cell', progressBar(e), e.status === 'watching' ? plusOne(e) : h('span.muted', `${e.progress}/${m.episodes || '?'}`))
      : h('span.muted.small', dateCell(e))),
    h('span.c', h('button.icon-btn', {
      type: 'button', 'aria-label': `Edit ${m.title}`,
      onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); openEditor(m); },
    }, icon('edit'))));
}

/** Your score, or the next step when there isn't one: rate it if you've seen it, mark it watched if you haven't. */
function scoreCell(e) {
  const m = e.media;
  if (e.score) return h('span.your-score', { 'aria-label': `Your rating: ${formatScore(e.score)}` }, getSettings().scoreFormat === 'star5' ? null : icon('star'), formatScore(e.score));
  const act = (name, label, fn) => h('button.btn-ghost.small.row-act', {
    type: 'button', 'aria-label': `${label} ${m.title}`, onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); fn(); },
  }, icon(name), h('span', label));
  if (e.status === 'completed') return act('star', 'Rate', () => ratePrompt(m));
  if (m.type === 'movie' && e.status !== 'dropped') return act('check', 'Watched', () => markWatched(m));
  return '–';
}

function dateCell(e) {
  const day = (d, opts) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', ...opts });
  if (e.status === 'completed' && e.finishedAt) return day(new Date(`${e.finishedAt}T00:00:00Z`), { timeZone: 'UTC' });
  return `Added ${day(new Date(e.createdAt))}`;
}

/** Shown now and then under a library worth keeping (see backupDue). */
function backupNote() {
  return h('section.backup-note', { 'aria-label': 'Back up your library' },
    h('p', h('strong', `Your ${librarySize()} titles are saved only in this browser. `),
      'A backup file keeps them safe and moves them to another device. ', h('a', { href: '#/settings?at=backup' }, 'How it works')),
    h('div.row',
      h('button.btn-ghost.small', { type: 'button', onclick: downloadBackup }, 'Download backup'),
      h('button.backup-later', { type: 'button', onclick: () => updateDevice({ backupNoteAt: Date.now() }) }, 'Not now')));
}
