// How things move. Everything here is an extra: without it (an older browser, or a device set to reduce motion) the same
// things happen at once. How long and how far is in app.css, under "motion".

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- a poster grows into its page ----------
// Tapping a film or a person carries their picture over to the page about them, and Back carries it back to where it was.

const PICTURE = '.poster, .person-face';
let tapped = null; // the picture last tapped, and the page it leads to
let current = null, named = [];
let swiped = false; // Back by a swipe from the edge: the phone has already shown the page sliding

/** Notes which picture was tapped, before the page it leads to is asked for. */
export function watchTaps() {
  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('#main a[href^="#/title/"], #main a[href^="#/person/"]');
    // On Home, the name under the film in the middle leads to the same page as its poster.
    const el = link && (link.querySelector(PICTURE) || (link.closest('.next-about') && document.querySelector('.next-art.on .poster')));
    tapped = el ? { path: link.hash.slice(1), el } : null;
  }, true);
  window.addEventListener('popstate', (e) => { swiped = Boolean(e.hasUAVisualTransition); });
}

const onScreen = (el) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
};
const name = (el) => { if (el) { el.style.viewTransitionName = 'picture'; named.push(el); } };
const unname = () => { for (const el of named) el.style.viewTransitionName = ''; named = []; };

/**
 * What to call with the function that swaps the pages. The tapped picture goes from one to the other, and without one the
 * pages slide the way you're going: `way` is ahead, back, or next and prev between tabs. It returns a promise for when
 * everything has landed. Null where the browser can't, or shouldn't: the new page then comes in by itself.
 */
export function flight(main, from, to, back, way) {
  const { el: start } = tapped?.path === to ? tapped : {};
  tapped = null;
  if (!document.startViewTransition || calm() || document.hidden || (back && swiped)) return null;
  const root = document.documentElement;
  const own = () => main.querySelector('.film-art > *');
  const forward = start?.isConnected && onScreen(start);
  const found = forward ? start : back && /^\/(title|person)\//.test(from) ? own() : null;
  const leaving = found && onScreen(found) ? found : null;
  return (swap) => {
    unname();
    name(leaving);
    const move = current = document.startViewTransition(() => {
      unname();
      swap();
      const landing = !leaving ? null : forward ? own() : [...main.querySelectorAll('a')].filter((a) => a.hash === `#${from}`).map((a) => a.querySelector(PICTURE)).find((el) => el && onScreen(el));
      name(landing);
      root.dataset.way = landing ? 'picture' : way;
    });
    move.ready.catch(() => {}); // skipped, by the next one or a window that changed size: the page is there all the same
    return move.finished.catch(() => {}).then(() => { if (current === move) { unname(); delete root.dataset.way; } });
  };
}

/** The line under the current tab in the top bar moves along to the next one. */
export function navLine(nav) {
  const line = document.createElement('span');
  line.className = 'nav-line';
  nav.append(line);
  const place = () => {
    const on = nav.querySelector('.active');
    line.classList.toggle('on', Boolean(on));
    if (!on?.offsetWidth) return;
    line.style.transform = `translateX(${on.offsetLeft}px) scaleX(${on.offsetWidth / 100})`;
  };
  new ResizeObserver(place).observe(nav); // also once the font has arrived
  return place;
}

// ---------- on the way out ----------

/** Takes a menu, sheet or card away: it slides out and is gone. Nothing in it can be used meanwhile. */
export function leave(el) {
  if (!el?.isConnected || calm()) { el?.remove(); return; }
  el.inert = true;
  el.classList.add('leaving');
  el.addEventListener('animationend', (e) => { if (e.target === el) el.remove(); });
  setTimeout(() => el.remove(), 300); // in case it never moved
}

// ---------- on the way in ----------

const reveal = 'IntersectionObserver' in globalThis && new IntersectionObserver((seen) => {
  for (const { target, isIntersecting } of seen) {
    const first = !target._waiting;
    target._waiting = true;
    if (!isIntersecting) continue;
    reveal.unobserve(target);
    // What's on screen from the start comes in with its page. Only the charts still have something to do.
    if (!first || (target.matches('.cols, .genre-table') && target.closest('.view-enter'))) target.classList.add('arrive');
  }
});

/** Rows come in one after another as you scroll down to them, once per visit to a page. Until then they're simply there, out of sight. */
export function revealRows(root) {
  if (!reveal || calm()) return;
  reveal.disconnect();
  for (const el of root.querySelectorAll('.shelf:not(.outline *), .m-section, .cols, .genre-table')) reveal.observe(el);
}

// ---------- what you just changed ----------

let changed = { id: '', at: 0 };
export const justChanged = (id) => { changed = { id, at: Date.now() }; };
/** The page is drawn again after a change. The mark that is new on it (a tick, a rating) pops up; the others stay still. */
export function isFresh(id) {
  if (changed.id !== id || Date.now() - changed.at > 1500) return false;
  setTimeout(() => { changed.id = ''; }, 50); // once: another redraw a moment later has nothing new to show
  return true;
}
