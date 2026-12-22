// Home answers "what do I watch next?": what you left unfinished, then what you've planned, then a few suggestions.
// Lists of everything (genres, coming soon, rankings) live on Browse and Top 100.
import { getEntries, getEntry, saveEntry, getSettings, librarySize, getDevice, getSync, updateDevice, statusLabel } from '../store.js';
import { h, icon, poster, titleHref, shelf, metaLine, progressBar, plusOne, episodesSeen, planButton, markWatched, ratePrompt, onImageFail, change } from '../ui.js';
import { deck } from '../deck.js';
import { section, provider, top, trending, details } from '../api.js';
import { accountsHere } from '../account.js';

export default async function home() {
  const { showsEnabled } = getSettings();
  const demo = provider() === 'demo';
  const entries = getEntries();
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  const planning = entries.filter((e) => e.status === 'planning').sort((a, b) => b.createdAt - a.createdAt);
  // Unfinished: anything you're watching, then films you've just watched but not rated. Only recent ones, because an
  // imported library can hold hundreds of unrated films.
  const unfinished = [
    ...entries.filter((e) => e.status === 'watching').sort(byUpdated).slice(0, 6),
    ...entries.filter((e) => e.status === 'completed' && !e.score && Date.now() - e.updatedAt < 30 * 864e5).sort(byUpdated).slice(0, 2),
  ];

  // What you rated highly most recently decides the first suggestions.
  const loved = entries.filter((e) => e.status === 'completed' && (e.score >= 80 || e.favorite))
    .sort((a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || '') || byUpdated(a, b)).slice(0, 3);

  const [popular, recent, shows, best, hot, ...similar] = await Promise.all([
    section('movie', 'popular').catch(() => null),
    demo ? null : section('movie', 'recent').catch(() => null),
    showsEnabled && !demo ? section('tv', 'popular').catch(() => null) : null,
    top('movie', 'rated').catch(() => null),
    demo ? null : trending('movie').catch(() => null), // recent Wikipedia pageviews; replaces all-time popularity when available
    ...loved.map((e) => details(e.id).then((d) => d.recommendations || []).catch(() => [])),
  ]);
  const leading = hot || popular?.items || [];

  // Suggestions are for something new, so titles already in your library aren't featured. One you've just added stays
  // until you come back, so the card doesn't vanish under your finger.
  const known = (m) => { const e = getEntry(m.id); return e && Date.now() - e.updatedAt > 36e5 ? e.status : ''; };
  const fits = (m) => m.overview && m.poster && !known(m);
  const shown = new Set();
  const take = (items, why, n) => items.filter((m) => fits(m) && !shown.has(m.id)).slice(0, n).map((m) => { shown.add(m.id); return [m, why(m)]; });
  const personal = loved.flatMap((e, i) => take(similar[i], () => `Because you liked ${e.media.title}`, loved.length > 1 ? 1 : 2));
  const general = take(leading, (m) => (hot ? `Trending #${hot.indexOf(m) + 1}` : 'Popular'), personal.length ? 3 : 5);
  const picks = (best?.items || []).filter((m) => fits(m) && !shown.has(m.id));
  const critics = take(picks.slice(new Date().getDate() % 5), () => 'Critics’ pick', 1);
  // Taken in turn, so yours and everyone's sit side by side.
  const featured = [];
  for (const lists = [personal, general, critics].map((l) => [...l]); lists.some((l) => l.length);) for (const l of lists) if (l.length) featured.push(l.shift());

  // Rows show real posters first; the generated stand-ins are for lists where every title matters.
  const row = (items = []) => {
    const fresh = items.filter((m) => !shown.has(m.id));
    const unseen = fresh.filter((m) => !['completed', 'dropped'].includes(known(m)));
    const rest = unseen.length >= 8 ? unseen : fresh;
    const withArt = rest.filter((m) => m.poster);
    return withArt.length >= 8 ? withArt : rest;
  };

  const page = h('div.page.home', h('h1.sr-only', 'Home'));
  if (demo) {
    page.append(h('div.notice', h('div', h('strong', 'Demo catalog. '), 'Showing a small built-in set of titles. Connect a Kinora catalog server in Settings to browse everything.'),
      h('a.btn-ghost.small', { href: '#/settings' }, 'Settings')));
  }
  const first = !librarySize() && !getDevice().welcomeClosed;
  if (first) page.append(welcome());
  if (unfinished.length) {
    page.append(h('section.shelf',
      h('header.shelf-head', h('h2', 'Pick up where you left off')),
      h('div.continue', unfinished.map(continueItem))));
  }
  // The lead: your own plans or, until there are any, the suggestions.
  const lead = planning.length ? deck({ title: 'Up next', href: '#/list?status=planning', items: planning.map((e) => ({ media: e.media, line: metaLine(e.media), action: planned })) })
    : featured.length ? deck({ title: 'Something new', items: featured.map(([m, why]) => ({ media: m, line: `${why} ⋅ ${metaLine(m)}`, action: (x) => planButton(x) })) }) : null;
  if (planning.length && featured.length) page.append(featuredRow(featured));
  page.append(shelf(hot ? 'Trending now' : 'Popular', row(leading), '#/browse?section=popular'));
  if (shows?.items) page.append(shelf('Popular shows', row(shows.items), '#/browse?type=tv&section=popular'));
  if (recent?.items) page.append(shelf('New releases', row(recent.items), '#/browse?section=recent'));
  if (lead && first) page.firstElementChild.nextElementSibling.after(lead);
  return lead && !first ? h('div', lead, page) : page;
}

/** The next step for something you've planned: a film gets watched, a show gets started. */
function planned(m) {
  if (m.type === 'tv') return h('button.btn', { type: 'button', onclick: () => change(m, () => saveEntry(m, { status: 'watching' }), `${m.title}: ${statusLabel('watching', 'tv')}`) }, icon('play'), 'Start watching');
  if (m.year > new Date().getFullYear()) return h('a.btn-ghost', { href: titleHref(m) }, 'Not out yet');
  return h('button.btn', { type: 'button', onclick: () => markWatched(m) }, icon('check'), 'Watched');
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
      h('p', 'Add a movie, or bring your history from Letterboxd or IMDb. ', ...(getSync()?.account ? ['Everything is saved to your account.']
        : accountsHere() ? ['No account needed, but ', h('a', { href: '#/settings?at=sync' }, 'sign in'), ' and your library follows you to every device.']
          : ['No account: your library is saved in this browser only. ', h('a', { href: '#/settings?at=backup' }, 'How that works')]))),
    h('div.welcome-actions',
      h('button.btn', { type: 'button', onclick: () => window.dispatchEvent(new Event('kinora:search')) }, 'Add a movie'),
      h('a.btn-ghost', { href: '#/settings?at=import' }, 'Import my list')),
    h('button.icon-btn.welcome-close', { type: 'button', 'aria-label': 'Close welcome', onclick: () => updateDevice({ welcomeClosed: true }) }, icon('x')));
}

/** One unfinished title and the single thing left to do with it. */
function continueItem(e) {
  const m = e.media;
  const toRate = e.status === 'completed';
  return h('div.continue-item',
    h('a.continue-art', { href: titleHref(m), tabIndex: -1, 'aria-hidden': 'true' }, poster(m, 'sm')),
    h('div.continue-body',
      h('a.continue-title', { href: titleHref(m) }, m.title),
      h('div.muted.small', toRate ? 'Watched, not rated yet' : m.type === 'tv' ? episodesSeen(e) : metaLine(m)),
      m.type === 'tv' && !toRate ? h('div.continue-progress', progressBar(e)) : null),
    toRate ? h('button.btn-ghost.small', { type: 'button', onclick: () => ratePrompt(m) }, icon('star'), 'Rate')
      : m.type === 'tv' ? plusOne(e)
        : h('button.btn-ghost.small', { type: 'button', onclick: () => markWatched(m) }, icon('check'), 'Watched'));
}

/** Suggestions with enough to decide on: poster, why it's here, and what it's about. The same card on every screen. */
function featuredRow(items) {
  return h('section.shelf',
    h('header.shelf-head', h('h2', 'Something new')),
    h('div.feature-track', items.map(([m, why]) => h('article.feature',
      h('a.feature-poster', { href: titleHref(m), tabIndex: -1, 'aria-hidden': 'true' }, art(m)),
      h('div.feature-copy',
        h('div.feature-why', why),
        h('a.feature-title', { href: titleHref(m) }, m.title),
        h('div.muted.small', metaLine(m)),
        h('p.feature-text', m.overview),
        planButton(m))))));
}
