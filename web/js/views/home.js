// Home: featured titles, then what you're in the middle of, then rows of posters
// that scroll sideways (Netflix-style), with a ranked Top 10 row.
import { getEntries, getEntry, getSettings, statusLabel, librarySize, getDevice, updateDevice, backupDue } from '../store.js';
import { h, icon, poster, titleHref, shelf, metaLine, progressBar, plusOne, runtime, statusPicker, markWatched, quickRating, onImageFail } from '../ui.js';
import { section, sectionsFor, provider, top, genres, trending } from '../api.js';
import { genreTile } from './genres.js';
import { downloadBackup } from '../backup.js';

export default async function home() {
  const { showsEnabled } = getSettings();
  const entries = getEntries();
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  const watching = entries.filter((e) => e.status === 'watching').sort(byUpdated);
  const planning = entries.filter((e) => e.status === 'planning').sort((a, b) => b.createdAt - a.createdAt);

  // Only recent ones: an imported library can hold hundreds of unrated films.
  const unrated = entries.filter((e) => e.status === 'completed' && !e.score && Date.now() - e.updatedAt < 30 * 864e5).sort(byUpdated).slice(0, 2);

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

  // Suggestions are for something new: titles you've finished or dropped aren't featured.
  const seen = (m) => ['completed', 'dropped'].includes(getEntry(m.id)?.status);
  const pool = (results[0]?.value?.items || []).filter((m) => m.overview && m.poster && !seen(m)).slice(0, 6);
  const shown = new Set(pool.map((m) => m.id));
  const pickOf = (t10.items || []).filter((m) => m.poster && m.overview && !shown.has(m.id) && !seen(m))[new Date().getDate() % 5] || null;
  const rankOf = (m) => (hot ? `Trending #${hot.indexOf(m) + 1}` : 'Popular');
  if (!librarySize() && !getDevice().welcomeClosed) root.append(welcome());
  if (pool.length) root.append(billboard(pool), heroCards(pool, rankOf)); // the billboard on wide screens, cards on phones (CSS picks)

  if (backupDue()) page.append(backupNote());
  if (watching.length) {
    page.append(h('section.shelf',
      h('header.shelf-head', h('h2', 'Continue watching'), h('a.more', { href: '#/list?status=watching' }, 'View all')),
      h('div.continue', watching.slice(0, 6).map(continueItem))));
  }
  if (planning.length) {
    const next = shelf('Up next', planning.slice(0, 20).map((e) => e.media), '#/list?status=planning');
    next.classList.add('up-next');
    page.append(next);
  }

  if (unrated.length) {
    page.append(h('section.shelf',
      h('header.shelf-head', h('h2', 'Rate what you watched')),
      h('div.to-rate', unrated.map((e) => h('div.to-rate-item',
        h('a.continue-art', { href: titleHref(e.media), tabIndex: -1 }, poster(e.media, 'sm')),
        h('div.continue-body', h('a.continue-title', { href: titleHref(e.media) }, e.media.title), quickRating(e.media)))))));
  }

  // Home rows show real posters first; the generated stand-ins are for lists where every title matters.
  const withArt = (items) => { const a = items.filter((m) => m.poster); return a.length >= 8 ? a : items; };
  const ranked = t10.items?.length
    ? shelf(t10.by === 'rated' ? 'Top 10 movies of all time' : 'All-time favorites', withArt(t10.items), '#/top', { ranked: true }) : null;
  // The featured titles are already at the top of the page, so the first row carries on after them.
  const rest = (items) => { const a = items.filter((m) => !shown.has(m.id)); return a.length >= 8 ? a : items; };
  results.forEach((r, i) => {
    const [t, k, title] = rows[i];
    if (r.status === 'fulfilled') page.append(shelf(title, withArt(i ? r.value.items : rest(r.value.items)), `#/browse?${t === 'tv' ? 'type=tv&' : ''}section=${k}`));
    if (i === 0 && ranked) page.append(ranked);
    if (i === 1 && gs.length) page.append(genreRail(gs));
    if (i === 1 && pickOf) page.append(criticsPick(pickOf));
  });
  root.append(page);
  return root;
}

/** A featured poster; the image host sometimes refuses a burst of requests, so a failed one is tried again. */
function art(m) {
  const img = h('img', { src: m.poster, alt: '' });
  onImageFail(img, () => { img.style.visibility = 'hidden'; });
  return img;
}

/** First visit, while the library is empty: what Kinora is for, and the two ways to start. */
function welcome() {
  return h('section.welcome', { 'aria-labelledby': 'welcome-title' },
    h('div.welcome-copy',
      h('h1#welcome-title', 'Keep track of the movies you watch'),
      h('p', 'Add a movie, or bring your history from Letterboxd or IMDb. No account: your library is saved in this browser only. ',
        h('a', { href: '#/settings?at=backup' }, 'How that works'))),
    h('div.welcome-actions',
      h('button.btn', { type: 'button', onclick: () => window.dispatchEvent(new Event('kinora:search')) }, 'Add a movie'),
      h('a.btn-ghost', { href: '#/settings?at=import' }, 'Import my list')),
    h('button.icon-btn.welcome-close', { type: 'button', 'aria-label': 'Close welcome', onclick: () => updateDevice({ welcomeClosed: true }) }, icon('x')));
}

/** Shown now and then once there's a library worth keeping (see backupDue). */
function backupNote() {
  const n = librarySize();
  return h('section.backup-note', { 'aria-label': 'Back up your library' },
    h('p', h('strong', `Your ${n} titles are saved only in this browser. `),
      'A backup file keeps them safe and moves them to another device. ', h('a', { href: '#/settings?at=backup' }, 'How it works')),
    h('div.row',
      h('button.btn-ghost.small', { type: 'button', onclick: downloadBackup }, 'Download backup'),
      h('button.backup-later', { type: 'button', onclick: () => updateDevice({ backupNoteAt: Date.now() }) }, 'Not now')));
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
      : h('button.btn-ghost.small', { type: 'button', onclick: () => markWatched(m) }, icon('check'), 'Watched'));
}

/** Featured titles, one at a time: copy left, poster right, on the plain page. Changes only by dot, or by swipe. */
function billboard(items) {
  let at = 0;
  const slides = items.map((m, i) => {
    const genres = (m.genres || []).slice(0, 3);
    const facts = [m.year, m.type === 'tv' ? (m.episodes ? `${m.episodes} episodes` : 'Series') : m.runtime ? runtime(m.runtime) : null, m.rating ? (m.ratingSource === 'Metacritic' ? `Metacritic ${m.rating}` : m.type === 'tv' ? `${m.rating}% on TVmaze` : `${m.rating}% critics`) : null].filter(Boolean);
    return h(`article.bb-slide${i ? '' : '.on'}`, { 'aria-hidden': i ? 'true' : 'false' },
      h('a.bb-poster', { href: titleHref(m), tabIndex: -1, 'aria-hidden': 'true' }, art(m)),
      h('div.bb-copy',
        h('h2.bb-title', h('a', { href: titleHref(m) }, m.title)),
        h('div.bb-facts', facts.map((f) => h('span', f)), genres.length ? h('span.bb-genres', genres.join(' · ')) : null),
        h('p.bb-text', m.overview),
        h('div.bb-actions',
          h('button.btn.btn-light', { type: 'button', onclick: (e) => statusPicker(m, e.currentTarget) }, icon(getEntry(m.id) ? 'edit' : 'plus'), getEntry(m.id) ? statusLabel(getEntry(m.id).status, m.type) : 'Add to list'),
          h('a.btn.btn-glass', { href: titleHref(m) }, icon('info'), 'More info'))));
  });
  const thumbs = items.map((m, i) => h(`button.bb-thumb${i ? '' : '.on'}`, { type: 'button', 'aria-label': `Show ${m.title}`, 'aria-current': i ? 'false' : 'true', onclick: () => show(i) }, art(m)));
  const el = h('section.billboard', { 'aria-roledescription': 'carousel', 'aria-label': 'Featured' },
    slides, h('div.bb-thumbs', thumbs));
  // Swipe left or right on touch screens.
  let x0 = null;
  el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 40) show(at + (dx < 0 ? 1 : -1));
  }, { passive: true });
  function show(i) {
    at = (i + items.length) % items.length;
    slides.forEach((s, j) => { s.classList.toggle('on', j === at); s.setAttribute('aria-hidden', j === at ? 'false' : 'true'); });
    thumbs.forEach((t, j) => { t.classList.toggle('on', j === at); t.setAttribute('aria-current', j === at ? 'true' : 'false'); });
  }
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
  const metacritic = m.ratingSource === 'Metacritic';
  return h('section.pick',
    h('a.pick-poster', { href: titleHref(m), tabIndex: -1 }, art(m),
      m.rating ? h('span.stub', h('strong', metacritic ? m.rating : `${m.rating}%`), h('span.stub-by', metacritic ? 'Metacritic' : 'Critics')) : null),
    h('div.pick-copy',
      h('div.pick-label', 'Critics’ pick'),
      h('h2.pick-title', h('a', { href: titleHref(m) }, m.title)),
      h('div.pick-facts', [m.year, m.runtime ? runtime(m.runtime) : null, (m.genres || []).slice(0, 2).join(' · ')].filter(Boolean).join(' · ')),
      h('p.pick-text', m.overview),
      h('div.pick-actions',
        h('button.btn.btn-light', { type: 'button', onclick: (e) => statusPicker(m, e.currentTarget) }, icon('plus'), 'Add to list'),
        h('a.btn.btn-glass', { href: titleHref(m) }, 'Details'))));
}

/** Phones: the featured titles as swipeable cards (poster and info side by side, the next card peeking in). */
function heroCards(items, label) {
  return h('section.m-hero', { 'aria-label': 'Featured' },
    h('div.m-hero-track', items.map((m) => {
      const facts = [m.year, m.runtime ? runtime(m.runtime) : null, m.rating ? (m.ratingSource === 'Metacritic' ? `Metacritic ${m.rating}` : `${m.rating}%`) : null].filter(Boolean);
      const entry = getEntry(m.id);
      return h('article.m-hero-card',
        h('a.mh-poster', { href: titleHref(m), tabIndex: -1 }, art(m)),
        h('div.mh-copy',
          h('div.mh-tag', label(m)),
          h('a.mh-title', { href: titleHref(m) }, m.title),
          h('div.mh-facts', facts.join(' · ')),
          h('p.mh-text', m.overview),
          h('div.mh-actions',
            h('button.btn.btn-light.mh-add', { type: 'button', 'aria-label': `Add ${m.title} to a list`, onclick: (e) => statusPicker(m, e.currentTarget) }, icon(entry ? 'edit' : 'plus'), entry ? statusLabel(entry.status, m.type) : 'Add'),
            !entry && h('a.btn.btn-glass.mh-more', { href: titleHref(m) }, 'Details')))); // a longer status needs the width; the poster and title link there too
    })));
}
