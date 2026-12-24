// "Seen any of these?": well-known films to tap, so a new library fills up in a minute or two. With ?list= it goes
// through a checklist instead. The films are added without a date, since nobody remembers those.
import { getEntry, saveEntry, batch, undoable } from '../store.js';
import { h, loading, toast, emptyState } from '../ui.js';
import { section, titles } from '../api.js';
import { checklist } from './checklists.js';
import { pickCard } from './poll.js';

const PAGES = 12; // 360 films is plenty in one go
const picked = new Map(); // tapped but not saved yet; kept while the app is open
let from = '';

export default async function start({ query }) {
  const list = query.list ? await checklist(query.list) : null;
  if (from !== (list?.id || '')) picked.clear();
  from = list?.id || '';
  const wanted = (m) => m.poster && getEntry(m.id)?.status !== 'completed';
  const grid = h('div.grid.captioned.pick-grid');
  const button = h('button.btn', { type: 'button', onclick: save });
  const label = () => { const n = picked.size; button.textContent = n ? `Add ${n} ${n === 1 ? 'film' : 'films'}` : 'Tap what you’ve seen'; button.disabled = !n; };
  const shown = new Set();
  const add = (films) => {
    const fresh = films.filter((m) => wanted(m) && !shown.has(m.id));
    for (const m of fresh) shown.add(m.id);
    grid.append(...fresh.map((m) => pickCard(m, picked.has(m.id), (on) => { if (on) picked.set(m.id, m); else picked.delete(m.id); label(); return true; })));
  };

  function save() {
    const films = [...picked.values()];
    const undo = batch(() => films.map((m) => undoable(m.id, () => saveEntry(m, { status: 'completed' }, { quiet: true, undated: true }))));
    picked.clear();
    location.hash = list ? `#/checklist/${list.id}` : films.length >= 3 ? '#/rate' : '#/list?status=completed'; // while they're fresh in mind
    toast(films.length === 1 ? `Added “${films[0].title}”` : `Added ${films.length} films to Watched`, { action: 'Undo', onAction: () => batch(() => undo.forEach((back) => back())), about: 'start' });
  }

  const more = h('div.start-more');
  let page = 1;
  if (list) add(await titles(list.films));
  else {
    add((await section('movie', 'popular', 1)).items);
    // The next films arrive before the end is reached.
    let busy = false;
    const seen = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting || busy) return;
      busy = true;
      more.replaceChildren(loading());
      const next = await section('movie', 'popular', page + 1).catch(() => null);
      more.replaceChildren();
      busy = false;
      if (next) { page++; add(next.items); }
      if (!next || page >= Math.min(PAGES, next.totalPages)) seen.disconnect();
      else { seen.unobserve(more); seen.observe(more); } // still in view: go on
    }, { rootMargin: '800px 0px' });
    seen.observe(more);
  }
  label();
  const head = h('header.page-head', h('h1', 'Seen any of these?'));
  if (!grid.childElementCount && list) return h('div.page', head, emptyState('You’ve seen every film on this list.', h('a.btn-ghost', { href: `#/checklist/${list.id}` }, 'Back to the list')));
  return h('div.page.start', head, h('p.muted', 'Tap the films you’ve watched. You can rate them next, or later.'), grid, more, h('div.stick', button));
}
