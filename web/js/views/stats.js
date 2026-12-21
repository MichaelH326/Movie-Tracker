import { getEntries, getActivity, getSettings, STATUS_ORDER, STATUSES, statusLabel, formatScore, toDisplayScore, SCORE_FORMATS } from '../store.js';
import { h, poster, shelf } from '../ui.js';

/** Minutes watched for one entry, counting rewatches. */
function minutesWatched(e) {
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

/** Column chart. Bar heights leave room for the value and label rows, so they stay in proportion. */
function columns(rows, { main = false } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h(`div.cols${main ? '.cols-main' : ''}`, { role: 'img', 'aria-label': rows.map((r) => `${r.name || r.label}: ${r.value}`).join(', ') },
    rows.map((r) => h(`div.col${r.current ? '.current' : ''}${r.value ? '' : '.none'}`, { title: `${r.name || r.label}: ${r.value}` },
      h('span.col-value', r.value || ''),
      h('span.col-bar', { style: { '--v': r.value / max } }),
      h('span.col-label', r.prefix && h('span.col-prefix', r.prefix), r.label))));
}

/** Genres as a ranked list: how many, and what you score them on average. */
function genreList(rows) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h('table.genre-table',
    h('thead', h('tr', h('th', { scope: 'col' }, 'Genre'), h('th.gl-track', { 'aria-hidden': 'true' }), h('th.num', { scope: 'col' }, 'Titles'), h('th.num', { scope: 'col' }, 'Average'))),
    h('tbody', rows.map((r) => h('tr',
      h('th', { scope: 'row' }, r.label),
      h('td.gl-track', { 'aria-hidden': 'true' }, h('span', { style: { width: `${(r.value / max) * 100}%` } })),
      h('td.num', r.value),
      h('td.num.gl-mean', r.n ? formatMean(r.sum / r.n) : '–')))));
}

/** Highest rated: each poster carries its score on a tear-off ticket stub. */
function ratedShelf(entries) {
  const { scoreFormat } = getSettings();
  const row = shelf('Highest rated', entries.map((e) => e.media));
  row.classList.add('rated');
  row.querySelectorAll('.card-art').forEach((art, i) => {
    const e = entries[i];
    const [y, m] = (e.finishedAt || '').split('-').map(Number);
    art.append(h('div.stub',
      h('strong', formatScore(e.score)),
      scoreFormat !== 'star5' && h('span', `/ ${SCORE_FORMATS[scoreFormat].max}`),
      y && m ? h('span.stub-date', new Date(y, m - 1, 1).toLocaleString(undefined, { month: 'short', year: 'numeric' })) : null));
  });
  return row;
}

export default async function stats() {
  const { showsEnabled, scoreFormat } = getSettings();
  const entries = getEntries();
  const st = libraryStats(entries);
  const page = h('div.page.stats', h('header.page-head', h('h1', 'Stats')));

  if (!entries.length) {
    page.append(h('p.empty', 'Add a few titles to your library to see stats.'));
    return page;
  }

  const days = st.minutes / 60 / 24;
  const movies = entries.filter((e) => e.media.type === 'movie');
  const tiles = [
    ['In your library', st.total],
    ['Movies watched', movies.filter((e) => e.status === 'completed').length],
    showsEnabled && ['Episodes watched', st.episodes],
    ['Time watched', days >= 1 ? `${days.toFixed(1)} days` : `${st.hours.toFixed(1)} h`],
    ['Mean score', formatMean(st.mean)],
    ['Favorites', entries.filter((e) => e.favorite).length],
  ].filter(Boolean);
  page.append(h('section.summary', tiles.map(([l, v]) => h('div.stat', h('div.stat-value', v), h('div.stat-label', l)))));

  // Status split as one stacked bar.
  page.append(h('section.panel',
    h('h2', 'Status'),
    h('div.stack', STATUS_ORDER.filter((s) => st.byStatus[s]).map((s) =>
      h('span', { style: { flex: st.byStatus[s], background: STATUSES[s].color }, title: `${statusLabel(s, 'tv')}: ${st.byStatus[s]}` }))),
    h('ul.legend', STATUS_ORDER.filter((s) => st.byStatus[s]).map((s) =>
      h('li', h('span.swatch', { style: { background: STATUSES[s].color } }), statusLabel(s, showsEnabled ? 'tv' : 'movie'), h('strong', st.byStatus[s]))))));


  // Score distribution in the user's own scale.
  const f = SCORE_FORMATS[scoreFormat];
  const buckets = scoreFormat === 'point100' ? 10 : f.max;
  const dist = Array.from({ length: buckets }, (_, i) => ({ label: scoreFormat === 'point100' ? `${(i + 1) * 10}` : String(i + 1), value: 0 }));
  for (const e of entries) {
    if (!e.score) continue;
    const v = toDisplayScore(e.score);
    const idx = scoreFormat === 'point100' ? Math.min(9, Math.ceil(v / 10) - 1) : Math.max(0, Math.ceil(v) - 1);
    dist[idx].value++;
  }
  const scores = h('section.panel', h('h2', 'Score distribution'), st.scored ? columns(dist) : h('p.empty', 'No scores yet.'));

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
    decadeRows.push({ name: `${d}s`, prefix: String(d).slice(0, 2), label: `${String(d).slice(2)}s`, value: decades[d] || 0 });
  }
  const decadePanel = h('section.panel', h('h2', 'Release decades'), seen.length ? columns(decadeRows) : h('p.empty', 'No release years.'));

  // Finished per month, last 12 months. Keys use local dates; toISOString() would shift them a month east of UTC.
  const months = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      name: d.toLocaleString(undefined, { month: 'long', year: 'numeric' }),
      label: d.toLocaleString(undefined, { month: 'short' }).slice(0, 3), value: 0, current: i === 0,
    });
  }
  for (const e of entries) {
    if (e.status !== 'completed' || !e.finishedAt) continue;
    const m = months.find((x) => x.key === e.finishedAt.slice(0, 7));
    if (m) m.value++;
  }
  const finished = months.reduce((n, m) => n + m.value, 0);
  page.append(
    h('section.panel', h('header.panel-head', h('h2', 'Finished per month'), h('span.muted.small', `${finished} in the last 12 months`)), finished ? columns(months, { main: true }) : h('p.empty', 'Mark a movie as watched to start this chart.')),
    h('div.stats-grid', genrePanel, scores, decadePanel));

  const top = entries.filter((e) => e.score).sort((a, b) => b.score - a.score).slice(0, 12);
  if (top.length) page.append(ratedShelf(top));
  page.append(shelf('Favorites', entries.filter((e) => e.favorite).map((e) => e.media)));
  // Recent activity (moved here from Home, which now focuses on what to watch).
  const activity = getActivity(20);
  if (activity.length) {
    page.append(h('section.panel.activity',
      h('h2', 'Recent activity'),
      h('ol.feed-list', activity.map((a) => h('li',
        h('a', { href: `#/title/${a.id}`, tabIndex: -1 }, poster({ title: a.title, poster: a.poster, genres: a.genres, year: a.year }, 'xs')),
        h('div', h('a.feed-title', { href: `#/title/${a.id}` }, a.title), h('div.muted.small', a.text, ' · ', timeAgo(a.ts))))))));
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
