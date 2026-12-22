// Search: films as rows (poster, year, director, and a button to add or change status), so the right one is easy
// to tell apart and adding it doesn't need its page. Before you type: recent searches and popular titles.
import { getSettings, updateSettings } from '../store.js';
import { h, icon, poster, titleHref, metaLine, personCard, cardGrid, planButton, seenButton, emptyState } from '../ui.js';
import { search as searchApi, section, provider } from '../api.js';
import { tint } from '../tint.js';
import { fitsTitle, isNameSearch, norm } from '../match.js';

const RECENT = 'kinora:recent-searches';
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT)) || []; } catch { return []; } };
const saveRecent = (list) => { try { localStorage.setItem(RECENT, JSON.stringify(list.slice(0, 6))); } catch { /* storage full: not worth interrupting for */ } };
/** Remembered once a result is opened or added, so half-typed words never land in the list. */
const remember = (q) => saveRecent([q, ...recent().filter((x) => x.toLowerCase() !== q.toLowerCase())]);

export default async function search({ query }) {
  const q = (query.q || '').trim();
  if (!q) return start();
  const types = getSettings().showsEnabled ? ['movie', 'tv'] : ['movie'];
  const showing = hiddenShow(q);
  const { items, people, close } = await searchApi(q, { types });
  // Asked at the same time, so it's rarely late; when it is, films you can see now matter more.
  const show = await (items.length || people.length ? Promise.race([showing, new Promise((done) => setTimeout(done, 400))]) : showing);
  const root = h('div.page', h('header.page-head', h('h1.search-title', items.length || people.length ? `Results for “${q}”` : `No results for “${q}”`)));
  if (!items.length && !people.length) {
    root.append(...await noResults(q, show));
    return root;
  }
  if (close) root.append(h('p.search-note', 'Nothing matches that exactly. These are the closest names.'));

  // The title these words name leads, in its own color. The rest are rows to tell apart.
  const byName = isNameSearch(q, items, people);
  const best = !close && !byName && items.length && fitsTitle(q, items[0]) ? items[0] : null;
  const titles = items.length ? h('section.shelf', people.length && byName ? h('h2.section-title', 'Titles') : null,
    best && tint(resultRow(best, q, '.lead.film'), best.poster),
    h('div.result-list', items.filter((m) => m !== best).map((m) => resultRow(m, q)))) : null;
  const faces = people.length ? h('section.shelf', h('h2.section-title', 'People'),
    h('div.people-grid.row-scroll', { onclick: (e) => { if (e.target.closest('a')) remember(q); } }, people.map((p) => personCard(p)))) : null;
  // Someone typing a show's name should learn that shows are off, not that Kinora doesn't have it.
  // Only when it's the likelier meaning: "heat" is the film, "severance" the show.
  const rival = items.find((m) => fitsTitle(q, m));
  if (show && (!rival || show.popularity > rival.popularity)) root.append(h('div.show-hint', h('p', `“${show.title}”${show.year ? ` (${show.year})` : ''} is a TV show, and shows are turned off.`), showsButton()));
  // Titles first, unless the words are someone's name and no title has them.
  root.append(...(byName ? [faces, titles] : [titles, faces]).filter(Boolean));
  return root;
}

function resultRow(m, q, kind = '') {
  return h(`div.result${kind}`,
    h('a.result-link', { href: titleHref(m), onclick: () => remember(q) }, poster(m, 'sm'),
      h('span.result-copy', h(`span.result-title${kind ? '.t-title.long' : ''}`, m.title), h('span.muted.small', metaLine(m)),
        m.director && h('span.muted.small.result-by', m.director.split(', ').slice(0, 2).join(', ')))),
    seenButton(m, { onAdd: () => remember(q) }),
    planButton(m, { short: true, onAdd: () => remember(q) }));
}

/** The TV show these words name, while shows are turned off. */
async function hiddenShow(q) {
  if (getSettings().showsEnabled || provider() === 'demo') return null;
  const found = (await searchApi(q, { types: ['tv'] }).catch(() => null))?.items || [];
  return found.slice(0, 5).find((m) => norm(m.title) === norm(q)) || (found[0] && fitsTitle(q, found[0]) ? found[0] : null);
}
/** Saving the setting redraws the search, now with shows in it. */
const showsButton = () => h('button.btn-ghost.small', { type: 'button', onclick: () => updateSettings({ showsEnabled: true }) }, 'Turn on TV shows');

/** Nothing found, even allowing for typos: say what to try, then offer somewhere to go. */
async function noResults(q, show) {
  if (provider() === 'demo') return [h('p.empty', 'This is the demo catalog. Connect a catalog in ', h('a', { href: '#/settings' }, 'Settings'), ' to search everything.')];
  return [
    emptyState(show ? `“${show.title}” is a TV show, and shows are turned off.`
      : 'Check the spelling, or try fewer words. You can also search for a director or an actor.',
    show && showsButton(), h('a.btn-ghost', { href: '#/browse' }, 'Browse by genre')),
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
