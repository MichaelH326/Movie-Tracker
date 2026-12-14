// Home: what you're in the middle of comes first, then a few rows to discover something new.
// An empty library gets a featured title and a one-line explanation instead.
import { getEntries, getEntry, getSettings, saveEntry, statusLabel } from '../store.js';
import { h, icon, poster, titleHref, shelf, metaLine, progressBar, plusOne, paletteFor, toast, runtime, statusPicker } from '../ui.js';
import { section, sectionsFor, provider, top } from '../api.js';

export default async function home() {
  const { showsEnabled } = getSettings();
  const entries = getEntries();
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  const watching = entries.filter((e) => e.status === 'watching').sort(byUpdated);
  const planning = entries.filter((e) => e.status === 'planning').sort((a, b) => b.createdAt - a.createdAt);

  const page = h('div.page.home');

  if (provider() === 'demo') {
    page.append(h('div.notice', h('div', h('strong', 'Demo catalog. '), 'Showing a small built-in set of titles. Connect a Reeltrack catalog server in Settings to browse everything.'),
      h('a.btn.small', { href: '#/settings' }, 'Settings')));
  }

  // Discovery data, loaded together.
  const rows = provider() === 'demo' ? [['movie', 'popular', 'Movies']] : [
    ['movie', 'popular', 'Trending now'], ['movie', 'recent', 'New releases'], ['movie', 'upcoming', 'Coming soon'],
    ...(showsEnabled ? [['tv', 'popular', 'Popular shows'], ['tv', 'airing', 'Airing now']] : []),
  ];
  const [results, t10] = await Promise.all([
    Promise.allSettled(rows.map(([t, k]) => section(t, k))),
    top('movie', 'rated').catch(() => ({ items: [] })),
  ]);

  if (!entries.length) {
    const pool = results[0]?.value?.items?.filter((m) => !getEntry(m.id) && m.overview).slice(0, 20) || [];
    if (pool.length) page.append(spotlight(pool[new Date().getDate() % pool.length]));
    page.append(h('p.home-hint', icon('plus'), 'Press ', h('strong', '+'), ' on any title to add it to a list. Your library, ratings and progress stay in this browser.'));
  }

  if (watching.length) {
    page.append(h('section.shelf',
      h('header.shelf-head', h('h2', 'Continue watching'), h('a.more', { href: '#/list?status=watching' }, 'View all')),
      h('div.continue', watching.slice(0, 6).map(continueItem))));
  }
  if (planning.length) page.append(shelf('Up next', planning.slice(0, 6).map((e) => e.media), '#/list?status=planning'));

  results.forEach((r, i) => {
    const [t, k, title] = rows[i];
    if (r.status === 'fulfilled') page.append(shelf(title, r.value.items, `#/browse?${t === 'tv' ? 'type=tv&' : ''}section=${k}`));
  });
  if (t10.items?.length) page.append(topTen(t10));
  return page;
}

function continueItem(e) {
  const m = e.media;
  return h('div.continue-item',
    h('a.continue-art', { href: titleHref(m), tabIndex: -1 }, poster(m, 'sm')),
    h('div.continue-body',
      h('a.continue-title', { href: titleHref(m) }, m.title),
      h('div.muted.small', metaLine(m)),
      m.type === 'tv' ? h('div.continue-progress', progressBar(e)) : null),
    m.type === 'tv'
      ? plusOne(e)
      : h('button.btn-ghost.small', { type: 'button', onclick: () => { saveEntry(m, { status: 'completed' }); toast(`Marked “${m.title}” as watched`); } }, icon('check'), 'Watched'));
}

function spotlight(m) {
  const [bg, ac] = paletteFor(m);
  const facts = [m.year, m.type === 'tv' ? (m.episodes ? `${m.episodes} episodes` : 'Series') : m.runtime ? runtime(m.runtime) : null, m.director && `Directed by ${m.director.split(', ')[0]}`].filter(Boolean);
  return h('section.spotlight', { style: { '--hero-bg': bg, '--hero-ac': ac, ...(m.poster ? { '--poster-img': `url("${m.poster}")` } : {}) } },
    h('a.spotlight-art', { href: titleHref(m), 'aria-label': m.title }, poster(m)),
    h('div.spotlight-body',
      h('div.eyebrow', 'Featured'),
      h('h2.spotlight-title', h('a', { href: titleHref(m) }, m.title)),
      h('div.facts', facts.join(' ⋅ ')),
      h('p.spotlight-text', m.overview),
      h('div.row',
        h('button.btn', { type: 'button', onclick: (e) => statusPicker(m, e.currentTarget) }, icon('plus'), 'Add to list'),
        h('a.btn-ghost', { href: titleHref(m) }, 'Details'))));
}

/** MAL / AniList style ranked preview. */
function topTen(res) {
  return h('section.shelf',
    h('header.shelf-head', h('h2', res.by === 'rated' ? 'Top 10 movies' : 'All-time favourites'), h('a.more', { href: '#/top' }, 'Top 100')),
    h(`ol.rank-list.compact${res.items.some((m) => m.rating) ? '' : '.no-scores'}`, res.items.slice(0, 10).map((m, i) => h('li.rank-row', { style: { '--card-ac': paletteFor(m)[1] } },
      h('span', { class: i < 3 ? `rank-num top${i + 1}` : 'rank-num' }, `${i + 1}`),
      h('a.rank-cover', { href: titleHref(m), tabIndex: -1 }, poster(m, 'xs')),
      h('div.rank-main', h('a.rank-title', { href: titleHref(m) }, m.title),
        m.genres?.length ? h('div.rank-genres', m.genres.slice(0, 3).map((g) => h('span', g))) : null),
      h('div.rank-col.rank-score', m.rating ? h('strong', `${m.rating}%`) : h('span.muted', m.year || '')),
      h('div.rank-col', h('strong', m.year || ''), h('span.muted.small', m.runtime ? runtime(m.runtime) : ''))))));
}
