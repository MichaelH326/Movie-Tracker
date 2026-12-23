// Popular people: actors, directors and creators, ranked by how popular their work is.
import { getFollows } from '../store.js';
import { h, personCard, sideways, loadPages, showMore, emptyState } from '../ui.js';
import { popularPeople, peopleAvailable } from '../api.js';

const DEPARTMENTS = [['', 'Everyone'], ['Acting', 'Actors'], ['Voice', 'Voice actors'], ['Directing', 'Directors'], ['Creating', 'Creators']];

const ROLES = { Acting: 'Actor', Voice: 'Voice actor', Directing: 'Director', Creating: 'Creator' };
const face = (p) => personCard(p, ROLES[p.department] || p.department || '');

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
  const followed = department ? [] : getFollows();
  if (followed.length) root.append(h('section.shelf', h('header.shelf-head', h('h2', 'Following')), sideways('Following', h('div.people-grid.row-scroll', followed.map((p) => personCard(p, ''))))));
  const load = (page) => popularPeople({ department, page });
  const res = await loadPages(load, query.page);
  const grid = h('div.people-grid', res.items.map(face));
  const more = showMore({ ...res, load, add: (items) => grid.append(...items.map(face)), hrefFor: (page) => href({ page }) });
  if (followed.length) root.append(h('header.shelf-head', h('h2', 'Popular')));
  root.append(...[grid, more].filter(Boolean));
  return root;
}
