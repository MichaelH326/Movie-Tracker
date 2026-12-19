// Ranked lists in the spirit of MyAnimeList's "Top" pages and AniList's Top 100: big rank numbers,
// cover, title with genre chips, score, format and year.
import { getSettings, getEntry, saveEntry, statusLabel, STATUSES } from '../store.js';
import { h, icon, poster, titleHref, runtime, toast, paletteFor } from '../ui.js';
import { top } from '../api.js';

export default async function topView({ query }) {
  const showsOn = getSettings().showsEnabled;
  const type = showsOn && query.type === 'tv' ? 'tv' : 'movie';
  const page = Math.max(1, Number(query.page) || 1);
  const res = await top(type, query.by === 'popular' ? 'popular' : 'rated', page);
  const by = res.by;
  const href = (patch) => {
    const p = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return '#/top' + (p.toString() ? '?' + p : '');
  };
  const offset = (page - 1) * 30;

  return h('div.page.top-page',
    h('header.page-head',
      h('h1', `Top 100 ${type === 'tv' ? 'shows' : 'movies'}`),
      showsOn && h('div.segmented', { role: 'tablist' }, [['movie', 'Movies'], ['tv', 'Shows']].map(([t, l]) =>
        h(`a${t === type ? '.on' : ''}`, { href: href({ type: t, page: '' }), role: 'tab' }, l))),
      h('div.segmented', { role: 'tablist', 'aria-label': 'Ranking' },
        res.hasRatings && h(`a${by === 'rated' ? '.on' : ''}`, { href: href({ by: 'rated', page: '' }), role: 'tab' }, icon('star'), 'Top rated'),
        h(`a${by === 'popular' ? '.on' : ''}`, { href: href({ by: 'popular', page: '' }), role: 'tab' }, icon('heart'), 'Most popular'))),
    !res.hasRatings && h('p.muted.small', 'Ranked by popularity. Score rankings appear once the catalog has critic or audience scores.'),
    h(`ol.rank-list${res.items.some((m) => m.rating) ? '' : '.no-scores'}`, res.items.slice(0, Math.max(0, 100 - offset)).map((m, i) => rankRow(m, offset + i + 1))),
    page < Math.min(res.totalPages, Math.ceil(100 / 30)) && h('nav.pager', h('a.btn-ghost', { href: href({ page: page + 1 }) }, `Show #${offset + 31}–${Math.min(offset + 60, 100)}`)));
}

function rankRow(m, rank) {
  const entry = getEntry(m.id);
  const isTv = m.type === 'tv';
  const [, accent] = paletteFor(m);
  return h('li.rank-row', { style: { '--card-ac': accent } },
    h('span.rank-num', { class: rank <= 3 ? `rank-num top${rank}` : 'rank-num' }, `#${rank}`),
    h('a.rank-cover', { href: titleHref(m), tabIndex: -1 }, poster(m, 'sm')),
    h('div.rank-main',
      h('a.rank-title', { href: titleHref(m) }, m.title),
      m.genres?.length ? h('div.rank-genres', m.genres.slice(0, 4).map((g) => h('span', g))) : null),
    h('div.rank-col.rank-score', m.rating ? [h('strong', m.ratingSource === 'Metacritic' ? String(m.rating) : `${m.rating}%`), h('span.muted.small', isTv ? 'TVmaze' : m.ratingSource || 'critics')] : h('span.muted', '–')),
    h('div.rank-col', h('strong', isTv ? 'TV Show' : 'Movie'), h('span.muted.small', isTv ? (m.episodes ? `${m.episodes} episodes` : '') : m.runtime ? runtime(m.runtime) : '')),
    h('div.rank-col', h('strong', m.year || '–'), h('span.muted.small', m.director ? m.director.split(', ')[0] : '')),
    h('div.rank-col.rank-act', entry
      ? h('span.status-dot', { style: { '--c': STATUSES[entry.status].color } }, statusLabel(entry.status, m.type))
      : h('button.btn-ghost.small', { type: 'button', onclick: () => { saveEntry(m, { status: 'planning' }); toast(`Added “${m.title}” to Plan to watch`); } }, icon('plus'), 'Plan')));
}
