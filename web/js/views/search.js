import { getSettings } from '../store.js';
import { h, cardGrid, personCard } from '../ui.js';
import { search as searchApi, searchPeople, provider } from '../api.js';

export default async function search({ query }) {
  const q = (query.q || '').trim();
  const types = getSettings().showsEnabled ? ['movie', 'tv'] : ['movie'];
  const root = h('div.page', h('header.page-head', h('h1', q ? `Results for “${q}”` : 'Search')));
  if (!q) {
    root.append(h('p.empty', 'Type in the search box above. Press / to jump to it.'));
    return root;
  }
  const [items, people] = await Promise.all([searchApi(q, { types }), searchPeople(q, types).catch(() => [])]);
  if (people.length) root.append(h('section.shelf', h('header.shelf-head', h('h2', 'People')), h('div.people-grid.row-scroll', people.map((p) => personCard(p)))));
  if (people.length && items.length) root.append(h('h2.section-title', 'Titles'));
  root.append(cardGrid(items, provider() !== 'demo' ? 'No matches.' : 'No matches in the demo catalog. Connect a catalog in Settings to search everything.'));
  return root;
}
