// Ranked lists in the spirit of MyAnimeList's "Top" pages and AniList's Top 100: big rank numbers,
// cover, title with genre chips, score, format and year.
import { getSettings, getEntry, getEntries, STATUSES } from '../store.js';
import { h, poster, titleHref, runtime, metaLine, planButton, loadPages, showMore } from '../ui.js';
import { top } from '../api.js';

export default async function topView({ query }) {
  const showsOn = getSettings().showsEnabled;
  const type = showsOn && query.type === 'tv' ? 'tv' : 'movie';
  const load = (page) => top(type, query.by === 'popular' ? 'popular' : 'rated', page);
  const res = await loadPages(load, Math.min(4, query.page || 1));
  const by = res.by;
  const href = (patch) => {
    const p = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return '#/top' + (p.toString() ? '?' + p : '');
  };
  const rows = (items, offset) => items.slice(0, Math.max(0, 100 - offset)).map((m, i) => rankRow(m, offset + i + 1));
  const list = h(`ol.rank-list${res.items.some((m) => m.rating) ? '' : '.no-scores'}`, rows(res.items, 0));

  // How far through the list you are. It needs all 100, so it fills in after the page is up.
  const seen = getEntries({ type }).some((e) => e.status === 'completed') && h('div.top-seen');
  loadPages(load, Math.min(4, res.totalPages)).then(({ items }) => {
    const list100 = items.slice(0, 100);
    const n = list100.filter((m) => getEntry(m.id)?.status === 'completed').length;
    if (n && seen) seen.append(
      h('p', h('strong.figure', n), `of ${list100.length} watched`),
      h('div.bar', { 'aria-hidden': 'true' }, h('span', { style: { width: `${(n / list100.length) * 100}%`, background: STATUSES.completed.color } })));
  }).catch(() => {}); // the list itself is unaffected

  return h('div.page.top-page',
    h('header.page-head',
      h('h1', `Top 100 ${type === 'tv' ? 'shows' : 'movies'}`),
      showsOn && h('div.segmented', { role: 'tablist' }, [['movie', 'Movies'], ['tv', 'Shows']].map(([t, l]) =>
        h(`a${t === type ? '.on' : ''}`, { href: href({ type: t, page: '' }), role: 'tab' }, l))),
      h('div.segmented', { role: 'tablist', 'aria-label': 'Ranking' },
        res.hasRatings && h(`a${by === 'rated' ? '.on' : ''}`, { href: href({ by: 'rated', page: '' }), role: 'tab' }, 'Top rated'),
        h(`a${by === 'popular' ? '.on' : ''}`, { href: href({ by: 'popular', page: '' }), role: 'tab' }, 'Most popular'))),
    !res.hasRatings && h('p.muted.small', 'Ranked by popularity. Score rankings appear once the catalog has critic or audience scores.'),
    seen, list,
    showMore({
      page: res.page, totalPages: Math.min(res.totalPages, 4), load,
      add: (items, page) => list.append(...rows(items, (page - 1) * 30)), hrefFor: (page) => href({ page }),
      label: (page) => `Show #${page * 30 + 1}–${Math.min((page + 1) * 30, 100)}`,
    }));
}

function rankRow(m, rank) {
  const isTv = m.type === 'tv';
  return h('li.rank-row',
    h('span.rank-num', { class: rank <= 3 ? `rank-num top${rank}` : 'rank-num' }, String(rank)),
    h('a.rank-cover', { href: titleHref(m), tabIndex: -1, 'aria-hidden': 'true' }, poster(m, 'sm')),
    h('div.rank-main',
      h('a.rank-title', { href: titleHref(m) }, m.title),
      h('div.rank-meta', metaLine(m)),
      m.genres?.length ? h('div.rank-genres', m.genres.slice(0, 4).map((g) => h('span', g))) : null),
    h('div.rank-col.rank-score', m.rating ? [h('strong', m.ratingSource === 'Metacritic' ? String(m.rating) : `${m.rating}%`), h('span.muted.small', isTv ? 'TVmaze' : m.ratingSource || 'critics')] : h('span.muted', '–')),
    h('div.rank-col', h('span', isTv ? (m.episodes ? `${m.episodes} episodes` : '') : m.runtime ? runtime(m.runtime) : '')),
    h('div.rank-col', h('strong', m.year || '–'), h('span.muted.small', m.director ? m.director.split(', ')[0] : '')),
    h('div.rank-col.rank-act', planButton(m, { short: true })));
}
