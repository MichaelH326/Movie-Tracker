// Lists to work through: Oscar winners (web/data/checklists.json, built by scripts/lists.mjs) and the Top 100, which has
// a page of its own.
import { getEntry } from '../store.js';
import { h, icon, emptyState } from '../ui.js';
import { savedFile, titles, top } from '../api.js';
import { captioned } from './series.js';

const seen = (ids) => ids.filter((id) => getEntry(id)?.status === 'completed').length;
const progress = (ids) => { const n = seen(ids); return n ? `You’ve seen ${n} of ${ids.length}` : `${ids.length} films`; };
const all = () => savedFile('checklists.json').then((rows) => rows.map(([id, name, films]) => ({ id, name, films: films.map((n) => `movie:Q${n}`) })));
export const checklist = async (id) => (await all()).find((l) => l.id === id) || null;

export async function checklists() {
  const row = (href, name, about) => h('a.fold-link', { href }, h('span', name, h('span.muted.small', about)), icon('chevron'));
  const hundred = h('span.muted.small', '100 films');
  topHundred().then((ids) => { hundred.textContent = progress(ids); }).catch(() => {});
  return h('div.page.series-list', h('header.page-head', h('h1', 'Checklists')),
    h('section.list-group', h('a.fold-link', { href: '#/top' }, h('span', 'Top 100', hundred), icon('chevron')),
      (await all()).map((l) => row(`#/checklist/${l.id}`, l.name, progress(l.films)))));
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
