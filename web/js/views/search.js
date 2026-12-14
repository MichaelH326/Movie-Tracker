import { getSettings } from '../store.js';
import { h, cardGrid } from '../ui.js';
import { search as searchApi, provider } from '../api.js';

export default async function search({ query }) {
  const q = (query.q || '').trim();
  const types = getSettings().showsEnabled ? ['movie', 'tv'] : ['movie'];
  const root = h('div.page', h('header.page-head', h('h1', q ? `Results for “${q}”` : 'Search')));
  if (!q) {
    root.append(h('p.empty', 'Type in the search box above. Press / to jump to it.'));
    return root;
  }
  const items = await searchApi(q, { types });
  root.append(cardGrid(items, provider() !== 'demo' ? 'No matches.' : 'No matches in the demo catalog. Connect a catalog in Settings to search everything.'));
  return root;
}
