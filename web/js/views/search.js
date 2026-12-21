// Search: films as rows (poster, year, director, and a button to add or change status), so the right one is easy
// to tell apart and adding it doesn't need its page. Before you type: recent searches and popular titles.
import { getEntry, getSettings, saveEntry, statusLabel } from '../store.js';
import { h, icon, poster, titleHref, metaLine, personCard, cardGrid, statusPicker, toast } from '../ui.js';
import { search as searchApi, section, provider } from '../api.js';
import { fitsTitle, isNameSearch } from '../match.js';

const RECENT = 'kinora:recent-searches';
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT)) || []; } catch { return []; } };
const saveRecent = (list) => { try { localStorage.setItem(RECENT, JSON.stringify(list.slice(0, 6))); } catch { /* storage full: not worth interrupting for */ } };
/** Remembered once a result is opened or added, so half-typed words never land in the list. */
const remember = (q) => saveRecent([q, ...recent().filter((x) => x.toLowerCase() !== q.toLowerCase())]);

export default async function search({ query }) {
  const q = (query.q || '').trim();
  if (!q) return start();
  const types = getSettings().showsEnabled ? ['movie', 'tv'] : ['movie'];
  const { items, people, close } = await searchApi(q, { types });
  const root = h('div.page', h('header.page-head', h('h1.search-title', items.length || people.length ? `Results for “${q}”` : `No results for “${q}”`)));
  if (!items.length && !people.length) {
    root.append(...await noResults(q));
    return root;
  }
  if (close) root.append(h('p.search-note', 'Nothing matches that exactly. These are the closest names.'));

  const titles = items.length ? h('section.shelf', people.length ? h('h2.section-title', 'Titles') : null,
    h('div.result-list', items.map((m) => resultRow(m, q)))) : null;
  const faces = people.length ? h('section.shelf', h('h2.section-title', 'People'),
    h('div.people-grid.row-scroll', { onclick: (e) => { if (e.target.closest('a')) remember(q); } }, people.map((p) => personCard(p)))) : null;
  // Titles first, unless the words are someone's name and no title has them.
  root.append(...(isNameSearch(q, items, people) ? [faces, titles] : [titles, faces]).filter(Boolean));
  return root;
}

function resultRow(m, q) {
  const entry = getEntry(m.id);
  const button = entry
    ? h('button.btn-ghost.small.result-act', { type: 'button', 'aria-haspopup': 'menu', 'aria-label': `${statusLabel(entry.status, m.type)}: change status of ${m.title}`, onclick: (e) => statusPicker(m, e.currentTarget) },
      h('span.status-dot.small', { style: { '--c': `var(--st-${entry.status})` } }, statusLabel(entry.status, m.type)))
    : h('button.btn-ghost.small.result-act', { type: 'button', 'aria-label': `Add ${m.title} to ${statusLabel('planning', m.type)}`,
      onclick: () => { remember(q); saveEntry(m, { status: 'planning' }); toast(`Added to ${statusLabel('planning', m.type)}`); } }, icon('plus'), 'Plan');
  return h('div.result',
    h('a.result-link', { href: titleHref(m), onclick: () => remember(q) }, poster(m, 'sm'),
      h('span.result-copy', h('span.result-title', m.title), h('span.muted.small', metaLine(m)),
        m.director && h('span.muted.small.result-by', m.director.split(', ').slice(0, 2).join(', ')))),
    button);
}

/** Nothing found, even allowing for typos: say what to try, then offer somewhere to go. */
async function noResults(q) {
  if (provider() === 'demo') return [h('p.empty', 'This is the demo catalog. Connect a catalog in ', h('a', { href: '#/settings' }, 'Settings'), ' to search everything.')];
  // Shows are hidden until they're turned on, so a show's name finds nothing: say so instead of blaming the spelling.
  const hidden = getSettings().showsEnabled ? null : (await searchApi(q, { types: ['tv'] }).catch(() => null))?.items[0];
  const show = hidden && fitsTitle(q, hidden) ? hidden : null;
  return [
    h('p.search-note', show ? `“${show.title}” is a TV show, and shows are turned off.`
      : 'Check the spelling, or try fewer words. You can also search for a director or an actor.'),
    h('div.row.search-next', show && h('a.btn', { href: '#/settings' }, 'Turn on shows in Settings'), h('a.btn-ghost', { href: '#/browse' }, 'Browse by genre')),
    await popularShelf(),
  ].filter(Boolean);
}

async function popularShelf() {
  const popular = await section('movie', 'popular').catch(() => null);
  if (!popular?.items?.length) return null;
  return h('section.shelf', h('header.shelf-head', h('h2', 'Popular movies')), cardGrid(popular.items.slice(0, 18)));
}

/** Nothing typed yet. */
async function start() {
  const root = h('div.page', h('header.page-head', h('h1', 'Search')));
  const past = recent();
  if (past.length) {
    const box = h('section.shelf', h('header.shelf-head', h('h2', 'Recent searches'),
      h('button.more', { type: 'button', onclick: () => { saveRecent([]); box.remove(); } }, 'Clear')),
    h('div.recent', past.map((q) => h('a.hub-chip', { href: `#/search?q=${encodeURIComponent(q)}` }, icon('search'), q))));
    root.append(box);
  }
  const popular = await popularShelf();
  if (popular) root.append(popular);
  return root;
}
