// Lists to work through: Oscar winners, animation studios (web/data/checklists.json, built by scripts/lists.mjs) and the
// Top 100, which has a page of its own.
import { getEntry } from '../store.js';
import { h, icon, emptyState } from '../ui.js';
import { savedFile, titles, top } from '../api.js';
import { captioned } from './series.js';
import { norm } from '../match.js';

const seen = (ids) => ids.filter((id) => getEntry(id)?.status === 'completed').length;
const progress = (ids) => { const n = seen(ids); return n ? `You’ve seen ${n} of ${ids.length}` : `${ids.length} films`; };
const all = () => savedFile('checklists.json').then((rows) => rows.map(([id, name, films, group]) => ({ id, name, group, films: films.map((n) => `movie:Q${n}`) })));
export const checklist = async (id) => (await all()).find((l) => l.id === id) || null;

const checklistRow = (l, kind = '') => h('a.fold-link', { href: `#/checklist/${l.id}` }, h('span', l.name, h('span.muted.small', kind + progress(l.films))), icon('chevron'));
const OSCARS = /^((the|oscars?|academy|awards?|(19|20)\d\d|winners?|winning|won|best|picture|animated|feature|international|foreign|movies?|films?) )+$/;
/** On the search page: the checklists these words name, "pixar", "studio ghibli movies" or "oscar winners". */
export async function checklistNamed(q) {
  const plain = (text) => norm(text).split(' ').filter((w) => !/^(studios?|movies?|films?|animation|animated|classics|the)$/.test(w)).join(' ');
  const words = `${norm(q)} `, lists = await all().catch(() => []);
  if (OSCARS.test(words) && /\b(oscars?|academy awards?|best (picture|animated|international|foreign))\b/.test(words)) {
    const oscars = lists.filter((l) => l.group === 'Oscars');
    const only = oscars.filter((l) => l.id.split('-')[1] === (/\b(picture|animated|international|foreign)\b/.exec(words)?.[0] || '').replace('foreign', 'international'));
    return (only.length ? only : oscars).map((l) => checklistRow(l, 'Checklist. '));
  }
  const l = plain(q) && lists.find((x) => x.group === 'Animation studios' && plain(x.name) === plain(q));
  return l ? [checklistRow(l, 'Checklist. ')] : null;
}

export async function checklists() {
  const hundred = h('span.muted.small', '100 films');
  topHundred().then((ids) => { hundred.textContent = progress(ids); }).catch(() => {});
  const lists = await all(), groups = [...new Set(lists.map((l) => l.group))];
  return h('div.page.series-list', h('header.page-head', h('h1', 'Checklists')),
    h('section.list-group', h('a.fold-link', { href: '#/top' }, h('span', 'Top 100', hundred), icon('chevron')), lists.filter((l) => l.group === groups[0]).map((l) => checklistRow(l))),
    groups.slice(1).map((g) => h('section.shelf', h('h2.section-title', g), h('div.list-group', lists.filter((l) => l.group === g).map((l) => checklistRow(l))))));
}
const topHundred = async () => (await Promise.all([1, 2, 3, 4].map((p) => top('movie', 'rated', p)))).flatMap((r) => r.items).slice(0, 100).map((m) => m.id);

export async function checklistView({ params: [id] }) {
  const list = await checklist(id);
  if (!list) return h('div.page', h('header.page-head', h('h1', 'Checklist')), emptyState('Kinora doesn’t have this list.', h('a.btn-ghost', { href: '#/checklists' }, 'All checklists')));
  const films = await titles(list.films);
  if (!films.length) throw Object.assign(new Error('These films couldn’t be loaded.'), { unreachable: true });
  const n = seen(list.films);
  return h('div.page.series',
    h('header.page-head', h('div', h('h1', list.name), h('p.facts', progress(list.films)))),
    n > 0 && h('div.bar', h('span', { style: { width: `${(n / list.films.length) * 100}%` } })),
    h('div.actions.series-actions', n < list.films.length && h('a.btn', { href: `#/start?list=${list.id}` }, icon('check'), 'Tick off films')),
    h('div.grid.captioned', films.map((m) => captioned(m, m.year))));
}
