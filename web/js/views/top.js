// The hundred best rated or most popular titles: a number, a poster and a name. The rest is on the title's page.
import { getSettings, getEntry, getEntries } from '../store.js';
import { h, icon, poster, titleHref, metaLine, loadPages, showMore } from '../ui.js';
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
  const list = h(`ol.rank-list`, rows(res.items, 0));

  // How far through the list you are. It needs all 100, so it fills in after the page is up.
  const seen = getEntries({ type }).some((e) => e.status === 'completed') && h('p.top-seen.muted');
  loadPages(load, Math.min(4, res.totalPages)).then(({ items }) => {
    const list100 = items.slice(0, 100);
    const n = list100.filter((m) => getEntry(m.id)?.status === 'completed').length;
    if (n && seen) seen.append(
`You’ve watched ${n} of ${list100.length}`);
  }).catch(() => {}); // the list itself is unaffected

  return h('div.page.top-page',
    h('header.page-head',
      h('h1', 'Top 100'),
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
  const seen = getEntry(m.id)?.status === 'completed';
  return h('li', h('a.rank-row', { href: titleHref(m) },
    h('span.rank-num', String(rank)),
    poster(m, 'sm'),
    h('span.cell-title', h('span.t', m.title), h('span.muted.small', metaLine(m))),
    seen && h('span.seen-mark', { role: 'img', 'aria-label': 'Watched' }, icon('check'))));
}
