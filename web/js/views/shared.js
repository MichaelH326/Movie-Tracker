// A list someone sent you (share.js): their films, as posters. The list is in the link, so there's nothing to load but
// the films, and nothing to sign in to.
import { h, cardGrid, emptyState } from '../ui.js';
import { titles } from '../api.js';
import { readList } from '../share.js';

export default async function shared({ query }) {
  const { name, ids } = readList(query);
  const films = ids.length ? await titles(ids) : [];
  return h('div.page', h('header.page-head', h('div', h('h1', name || 'A list of films'), films.length > 0 && h('p.facts', `${films.length} ${films.length === 1 ? 'title' : 'titles'}, shared with you`))),
    films.length ? cardGrid(films) : emptyState('There’s nothing in this link. Part of it may be missing.', h('a.btn-ghost', { href: '#/' }, 'Go to Home')));
}
