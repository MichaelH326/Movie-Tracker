// Popular people: actors, directors and creators, ranked by how popular their work is.
import { h, personCard, loadPages, showMore, emptyState } from '../ui.js';
import { popularPeople, peopleAvailable } from '../api.js';

const DEPARTMENTS = [['', 'Everyone'], ['Acting', 'Actors'], ['Voice', 'Voice actors'], ['Directing', 'Directors'], ['Creating', 'Creators']];

export default async function peopleView({ query }) {
  const department = DEPARTMENTS.some(([d]) => d === query.department) ? query.department : '';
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
    root.append(emptyState('People pages need the Kinora catalog (or its bundled snapshot).'));
    return root;
  }
  const load = (page) => popularPeople({ department, page });
  const res = await loadPages(load, query.page);
  const grid = h('div.people-grid', res.items.map((p) => personCard(p)));
  const more = showMore({ ...res, load, add: (items) => grid.append(...items.map((p) => personCard(p))), hrefFor: (page) => href({ page }) });
  root.append(...[grid, more].filter(Boolean));
  return root;
}
