// Popular people: actors, directors and creators, ranked by how popular their work is.
import { h, personCard } from '../ui.js';
import { popularPeople, peopleAvailable } from '../api.js';

const DEPARTMENTS = [['', 'Everyone'], ['Acting', 'Actors'], ['Voice', 'Voice actors'], ['Directing', 'Directors'], ['Creating', 'Creators']];

export default async function peopleView({ query }) {
  const department = DEPARTMENTS.some(([d]) => d === query.department) ? query.department : '';
  const page = Math.max(1, Number(query.page) || 1);
  const href = (patch) => {
    const q = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...q]) if (!v) q.delete(k);
    return '#/people' + (q.toString() ? '?' + q : '');
  };
  const root = h('div.page.people',
    h('header.page-head', h('h1', 'People'),
      h('div.segmented', { role: 'tablist', 'aria-label': 'Department' }, DEPARTMENTS.map(([d, l]) =>
        h(`a${d === department ? '.on' : ''}`, { href: href({ department: d, page: '' }), role: 'tab' }, l)))));
  if (!peopleAvailable()) {
    root.append(h('p.empty', 'People pages need the Kinora catalog (or its bundled snapshot).'));
    return root;
  }
  const res = await popularPeople({ department, page });
  root.append(h('div.people-grid', res.items.map((p) => personCard(p))));
  if (res.totalPages > 1) {
    root.append(h('nav.pager',
      page > 1 && h('a.btn-ghost', { href: href({ page: page - 1 }) }, 'Previous'),
      h('span.muted', `Page ${page} of ${res.totalPages.toLocaleString()}`),
      page < res.totalPages && h('a.btn-ghost', { href: href({ page: page + 1 }) }, 'Next')));
  }
  return root;
}
