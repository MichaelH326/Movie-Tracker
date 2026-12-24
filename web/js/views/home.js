// Home answers one question, "what do I watch next?": your next films to swipe through, then rows of ideas: some picked
// from what you liked, then what everyone is watching, what's new, what's coming and the best there is.
import { getEntries, getEntry, getSettings, librarySize, getSync, getFollows, today, isOut, caughtUp, seenDay } from '../store.js';
import { h, icon, poster, titleHref, card, shelf, outline, metaLine, episodesSeen, episodeName } from '../ui.js';
import { section, sectionsFor, provider, top, trending, details, person } from '../api.js';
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
  const loved = entries.filter((e) => (e.status === 'completed' || e.status === 'watching') && (e.score >= 80 || e.favorite))
    .sort((a, b) => seenDay(b).localeCompare(seenDay(a)) || byUpdated(a, b)).slice(0, 4);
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

  // The two charts keep their places, so the numbers are true. What's in them isn't in another row as well.
  const charts = hot ? hot.slice(0, 10) : [], ranked = best.slice(0, 15), now = today();
  const shown = new Set([...charts, ...ranked].map((m) => m.id)); // a film is in one row only
  const out = [];
  for (const [title, items, href, draw = shelf] of [
    ['From people you follow', fromPeople, '#/people'],
    ['For you', [...ideas.values()], '', large],
    hot ? ['Trending', charts, '', numbered] : ['Popular', popular, '#/browse?section=popular', large],
    ['New releases', recent, '#/browse?section=recent', named],
    ['Coming soon', upcoming.filter((m) => m.date > now), '#/browse?section=upcoming', dated],
    ['Popular shows', shows, '#/browse?type=tv'],
    ['Top rated', ranked, '#/top', chart],
    ['Award winners', acclaimed, '#/browse?section=acclaimed', golden],
  ]) {
    const whole = items === charts || items === ranked;
    const row = whole ? items : items.filter((m) => m.poster && !shown.has(m.id)).slice(0, 20);
    if (row.length < (items === fromPeople ? 1 : 4)) continue;
    for (const m of row) shown.add(m.id);
    out.push(draw(title, row, href));
  }
  return out;
}

// Every row on Home has a look that says what it is, so they can be told apart without reading their names.
const looks = (cls, row) => { row.classList?.add(...cls.split(' ')); return row; };
/** Picked for you: the largest posters. */
const large = (title, items, href) => looks('shelf-large', shelf(title, items, href));
/** On gold. */
const golden = (title, items, href) => looks('band gold', shelf(title, items, href));
/** What's new is what you may not know yet, so with its name. */
const named = (title, items, href) => looks('named', shelf(title, items, href, (m) => card(m, { caption: m.title, ticked: true })));
/** The ten most looked up, each beside its place. */
const numbered = (title, items, href) => looks('band numbered', shelf(title, items, href, (m, i) => h('div.place', h('span.place-number', { 'aria-hidden': 'true' }, i + 1), card(m))));
/** Soonest first, led by the day. */
const dated = (title, items, href) => looks('dated', shelf(title, [...items].sort((a, b) => a.date.localeCompare(b.date)), href, (m) => {
  const [year, month, day] = m.date.split('-').map(Number), exact = day && !(month === 1 && day === 1); // a film with only a year is saved as January 1
  return h('a.date-card', { href: titleHref(m) },
    h('span.date-words',
      h('span.date-day', exact ? new Date(year, month - 1, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : year),
      exact && h('span.muted.small', year), h('span.t', m.title)),
    poster(m));
}));
/** The best there is, as a list. */
const chart = (title, items, href) => looks('chart', shelf(title, items, href, (m, i) => h('a.chart-row', { href: titleHref(m) },
  h('span.chart-place', i + 1), poster(m, 'sm'),
  h('span.cell-title', h('span.t', m.title), h('span.muted.small', [m.year, m.director?.split(', ')[0]].filter(Boolean).join(' ⋅ '))),
  getEntry(m.id)?.status === 'completed' && h('span.sr-only', 'Watched'), getEntry(m.id)?.status === 'completed' && icon('check'))));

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

/**
 * Your next films in a ring: the one in the middle is large, with its name under it, and there is always one before and
 * one after it. The row repeats the films and stands still in its own middle: once a swipe has come to rest, the posters
 * that were left behind move over to the other end. Those are far out of sight, so nobody sees the seam.
 */
function upNext(list) {
  const count = list.length;
  const size = count > 1 ? Math.ceil(60 / count) * count : 1; // about 30 each way, further than a swipe goes
  const center = size >> 1;
  // A film that has been watched meanwhile is gone from the list, so the one after it takes its place.
  const found = list.findIndex((e) => e.id === place.id);
  const first = found >= 0 ? found : Math.min(place.at, count - 1);
  let at = center;
  const items = Array.from({ length: size }, (_, i) => {
    const film = (((first + i - center) % count) + count) % count, m = list[film].media;
    const el = h('a.next-art', {
      href: titleHref(m), 'aria-label': m.title,
      onclick: (ev) => { const i = items.findIndex((x) => x.el === el); if (i !== at) { ev.preventDefault(); show(i); } }, // one at the side comes to the middle first
    }, poster(m, 'lg'));
    return { el, film };
  });
  const track = h('div.next-track', items.map((x) => x.el));
  const about = h('div.next-about', { 'aria-live': 'polite' });
  const middle = ({ el }) => el.offsetLeft + el.offsetWidth / 2 - track.clientWidth / 2;
  const show = (i, behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth') => {
    cancelAnimationFrame(rest); // it's about to move, so it isn't at rest
    track.scrollTo({ left: middle(items[i]), behavior });
  };
  let rest, goal = null; // where the arrows are on their way to
  const recenter = () => {
    const off = at - center;
    if (!off || !track.clientWidth) return;
    const { el } = items[at], x = el.getBoundingClientRect().left;
    if (off > 0) {
      const moved = items.splice(0, off);
      items.push(...moved);
      track.append(...moved.map((m) => m.el));
    } else {
      const moved = items.splice(off);
      items.unshift(...moved);
      track.prepend(...moved.map((m) => m.el));
    }
    at = center;
    track.scrollLeft += el.getBoundingClientRect().left - x; // the same poster stays where it was
  };
  const step = (dir) => {
    const lead = Math.max(-24, Math.min(24, (goal ?? at) - at + dir)); // quick presses add up, also before the first has arrived
    if (at + lead < 2 || at + lead > size - 3) recenter();
    goal = at + lead;
    show(goal);
  };
  const arrow = (dir, cls, label) => h(`button.icon-btn.ring.next-arrow${cls}`, { type: 'button', 'aria-label': label, onclick: () => step(dir) }, icon('chevron'));
  const draw = () => {
    const { film } = items[at], e = list[film], m = e.media;
    place = { id: e.id, at: film };
    const focused = track.contains(document.activeElement);
    // Only the film in the middle can be reached with Tab or a screen reader: a ring of links would have no way out.
    items.forEach(({ el }, i) => {
      el.classList.toggle('on', i === at);
      el.tabIndex = i === at ? 0 : -1;
      el.setAttribute('aria-hidden', i !== at);
    });
    if (focused) items[at].el.focus({ preventScroll: true });
    about.replaceChildren(
      h('h2.title', h('a', { href: titleHref(m) }, m.title)),
      h('p.facts', m.type === 'tv' && e.status === 'watching' ? whereYouAre(e) : metaLine(m)));
  };
  draw();
  // The middle one is in place from the first frame, and stays there when the window changes size.
  new ResizeObserver(() => { if (track.clientWidth) show(at, 'instant'); }).observe(track);
  if (count > 1) {
    let touching = false;
    // At rest means twelve frames in one place. Not a time: a slow phone can take long over one frame. And not scrollend,
    // which older Safaris don't have and which also comes between two quick presses.
    const settle = (last, still = 0) => {
      cancelAnimationFrame(rest);
      if (touching) return;
      rest = requestAnimationFrame(() => {
        const now = track.scrollLeft;
        if (now !== last || still < 12) { settle(now, now === last ? still + 1 : 0); return; }
        goal = null;
        recenter();
      });
    };
    track.addEventListener('scroll', () => {
      const near = items.reduce((best, x, i) => (Math.abs(middle(x) - track.scrollLeft) < Math.abs(middle(items[best]) - track.scrollLeft) ? i : best), 0);
      if (near !== at) { at = near; draw(); }
      settle();
    }, { passive: true });
    track.addEventListener('touchstart', () => { touching = true; goal = null; cancelAnimationFrame(rest); }, { passive: true });
    for (const end of ['touchend', 'touchcancel']) track.addEventListener(end, (ev) => { touching = ev.touches.length > 0; settle(); }, { passive: true });
    track.addEventListener('keydown', (ev) => {
      const dir = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
      if (dir && !ev.altKey && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); step(dir); }
    });
  }
  return h('section.next', { 'aria-label': 'Up next' },
    h('div.next-stage', track, count > 1 && [arrow(-1, '.back', 'Previous film'), arrow(1, '.ahead', 'Next film')]),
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
