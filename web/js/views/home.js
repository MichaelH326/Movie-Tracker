// Home answers one question, "what do I watch next?": one film with one thing to do, and a row of ideas under it.
// Everything there is to look through (new films, genres, rankings, people) is on Search.
import { getEntries, getEntry, saveEntry, getSettings, librarySize, getSync, statusLabel } from '../store.js';
import { h, icon, poster, titleHref, shelf, cardGrid, metaLine, plusOne, episodesSeen, planButton, markWatched, change } from '../ui.js';
import { section, provider, top, trending, details } from '../api.js';
import { accountsHere } from '../account.js';

let place = 0; // which of your next films is showing; kept while you're in the app

export default async function home() {
  const { showsEnabled } = getSettings();
  const demo = provider() === 'demo';
  const entries = getEntries();
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  // What you've started comes before what you've planned.
  const next = [
    ...entries.filter((e) => e.status === 'watching').sort(byUpdated),
    ...entries.filter((e) => e.status === 'planning' && !(e.media.year > new Date().getFullYear())).sort((a, b) => b.createdAt - a.createdAt),
  ];

  // Ideas follow what you rated highly most recently, then what everyone is watching.
  const loved = entries.filter((e) => e.status === 'completed' && (e.score >= 80 || e.favorite))
    .sort((a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || '') || byUpdated(a, b)).slice(0, 4);
  const [popular, hot, best, shows, ...similar] = await Promise.all([
    section('movie', 'popular').catch(() => null),
    demo ? null : trending('movie').catch(() => null), // recent Wikipedia pageviews
    loved.length ? top('movie', 'rated').catch(() => null) : null,
    showsEnabled && !demo ? section('tv', 'popular').catch(() => null) : null,
    ...loved.map((e) => details(e.id).then((d) => d.recommendations || []).catch(() => [])),
  ]);
  // A film you've just added stays in the row until you come back, so it doesn't vanish under your finger.
  const known = (m) => { const e = getEntry(m.id); return e && Date.now() - e.updatedAt > 36e5; };
  const ideas = new Map();
  const lists = [...similar, hot || popular?.items || [], shows?.items || [], best?.items || []].map((l) => l.filter((m) => m.poster && !known(m)));
  for (let i = 0; ideas.size < 20 && lists.some((l) => l[i]); i++) for (const l of lists) if (l[i]) ideas.set(l[i].id, l[i]); // in turn, so yours and everyone's mix

  const page = h('div.page.home', h('h1.sr-only', 'Home'));
  if (!librarySize()) {
    page.append(welcome(), h('section.shelf', h('header.shelf-head', h('h2', 'Popular')), cardGrid([...ideas.values()].slice(0, 18))));
    return page;
  }
  if (next.length) page.append(upNext(next));
  page.append(shelf(loved.length ? 'For you' : 'Popular', [...ideas.values()]));
  return page;
}

/** The film to watch next, large, with the one thing left to do. "Something else" turns to the next one. */
function upNext(list) {
  const box = h('section.next', { 'aria-label': 'Up next' });
  const draw = () => {
    const e = list[place % list.length], m = e.media;
    box.replaceChildren(
      h('a.next-art', { href: titleHref(m), tabIndex: -1, 'aria-hidden': 'true' }, poster(m, 'lg')),
      h('div.next-copy',
        h('h2.title', h('a', { href: titleHref(m) }, m.title)),
        h('p.facts', m.type === 'tv' && e.status === 'watching' ? episodesSeen(e) : metaLine(m)),
        h('div.actions', step(e),
          list.length > 1 && h('button.btn-text', { type: 'button', dataset: { focusKey: 'else' }, onclick: () => { place = (place + 1) % list.length; draw(); box.querySelector('[data-focus-key]')?.focus({ preventScroll: true }); } }, 'Something else'))));
  };
  draw();
  return box;
}

/** A film gets watched, a show gets started or carried on. */
function step(e) {
  const m = e.media;
  if (m.type !== 'tv') return h('button.btn', { type: 'button', onclick: () => markWatched(m) }, icon('check'), 'Mark as watched');
  if (e.status === 'watching') return plusOne(e, '.btn');
  return h('button.btn', { type: 'button', onclick: () => change(m, () => saveEntry(m, { status: 'watching' }), `${m.title}: ${statusLabel('watching', 'tv')}`) }, icon('play'), 'Start watching');
}

/** First visit, while the library is empty: what Kinora is for, and how to start. */
function welcome() {
  return h('section.welcome',
    h('h2.title', 'Keep track of the films you watch'),
    h('div.actions',
      h('button.btn', { type: 'button', onclick: () => window.dispatchEvent(new Event('kinora:search')) }, 'Find a film'),
      h('a.btn-text', { href: '#/settings?at=import' }, 'Import my list')),
    !getSync()?.account && accountsHere() && h('p.muted.small', h('a.link', { href: '#/signin' }, 'Sign in'), ' to keep your library on every device.'));
}
