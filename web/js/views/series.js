// Film series: one of them in order, with how far you are, and the page that lists them all.
import { getEntry, getEntries, saveEntry, batch, undoable, today } from '../store.js';
import { h, icon, card, emptyState, longList, rowCols, inRows, toast } from '../ui.js';
import { titles } from '../api.js';
import { allSeries, seriesById } from '../series.js';
import { norm } from '../match.js';

const seen = (id) => getEntry(id)?.status === 'completed';
const progress = (films) => { const n = films.filter(seen).length; return n ? `You’ve seen ${n} of ${films.length}` : `${films.length} films`; };

const unreachable = (text) => Object.assign(new Error(navigator.onLine === false ? `You’re offline. ${text}` : text), { unreachable: true });

export async function seriesView({ params: [id] }) {
  const s = await seriesById(id);
  if (!s && !(await allSeries()).length) throw unreachable('This series couldn’t be loaded.');
  if (!s) return h('div.page', h('header.page-head', h('h1', 'Series')), emptyState('This series isn’t in Kinora.', h('a.btn-ghost', { href: '#/series' }, 'All series')));
  const films = await titles(s.films);
  if (!films.length) throw unreachable('These films couldn’t be loaded.');
  const out = films.filter((m) => !m.date || m.date <= today()), coming = films.filter((m) => m.date > today());
  const ids = films.map((m) => m.id);
  const next = out.find((m) => !seen(m.id));
  const missing = films.filter((m) => !getEntry(m.id));
  const started = ids.some(seen);
  return h('div.page.series',
    h('header.page-head', h('div', h('h1', s.name), h('p.facts', progress(ids)))),
    started && h('div.bar', h('span', { style: { width: `${(ids.filter(seen).length / ids.length) * 100}%` } })),
    h('div.actions.series-actions',
      started && next && h('a.btn', { href: `#/title/${next.id}` }, 'Next: ', h('span.cut', next.title)),
      missing.length > 0 && h(started && next ? 'button.btn-ghost' : 'button.btn', { type: 'button', onclick: () => plan(missing) }, icon('plus'), missing.length === films.length ? 'Plan all of them' : `Plan the other ${missing.length}`)),
    h('div.grid.captioned', out.map((m) => captioned(m, m.year))),
    coming.length > 0 && h('section.shelf', h('header.shelf-head', h('h2', 'Coming')), h('div.grid.captioned', coming.map((m) => captioned(m, m.year)))));
}
/** The year under a poster that keeps its tick. */
export const captioned = (m, text) => { const c = card(m); c.append(h('span.card-caption', text || '')); return c; };

export function plan(films) {
  const undo = batch(() => films.map((m) => undoable(m.id, () => saveEntry(m, { status: 'planning' }, { quiet: true }))));
  toast(films.length === 1 ? `Added “${films[0].title}”` : `Added ${films.length} ${films.some((m) => m.type === 'tv') ? 'titles' : 'films'} to your list`, { action: 'Undo', onAction: () => batch(() => undo.forEach((back) => back())), about: 'plan-all' });
}

/** Every series: the ones you've started first, then the best known. */
export async function seriesList({ query }) {
  const all = await allSeries();
  if (!all.length) throw unreachable('The list of series couldn’t be loaded.');
  const watched = new Set(getEntries({ type: 'movie' }).filter((e) => e.status === 'completed').map((e) => e.id));
  const count = (s) => s.films.filter((id) => watched.has(id)).length;
  const started = all.filter((s) => count(s) && count(s) < s.films.length).sort((a, b) => count(b) / b.films.length - count(a) / a.films.length);
  const rest = all.filter((s) => !started.includes(s));
  const row = (s) => h('a.fold-link', { href: `#/series/${s.id}` }, h('span', s.name, h('span.muted.small', progress(s.films))), icon('chevron'));
  const lists = h('div');
  const draw = () => {
    const looking = field.value.trim(), found = named(all, looking);
    lists.replaceChildren(...(!norm(looking) ? [
      started.length > 0 && h('section.list-group', h('h2.group-title', 'You’ve started'), started.map(row)),
      h('section.list-group', started.length > 0 && h('h2.group-title', 'All series'), longList('div.link-rows', rest, row, (n) => Math.ceil(n / rowCols()) * 68, { name: 'series', batch: inRows(rowCols()) })),
    ] : [found.length ? h('section.list-group', found.map(row)) : emptyState(`No series called “${looking}”.`)]).filter(Boolean));
  };
  const field = h('input', { type: 'search', placeholder: 'Find a series', 'aria-label': 'Find a series', value: query.q || '', oninput: () => {
    draw();
    history.replaceState(history.state, '', `#/series${field.value.trim() ? `?q=${encodeURIComponent(field.value.trim())}` : ''}`); // still there after opening one and coming back
  } });
  draw();
  return h('div.page.series-list', h('header.page-head', h('h1', 'Series')), h('div.find', field), lists);
}
/** The series with a word in their name that starts with these words: "bond" finds James Bond. */
const named = (all, text) => { const q = norm(text); return q ? all.filter((s) => ` ${norm(s.name)}`.includes(` ${q}`)) : []; };
/** For the search page: the largest series with these words in its name, if there is one. One word has to be whole, and half the name: "prince" isn't The Princess Switch, or "stone" Romancing the Stone. */
export async function seriesNamed(text) {
  const q = norm(text);
  if (q.length < 4) return null;
  const words = (s) => norm(s.name.replace(/ \(.*/, '')).replace(/^the | and| trilogy$/g, '').split(' ');
  const whole = (s) => words(s).includes(q.replace(/^the /, '')) && words(s).length <= 2;
  return named(await allSeries().catch(() => []), q).filter((s) => q.replace(/^the /, '').includes(' ') || whole(s)).sort((a, b) => b.films.length - a.films.length)[0] || null;
}
export const seriesRow = (s) => h('a.fold-link', { href: `#/series/${s.id}` }, h('span', s.name, h('span.muted.small', `Series. ${progress(s.films)}`)), icon('chevron'));
