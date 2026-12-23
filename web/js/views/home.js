// Home answers one question, "what do I watch next?": your next films to swipe through, then rows of ideas: some picked
// from what you liked, then what everyone is watching, what's new, what's coming and the best there is.
import { getEntries, getEntry, getSettings, librarySize, getSync, getFollows, today, isOut, caughtUp, seenDay } from '../store.js';
import { h, icon, poster, titleHref, shelf, outline, metaLine, episodesSeen, episodeName } from '../ui.js';
import { section, sectionsFor, provider, top, trending, details, person } from '../api.js';
import { yearToLookBack } from './year.js';
import { accountsHere } from '../account.js';

let place = { id: '', at: 0 }; // which of your next films is in the middle; kept while you're in the app

export default async function home() {
  const { showsEnabled } = getSettings();
  const demo = provider() === 'demo';
  const entries = getEntries();
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  // What you've started comes before what you've planned. What isn't out yet can't be next.
  const next = [
    ...entries.filter((e) => e.status === 'watching' && !caughtUp(e)).sort(byUpdated),
    ...entries.filter((e) => e.status === 'planning' && isOut(e.media)).sort((a, b) => b.createdAt - a.createdAt),
  ].slice(0, 20); // the whole list is in Library

  const page = h('div.page.home', h('h1.sr-only', 'Home'));
  if (!librarySize()) page.append(welcome());
  else {
    page.append(next.length ? upNext(next) : h('section.none-next', h('h2.title', 'What will you watch next?'), h('p.muted', 'Films you plan to watch wait for you here.')));
    const year = yearToLookBack();
    page.append(h('div.actions.home-actions', h('a.btn-ghost', { href: '#/tonight' }, 'Pick for me'), h('a.btn-ghost', { href: '#/puzzle' }, 'Puzzle'), year && h('a.btn-ghost', { href: `#/year/${year}` }, `Your ${year}`)));
    const then = onThisDay(entries);
    if (then) page.append(then);
  }
  // Your own films are on the device, so they never wait for the rows, which come from the server.
  const box = h('div', outline('rail'), outline('rail'));
  page.append(box);
  const filled = rows(entries, demo, showsEnabled).then((all) => box.replaceChildren(...(all.length ? all : [h('p.muted.no-ideas', navigator.onLine === false ? 'You’re offline. Ideas for more films come back with your connection.' : 'Couldn’t load ideas right now.')])));
  await Promise.race([filled, new Promise((done) => { setTimeout(done, 800); })]); // usually in time, so nothing moves
  return page;
}

async function rows(entries, demo, showsEnabled) {
  const byUpdated = (a, b) => b.updatedAt - a.updatedAt;
  // Ideas follow what you rated highly most recently.
  // A show that's still running counts while you're in it: it's never finished.
  const seenOn = (e) => (e.status === 'watching' && !e.finishedAt ? today(new Date(e.updatedAt)) : seenDay(e));
  const loved = entries.filter((e) => (e.status === 'completed' || e.status === 'watching') && (e.score >= 80 || e.favorite))
    .sort((a, b) => seenOn(b).localeCompare(seenOn(a)) || byUpdated(a, b)).slice(0, 4);
  const list = (type, key) => section(type, key).then((r) => r.items).catch(() => []);
  const has = new Set(sectionsFor('movie').map((s) => s.key));
  const [fromPeople, hot, recent, upcoming, best, acclaimed, shows, ...similar] = await Promise.all([
    demo ? [] : followedFilms(showsEnabled),
    (demo ? Promise.resolve(null) : trending('movie').catch(() => null)), // recent Wikipedia pageviews
    has.has('recent') ? list('movie', 'recent') : [],
    has.has('upcoming') ? list('movie', 'upcoming') : [],
    top('movie', 'rated').then((r) => r.items).catch(() => []),
    has.has('acclaimed') ? list('movie', 'acclaimed') : [],
    showsEnabled && !demo ? list('tv', 'popular') : [],
    ...loved.map((e) => details(e.id).then((d) => d.recommendations || []).catch(() => [])),
  ]);
  const popular = hot ? [] : await list('movie', 'popular');

  // A film you've just added stays in the row until you come back, so it doesn't vanish under your finger.
  const known = (m) => { const e = getEntry(m.id); return e && Date.now() - e.updatedAt > 36e5; };
  const ideas = new Map();
  for (let i = 0; ideas.size < 20 && similar.some((l) => l[i]); i++) for (const l of similar) if (l[i]?.poster && !known(l[i])) ideas.set(l[i].id, l[i]); // in turn, so they mix

  const out = [];
  const shown = new Set(); // a film is in one row only
  for (const [title, items, href] of [
    ['From people you follow', fromPeople, '#/people'],
    ['For you', [...ideas.values()]],
    hot ? ['Trending', hot] : ['Popular', popular, '#/browse?section=popular'],
    ['New releases', recent, '#/browse?section=recent'],
    ['Coming soon', upcoming, '#/browse?section=upcoming'],
    ['Popular shows', shows, '#/browse?type=tv'],
    ['Top rated', best, '#/top'],
    ['Award winners', acclaimed, '#/browse?section=acclaimed'],
  ]) {
    const row = items.filter((m) => m.poster && !shown.has(m.id)).slice(0, 20);
    if (row.length < (items === fromPeople ? 1 : 4)) continue;
    for (const m of row) shown.add(m.id);
    out.push(shelf(title, row, href));
  }
  return out;
}

/** What the people you follow have coming, soonest first, and then what came out in the last year. */
async function followedFilms(showsEnabled) {
  const now = today(), since = today(new Date(Date.now() - 365 * 864e5));
  const people = await Promise.all(getFollows().slice(0, 30).map((p) => person(p.id).catch(() => null)));
  const films = new Map(people.filter(Boolean).flatMap((p) => p.credits).map((c) => c.media)
    .filter((m) => m.date >= since && (showsEnabled || m.type === 'movie') && getEntry(m.id)?.status !== 'completed').map((m) => [m.id, m]));
  const all = [...films.values()];
  return [...all.filter((m) => m.date > now).sort((a, b) => a.date.localeCompare(b.date)), ...all.filter((m) => m.date <= now).sort((a, b) => b.date.localeCompare(a.date))];
}

/** A show you're in the middle of names the episode to put on. */
const whereYouAre = (e) => {
  const next = episodeName(e.media, e.progress + 1);
  return next.startsWith('S') ? `Next: ${next}` : episodesSeen(e);
};

/** Your next films side by side. The one in the middle is large, with its name under it; its own page has the rest. */
function upNext(list) {
  // A film that has been watched meanwhile is gone from the list, so the one after it takes its place.
  const found = list.findIndex((e) => e.id === place.id);
  let at = found >= 0 ? found : Math.min(place.at, list.length - 1);
  const items = list.map((e, i) => h('a.next-art', {
    href: titleHref(e.media), 'aria-label': e.media.title,
    onclick: (ev) => { if (i !== at) { ev.preventDefault(); show(i); } }, // one at the side comes to the middle first
    onfocus: () => { if (i !== at && items[i].matches(':focus-visible')) show(i); },
  }, poster(e.media, 'lg')));
  const track = h('div.next-track', items);
  const about = h('div.next-about', { 'aria-live': 'polite' });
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
      h('p.facts', m.type === 'tv' && e.status === 'watching' ? whereYouAre(e) : metaLine(m)));
  };
  track.addEventListener('scroll', () => {
    const near = items.reduce((best, el, i) => (Math.abs(middle(el) - track.scrollLeft) < Math.abs(middle(items[best]) - track.scrollLeft) ? i : best), 0);
    if (near !== at) { at = near; draw(); }
  }, { passive: true });
  draw();
  requestAnimationFrame(() => show(at, 'instant'));
  return h('section.next', { 'aria-label': 'Up next' },
    h('div.next-stage', track, list.length > 1 && [back, ahead]),
    about);
}

/** A film you watched on this date in another year: your favorite of them, when there are several. */
export function onThisDay(entries, now = today()) {
  const [e] = entries.filter((x) => x.status === 'completed' && x.finishedAt?.slice(4) === now.slice(4) && x.finishedAt < now)
    .sort((a, b) => b.score - a.score || b.favorite - a.favorite || b.finishedAt.localeCompare(a.finishedAt));
  if (!e) return null;
  const years = now.slice(0, 4) - e.finishedAt.slice(0, 4);
  return h('a.on-this-day', { href: titleHref(e.media) }, poster(e.media, 'xs'),
    h('span.cell-title', h('span.muted.small', years === 1 ? 'One year ago today, you watched' : `${years} years ago today, you watched`), h('span.t', e.media.title)), icon('chevron'));
}

/** First visit, while the library is empty: what Kinora is for, and how to start. */
function welcome() {
  return h('section.welcome',
    h('h2.title', 'Keep track of the movies you watch'),
    h('div.actions',
      h('a.btn', { href: '#/start' }, 'Add films you’ve seen'),
      h('a.btn-text', { href: '#/settings?at=import' }, 'Import my list')),
    !getSync()?.account && accountsHere() && h('p.muted.small', h('a.link', { href: '#/signin' }, 'Sign in'), ' to keep your library on every device.'));
}
