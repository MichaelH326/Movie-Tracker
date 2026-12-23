// Home answers one question, "what do I watch next?": your next films to swipe through, and a row of ideas under them.
// Everything there is to look through (new films, genres, rankings, people) is on Search.
import { getEntries, getEntry, saveEntry, getSettings, librarySize, getSync, statusLabel } from '../store.js';
import { h, icon, poster, titleHref, shelf, cardGrid, metaLine, plusOne, episodesSeen, markWatched, change } from '../ui.js';
import { section, provider, top, trending, details } from '../api.js';
import { accountsHere } from '../account.js';

let place = { id: '', at: 0 }; // which of your next films is in the middle; kept while you're in the app

export default async function home() {
  const { showsEnabled } = getSettings();
  const demo = provider() === 'demo';
  const entries = getEntries();
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  // What you've started comes before what you've planned.
  const next = [
    ...entries.filter((e) => e.status === 'watching').sort(byUpdated),
    ...entries.filter((e) => e.status === 'planning' && !(e.media.year > new Date().getFullYear())).sort((a, b) => b.createdAt - a.createdAt),
  ].slice(0, 20); // the whole list is in Library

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

/** Your next films side by side. The one in the middle is large, with its name and the one thing left to do under it. */
function upNext(list) {
  // A film that has just been watched is gone from the list, so the one after it takes its place.
  const found = list.findIndex((e) => e.id === place.id);
  let at = found >= 0 ? found : Math.min(place.at, list.length - 1);
  const items = list.map((e, i) => h('a.next-art', {
    href: titleHref(e.media), 'aria-label': e.media.title,
    onclick: (ev) => { if (i !== at) { ev.preventDefault(); show(i); } }, // one at the side comes to the middle first
    onfocus: () => { if (i !== at && items[i].matches(':focus-visible')) show(i); },
  }, poster(e.media, 'lg')));
  const track = h('div.next-track', items);
  const about = h('div.next-about', { 'aria-live': 'polite' });
  const actions = h('div.actions');
  const middle = (el) => el.offsetLeft + el.offsetWidth / 2 - track.clientWidth / 2;
  const show = (i, behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth') => track.scrollTo({ left: middle(items[i]), behavior });
  const arrow = (dir, cls, label) => h(`button.icon-btn.ring.next-arrow${cls}`, { type: 'button', 'aria-label': label, onclick: () => show(Math.max(0, Math.min(list.length - 1, at + dir))) }, icon('chevron'));
  const back = arrow(-1, '.back', 'Previous film'), ahead = arrow(1, '.ahead', 'Next film');
  const draw = () => {
    const e = list[at], m = e.media;
    place = { id: e.id, at };
    items.forEach((el, i) => el.classList.toggle('on', i === at));
    back.disabled = at === 0;
    ahead.disabled = at === list.length - 1;
    about.replaceChildren(
      h('h2.title', h('a', { href: titleHref(m) }, m.title)),
      h('p.facts', m.type === 'tv' && e.status === 'watching' ? episodesSeen(e) : metaLine(m)));
    actions.replaceChildren(step(e));
  };
  track.addEventListener('scroll', () => {
    const near = items.reduce((best, el, i) => (Math.abs(middle(el) - track.scrollLeft) < Math.abs(middle(items[best]) - track.scrollLeft) ? i : best), 0);
    if (near !== at) { at = near; draw(); }
  }, { passive: true });
  draw();
  requestAnimationFrame(() => show(at, 'instant'));
  return h('section.next', { 'aria-label': 'Up next' },
    h('div.next-stage', track, list.length > 1 && [back, ahead]),
    h('div.next-copy', about, actions));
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
    h('h2.title', 'Keep track of the movies you watch'),
    h('div.actions',
      h('button.btn', { type: 'button', onclick: () => window.dispatchEvent(new Event('kinora:search')) }, 'Find a movie'),
      h('a.btn-text', { href: '#/settings?at=import' }, 'Import my list')),
    !getSync()?.account && accountsHere() && h('p.muted.small', h('a.link', { href: '#/signin' }, 'Sign in'), ' to keep your library on every device.'));
}
