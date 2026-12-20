// Home: a full-width billboard of featured titles, then what you're in the middle of, then rows of posters
// that scroll sideways (Netflix-style), with a ranked Top 10 row.
import { getEntries, getEntry, getSettings, saveEntry, statusLabel } from '../store.js';
import { h, icon, poster, titleHref, shelf, metaLine, progressBar, plusOne, paletteFor, toast, runtime, statusPicker } from '../ui.js';
import { section, sectionsFor, provider, top, genres, trending } from '../api.js';
import { genreTile } from './genres.js';

export default async function home() {
  const { showsEnabled } = getSettings();
  const entries = getEntries();
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  const watching = entries.filter((e) => e.status === 'watching').sort(byUpdated);
  const planning = entries.filter((e) => e.status === 'planning').sort((a, b) => b.createdAt - a.createdAt);

  const page = h('div.page.home');
  const root = h('div.home-root');

  if (provider() === 'demo') {
    page.append(h('div.notice', h('div', h('strong', 'Demo catalog. '), 'Showing a small built-in set of titles. Connect a Kinora catalog server in Settings to browse everything.'),
      h('a.btn.small', { href: '#/settings' }, 'Settings')));
  }

  // Discovery data, loaded together.
  const rows = provider() === 'demo' ? [['movie', 'popular', 'Movies']] : [
    ['movie', 'popular', 'Trending now'], ['movie', 'recent', 'New releases'], ['movie', 'upcoming', 'Coming soon'],
    ...(showsEnabled ? [['tv', 'popular', 'Popular shows'], ['tv', 'airing', 'Airing now']] : []),
  ];
  const [results, t10, gs, hot] = await Promise.all([
    Promise.allSettled(rows.map(([t, k]) => section(t, k))),
    top('movie', 'rated').catch(() => ({ items: [] })),
    genres('movie').catch(() => []),
    provider() === 'demo' ? null : trending('movie').catch(() => null),
  ]);
  // Trending (recent Wikipedia pageviews) replaces the all-time popularity list when it's available.
  if (results[0]?.status === 'fulfilled') {
    if (hot) results[0] = { status: 'fulfilled', value: { items: hot } };
    else rows[0] = [rows[0][0], rows[0][1], 'Popular'];
  }

  const pool = (results[0]?.value?.items || []).filter((m) => m.overview && m.poster).slice(0, 6);
  const shown = new Set(pool.map((m) => m.id));
  const pickOf = (t10.items || []).filter((m) => m.poster && m.overview && !shown.has(m.id))[new Date().getDate() % 5] || null;
  if (pool.length) root.append(billboard(pool), heroCards(pool)); // the billboard on wide screens, cards on phones (CSS picks)

  if (watching.length) {
    page.append(h('section.shelf',
      h('header.shelf-head', h('h2', 'Continue watching'), h('a.more', { href: '#/list?status=watching' }, 'View all')),
      h('div.continue', watching.slice(0, 6).map(continueItem))));
  }
  if (planning.length) page.append(shelf('Up next', planning.slice(0, 20).map((e) => e.media), '#/list?status=planning'));

  // Home rows show real posters first; the generated stand-ins are for lists where every title matters.
  const withArt = (items) => { const a = items.filter((m) => m.poster); return a.length >= 8 ? a : items; };
  const ranked = t10.items?.length
    ? shelf(t10.by === 'rated' ? 'Top 10 movies of all time' : 'All-time favourites', withArt(t10.items), '#/top', { ranked: true }) : null;
  results.forEach((r, i) => {
    const [t, k, title] = rows[i];
    if (r.status === 'fulfilled') page.append(shelf(title, withArt(r.value.items), `#/browse?${t === 'tv' ? 'type=tv&' : ''}section=${k}`));
    if (i === 0 && ranked) page.append(ranked);
    if (i === 1 && gs.length) page.append(genreRail(gs));
    if (i === 1 && pickOf) page.append(criticsPick(pickOf));
  });
  root.append(page);
  return root;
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

/** Rotating hero: blurred key art fills the band, the sharp poster sits right, the copy left. */
function billboard(items) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let at = 0, timer = null;
  const slides = items.map((m, i) => {
    const [bg] = paletteFor(m);
    const genres = (m.genres || []).slice(0, 3);
    const facts = [m.year, m.type === 'tv' ? (m.episodes ? `${m.episodes} episodes` : 'Series') : m.runtime ? runtime(m.runtime) : null, m.rating ? (m.ratingSource === 'Metacritic' ? `Metacritic ${m.rating}` : m.type === 'tv' ? `${m.rating}% on TVmaze` : `${m.rating}% critics`) : null].filter(Boolean);
    return h(`article.bb-slide${i ? '' : '.on'}`, { style: { '--hero-bg': bg, '--poster-img': `url("${m.poster}")` }, 'aria-hidden': i ? 'true' : 'false' },
      h('div.bb-art', { 'aria-hidden': 'true' }),
      h('a.bb-poster', { href: titleHref(m), tabIndex: -1, 'aria-hidden': 'true' }, h('img', { src: m.poster, alt: '' })),
      h('div.bb-copy',
        h('div.bb-tag', h('span.bb-rank', `#${i + 1}`), ' in trending ', m.type === 'tv' ? 'shows' : 'movies'),
        h('h2.bb-title', h('a', { href: titleHref(m) }, m.title)),
        h('div.bb-facts', facts.map((f) => h('span', f)), genres.length ? h('span.bb-genres', genres.join(' · ')) : null),
        m.director && h('div.bb-credit', `${m.type === 'tv' ? 'Created' : 'Directed'} by ${m.director.split(', ').slice(0, 2).join(' & ')}`),
        h('p.bb-text', m.overview),
        h('div.bb-actions',
          h('button.btn.btn-light', { type: 'button', onclick: (e) => statusPicker(m, e.currentTarget) }, icon(getEntry(m.id) ? 'edit' : 'plus'), getEntry(m.id) ? statusLabel(getEntry(m.id).status, m.type) : 'Add to list'),
          h('a.btn.btn-glass', { href: titleHref(m) }, icon('info'), 'More info'))));
  });
  const thumbs = items.map((m, i) => h(`button.bb-thumb${i ? '' : '.on'}`, { type: 'button', 'aria-label': `Show ${m.title}`, onclick: () => { show(i); restart(); } }, h('img', { src: m.poster, alt: '' })));
  const el = h('section.billboard', { 'aria-roledescription': 'carousel', 'aria-label': 'Featured', onmouseenter: () => stop(), onmouseleave: () => restart(), onfocusin: () => stop() },
    slides, h('div.bb-thumbs', thumbs), h('div.bb-fade', { 'aria-hidden': 'true' }));
  // Swipe left or right on touch screens.
  let x0 = null;
  el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; stop(); }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 40) show(at + (dx < 0 ? 1 : -1));
    restart();
  }, { passive: true });
  function show(i) {
    at = (i + items.length) % items.length;
    slides.forEach((s, j) => { s.classList.toggle('on', j === at); s.setAttribute('aria-hidden', j === at ? 'false' : 'true'); });
    thumbs.forEach((t, j) => t.classList.toggle('on', j === at));
  }
  function stop() { clearInterval(timer); timer = null; }
  function restart() {
    stop();
    if (reduce || items.length < 2) return;
    timer = setInterval(() => (el.isConnected ? show(at + 1) : stop()), 8000);
  }
  restart();
  return el;
}

/** Broad genres as poster tiles in a sideways row, largest first. */
function genreRail(gs) {
  const broad = gs.filter((g) => g.kind !== 'subgenre' && g.count).sort((a, b) => b.count - a.count);
  return h('section.shelf.rail',
    h('header.shelf-head', h('h2', 'Browse by genre'), h('a.more', { href: '#/genres' }, 'All genres', icon('chevron'))),
    h('div.rail-body', h('div.rail-track.genre-track', broad.map((g) => genreTile(g, 'movie')))));
}

/** One title, large: a change of pace between the rows. */
function criticsPick(m) {
  const score = m.rating ? (m.ratingSource === 'Metacritic' ? `Metacritic ${m.rating}` : `${m.rating}% critics`) : '';
  return h('section.pick', { style: { '--poster-img': `url("${m.poster}")` } },
    h('div.pick-art', { 'aria-hidden': 'true' }),
    h('a.pick-poster', { href: titleHref(m), tabIndex: -1 }, h('img', { src: m.poster, alt: '' })),
    h('div.pick-copy',
      h('div.pick-label', 'Critics’ pick'),
      h('h2.pick-title', h('a', { href: titleHref(m) }, m.title)),
      h('div.pick-facts', [m.year, m.runtime ? runtime(m.runtime) : null, score, (m.genres || []).slice(0, 2).join(' · ')].filter(Boolean).join('  ·  ')),
      h('p.pick-text', m.overview),
      h('div.pick-actions',
        h('button.btn.btn-light', { type: 'button', onclick: (e) => statusPicker(m, e.currentTarget) }, icon('plus'), 'Add to list'),
        h('a.btn.btn-glass', { href: titleHref(m) }, 'Details'))));
}

/** Phones: the featured titles as swipeable cards (poster and info side by side, the next card peeking in). */
function heroCards(items) {
  return h('section.m-hero', { 'aria-label': 'Featured' },
    h('div.m-hero-track', items.map((m, i) => {
      const facts = [m.year, m.runtime ? runtime(m.runtime) : null, m.rating ? (m.ratingSource === 'Metacritic' ? `Metacritic ${m.rating}` : `${m.rating}%`) : null].filter(Boolean);
      return h('article.m-hero-card', { style: { '--poster-img': `url("${m.poster}")` } },
        h('div.mh-art', { 'aria-hidden': 'true' }),
        h('a.mh-poster', { href: titleHref(m), tabIndex: -1 }, h('img', { src: m.poster, alt: '' })),
        h('div.mh-copy',
          h('div.mh-tag', `Trending #${i + 1}`),
          h('a.mh-title', { href: titleHref(m) }, m.title),
          h('div.mh-facts', facts.join(' · ')),
          h('p.mh-text', m.overview),
          h('div.mh-actions',
            h('button.btn.btn-light.mh-add', { type: 'button', 'aria-label': `Add ${m.title} to a list`, onclick: (e) => statusPicker(m, e.currentTarget) }, icon(getEntry(m.id) ? 'edit' : 'plus'), getEntry(m.id) ? statusLabel(getEntry(m.id).status, m.type) : 'Add'),
            h('a.btn.btn-glass.mh-more', { href: titleHref(m) }, 'Details'))));
    })));
}
