// A list someone sent you (share.js): their films, as posters. The list is in the link, so there's nothing to load but
// the films, and nothing to sign in to.
import { h, icon, cardGrid, emptyState } from '../ui.js';
import { getEntry } from '../store.js';
import { plan } from './series.js';
import { titles } from '../api.js';
import { readList } from '../share.js';

export default async function shared({ query }) {
  const { name, ids } = readList(query);
  const films = ids.length ? await titles(ids) : [];
  const missing = films.filter((m) => !getEntry(m.id));
  return h('div.page', h('header.page-head', h('div', h('h1', name || 'A list of films'), films.length > 0 && h('p.facts', `${films.length} ${films.length === 1 ? 'title' : 'titles'}, shared with you`))),
    missing.length > 1 && h('div.actions.series-actions', h('button.btn', { type: 'button', onclick: () => plan(missing) }, icon('plus'), missing.length === films.length ? 'Plan all of them' : `Plan the other ${missing.length}`)),
    films.length ? cardGrid(films) : emptyState('There’s nothing in this link. Part of it may be missing.', h('a.btn-ghost', { href: '#/' }, 'Go to Home')));
}
