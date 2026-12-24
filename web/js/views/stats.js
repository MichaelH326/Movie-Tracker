import { getEntries, getActivity, getSettings, STATUS_ORDER, STATUSES, statusLabel, SCORE_FORMATS } from '../store.js';
import { yearsWatched } from './year.js';
import { h, icon, poster, shelf, fold, scoreBucket, emptyLibrary, emptyState } from '../ui.js';

/** Minutes watched for one entry, counting rewatches. */
export function minutesWatched(e) {
  const m = e.media;
  const per = m.runtime || (m.type === 'tv' ? 45 : 110); // sensible fallback when runtime is unknown
  if (m.type === 'tv') {
    const eps = e.progress + (e.rewatches || 0) * (m.episodes || 0);
    return eps * per;
  }
  return e.status === 'completed' ? per * (1 + (e.rewatches || 0)) : 0;
}

export function libraryStats(entries) {
  const byStatus = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]));
  let minutes = 0, episodes = 0, scoreSum = 0, scored = 0;
  for (const e of entries) {
    byStatus[e.status]++;
    minutes += minutesWatched(e);
    if (e.media.type === 'tv') episodes += e.progress + (e.rewatches || 0) * (e.media.episodes || 0);
    if (e.score) { scoreSum += e.score; scored++; }
  }
  return { total: entries.length, byStatus, completed: byStatus.completed, minutes, hours: minutes / 60, episodes, mean: scored ? Math.round(scoreSum / scored) : 0, scored };
}

/** An average in the user's scale. One decimal, because whole numbers make every genre look the same. */
function formatMean(score100) {
  if (!score100) return '–';
  const { scoreFormat } = getSettings();
  const v = (score100 / 100) * SCORE_FORMATS[scoreFormat].max;
  return scoreFormat === 'point100' ? String(Math.round(v)) : v.toFixed(1);
}

/** Column chart; each bar opens the titles it counts. Bar heights leave room for the value and label rows, so they stay in proportion. */
function columns(rows, { main = false } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h(`div.cols${main ? '.cols-main' : ''}`, { role: 'group' },
    rows.map((r, i) => h(`${r.value ? 'a' : 'div'}.col${r.current ? '.current' : ''}${r.value ? '' : '.none'}`, { title: `${r.name || r.label}: ${r.value}`, ...(r.value ? { href: r.href, 'aria-label': `${r.name || r.label}: ${r.value}` } : {}) },
      h('span.col-value', r.value || ''),
      h('span.col-bar', { style: { '--v': r.value / max, '--i': i } }),
      h('span.col-label', r.prefix && h('span.col-prefix', r.prefix), r.label))));
}

/** The library narrowed to what a number on this page counts. */
const inLibrary = (filter) => `#/list?${new URLSearchParams(filter)}`;

/** Genres as a ranked list: how many, and what you score them on average. */
function genreList(rows) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h('table.genre-table',
    h('thead', h('tr', h('th', { scope: 'col' }, 'Genre'), h('th.gl-track', { 'aria-hidden': 'true' }), h('th.num', { scope: 'col' }, 'Titles'), h('th.num', { scope: 'col' }, 'Average'))),
    h('tbody', rows.map((r) => h('tr',
      h('th', { scope: 'row' }, h('a', { href: inLibrary({ genre: r.label }) }, r.label)),
      h('td.gl-track', { 'aria-hidden': 'true' }, h('span', { style: { width: `${(r.value / max) * 100}%` } })),
      h('td.num', r.value),
      h('td.num.gl-mean', r.n ? formatMean(r.sum / r.n) : '–')))));
}

export default async function stats() {
  const { showsEnabled, scoreFormat } = getSettings();
  const entries = getEntries();
  const st = libraryStats(entries);
  const page = h('div.page.stats', h('header.page-head', h('h1', 'Stats')));

  if (!entries.length) {
    page.append(emptyLibrary('Your numbers start with the first title you add: time watched, genres, ratings and what you watched each month.'));
    return page;
  }

  const hours = Math.round(st.hours), days = Math.round(st.hours / 24);
  const time = days >= 5 ? [days, 'days'] : [hours, hours === 1 ? 'hour' : 'hours'];
  const movies = entries.filter((e) => e.media.type === 'movie');
  const tiles = [
    ['Movies watched', movies.filter((e) => e.status === 'completed').length],
    showsEnabled && ['Episodes watched', st.episodes],
    ['Time watched', [`${time[0].toLocaleString()} `, h('span.stat-unit', time[1])]],
    ['Average rating', formatMean(st.mean)],
  ].filter(Boolean);
  page.append(h('section.summary', tiles.map(([l, v]) => h('div.stat', h('div.stat-value', v), h('div.stat-label', l)))));

  const [year] = yearsWatched();
  page.append(h('div.year-link', year && h('a.fold-link', { href: `#/year/${year}` }, `Your ${year} in film`, icon('chevron')),
    h('a.fold-link', { href: '#/match' }, 'Compare your taste with a friend', icon('chevron'))));

  const inEach = h('ul.plain-list', STATUS_ORDER.filter((s) => st.byStatus[s]).map((s) =>
    h('li', h('a', { href: inLibrary({ status: s }) }, statusLabel(s, showsEnabled ? 'tv' : 'movie'), h('span.muted', st.byStatus[s])))));

  // Score distribution in the user's own scale.
  const f = SCORE_FORMATS[scoreFormat];
  const buckets = scoreFormat === 'point100' ? 10 : f.max;
  const dist = Array.from({ length: buckets }, (_, i) => ({ label: scoreFormat === 'point100' ? `${(i + 1) * 10}` : String(i + 1), name: `Rated ${scoreFormat === 'point100' ? `up to ${(i + 1) * 10}` : i + 1}`, value: 0, href: inLibrary({ score: i + 1 }) }));
  for (const e of entries) if (e.score) dist[scoreBucket(e.score) - 1].value++;
  const scores = h('section.panel', h('h2', 'Your ratings'), st.scored ? columns(dist) : st.completed ? emptyState('No ratings yet.', h('a.btn-ghost', { href: '#/rate' }, 'Rate your films')) : h('p.empty', 'No ratings yet.'));

  // Genres by count, with mean score.
  const genreMap = {};
  for (const e of entries) for (const g of e.media.genres || []) {
    genreMap[g] ||= { label: g, value: 0, sum: 0, n: 0 };
    genreMap[g].value++;
    if (e.score) { genreMap[g].sum += e.score; genreMap[g].n++; }
  }
  const genres = Object.values(genreMap).sort((a, b) => b.value - a.value).slice(0, 10);
  const genrePanel = h('section.panel', h('h2', 'Top genres'), genres.length ? genreList(genres) : h('p.empty', 'No genre data.'));

  // Release decades.
  const decades = {};
  for (const e of entries) if (e.media.year) { const d = Math.floor(e.media.year / 10) * 10; decades[d] = (decades[d] || 0) + 1; }
  // Decades with nothing in them stay on the axis, so the gaps show.
  const seen = Object.keys(decades).map(Number);
  const decadeRows = [];
  for (let d = Math.min(...seen); seen.length && d <= Math.max(...seen); d += 10) {
    decadeRows.push({ name: `${d}s`, prefix: String(d).slice(0, 2), label: `${String(d).slice(2)}s`, value: decades[d] || 0, href: inLibrary({ decade: d }) });
  }
  const decadePanel = fold('stats-decades', 'Release decades', seen.length ? columns(decadeRows) : h('p.empty', 'No release years.'));

  // Finished per month, last 12 months. Keys use local dates; toISOString() would shift them a month east of UTC.
  const months = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      name: d.toLocaleString(undefined, { month: 'long', year: 'numeric' }),
      label: d.toLocaleString(undefined, { month: 'short' }).slice(0, 3), value: 0, current: i === 0,
      href: inLibrary({ status: 'completed', month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }),
    });
  }
  for (const e of entries) {
    if (e.status !== 'completed' || !e.finishedAt) continue;
    const m = months.find((x) => x.key === e.finishedAt.slice(0, 7));
    if (m) m.value++;
  }
  const finished = months.reduce((n, m) => n + m.value, 0);
  page.append(
    h('section.panel', h('header.panel-head', h('h2', showsEnabled ? 'Finished per month' : 'Watched per month'), h('span.muted.small', `${finished} in the last 12 months`)), finished ? columns(months, { main: true }) : h('p.empty', 'Mark a movie as watched to start this chart.')),
    h('div.stats-grid', scores, genrePanel));

  const top = entries.filter((e) => e.score).sort((a, b) => b.score - a.score).slice(0, 12);
  if (top.length) page.append(shelf('Your highest rated', top.map((e) => e.media), inLibrary({ status: 'completed', sort: 'score' })));
  page.append(shelf('Favorites', entries.filter((e) => e.favorite).map((e) => e.media), inLibrary({ fav: 1 })));
  const activity = getActivity(20);
  page.append(decadePanel, fold('stats-lists', 'By list', inEach));
  if (activity.length) {
    page.append(fold('stats-activity', 'Recent activity', activity.map((a) => h('a.tr', { href: `#/title/${a.id}` }, poster({ title: a.title, poster: a.poster, genres: a.genres, year: a.year }, 'xs'),
      h('span.cell-title', h('span.t', a.title), h('span.muted.small', a.text)), h('span.muted.small', timeAgo(a.ts))))));
  }
  return page;
}

function timeAgo(ts) {
  const sec = Math.round((Date.now() - ts) / 1000);
  if (sec < 60) return 'just now';
  const units = [[60, 'm'], [24, 'h'], [7, 'd'], [4.35, 'w'], [12, 'mo'], [Infinity, 'y']];
  let v = sec / 60;
  for (const [n, u] of units) {
    if (v < n) return `${Math.floor(v)}${u} ago`;
    v /= n;
  }
  return '';
}
