import { subscribe, batch, getSettings, getEntries, refreshMedia, getSync, getDevice, librarySize, updateDevice, backupDue, themeNow, libraryDamaged, damagedCopy, today } from './store.js';
import { h, icon, loading, outline, nameOutline, filmOutline, errorBox, emptyState, toast } from './ui.js';
import { downloadBackup, saveFile } from './backup.js';
import { calm, flight, navLine, revealRows, watchTaps } from './motion.js';
import './hold.js';
import './install.js';
import { findByImdb, provider, titles, init as initCatalog } from './api.js';
import { arriveOnHttps, leaveHttp } from './move.js';
import { inApp, call } from './native.js';
import { keepPhoneInformed } from './phone.js';
import { startSync, readCode, setInvitation, syncStatus, onSyncStatus } from './sync.js';
import { initial } from './views/account.js';
import home from './views/home.js';
import browse from './views/browse.js';
import search from './views/search.js';
import detail from './views/detail.js';
import library from './views/library.js';
import stats from './views/stats.js';
import settings from './views/settings.js';
import topView from './views/top.js';
import personView from './views/person.js';
import peopleView from './views/people.js';
import login from './views/login.js';
import { accountsHere, arriveFromGoogle } from './account.js';
import tonight from './views/tonight.js';
import { seriesView, seriesList } from './views/series.js';
import { newPoll, pollView } from './views/poll.js';
import yearView from './views/year.js';
import shared from './views/shared.js';
import startView from './views/start.js';
import { checklists, checklistView } from './views/checklists.js';
import puzzle from './views/puzzle.js';
import match from './views/match.js';
import rateView from './views/rate.js';
import clip from './views/clip.js';
import privacy, { CONTACT } from './views/privacy.js';
import genresView, { genreView } from './views/genres.js';

const genreName = (part) => { try { return decodeURIComponent(part); } catch { return ''; } }; // a mistyped address

// Address, page, its tab, and for pages that wait for the catalog the name to show meanwhile and how their posters lie.
const routes = [
  [/^\/?$/, home, 'home'],
  [/^\/browse$/, browse, 'search', '', 'grid'],
  [/^\/genres$/, genresView, 'search', 'Genres'],
  [/^\/genre\/([^/]+)$/, genreView, 'search', genreName, 'rail'],
  [/^\/top$/, topView, 'search', 'Top 100'],
  [/^\/people$/, peopleView, 'search', 'People', 'grid'],
  [/^\/person\/(person:[a-z0-9-]+)$/, personView, 'search', '', 'film'],
  [/^\/search$/, search, 'search', '', 'grid'],
  [/^\/title\/((?:movie|tv):[\w-]+)$/, detail, '', '', 'film'],
  [/^\/series$/, seriesList, 'search', 'Series'],
  [/^\/series\/(Q\d+)$/, seriesView, 'search', '', 'grid'],
  [/^\/tonight$/, tonight, 'search'],
  [/^\/poll$/, newPoll, 'search'],
  [/^\/poll\/([0-9A-Z]{8})$/, pollView, 'search'],
  [/^\/shared$/, shared, '', '', 'grid'],
  [/^\/start$/, startView, 'list', 'Seen any of these?', 'grid'],
  [/^\/checklists$/, checklists, 'search', 'Checklists'],
  [/^\/checklist\/([a-z-]+)$/, checklistView, 'search', '', 'grid'],
  [/^\/puzzle$/, puzzle, 'search', 'Guess the film'],
  [/^\/match$/, match, 'list'],
  [/^\/year\/(\d{4})$/, yearView, 'list'],
  [/^\/(?:list|library)$/, library, 'list'],
  [/^\/stats$/, stats, 'list'],
  [/^\/settings$/, settings, 'settings'],
  [/^\/rate$/, rateView, 'list'],
  [/^\/privacy$/, privacy, 'settings'],
  ...(inApp ? [[/^\/clip$/, clip, 'search']] : []), // only the app can read other sites' pages
  [/^\/signin$/, login, ''],
  [/^\/imdb\/(tt\d+)$/, async ({ params: [imdb] }) => {
    const media = await findByImdb(imdb);
    location.replace(`#/title/${media.id}`);
    return loading();
  }, ''],
];

const NAV = [['home', '#/', 'Home'], ['search', '#/search', 'Search'], ['list', '#/list', 'Library']];
const FOOTER = [['#/genres', 'Genres'], ['#/top', 'Top 100'], ['#/checklists', 'Checklists'], ['#/puzzle', 'Daily puzzle'], ['#/privacy', 'Privacy'], [`mailto:${CONTACT}`, 'Contact']];
const TAB_ICONS = { home: 'home', search: 'search', list: 'library', settings: 'gear' };

// Films, people and genres also have an address of their own, for search engines and links (api/open.php). The page then
// arrives with its content in it and says where in the app it belongs. Its address stays until the first tap or key, and
// from then on everything is after the # as usual. (Changed on arrival, search engines would take it for Home.)
const served = document.querySelector('meta[name="kinora-page"]')?.content || '';
let landed = Boolean(served) && !location.hash;
if (served) {
  const settle = () => {
    for (const type of ['pointerdown', 'keydown', 'click']) removeEventListener(type, settle, true);
    history.replaceState(history.state, '', `/${location.hash || `#${served}`}`);
  };
  for (const type of ['pointerdown', 'keydown', 'click']) addEventListener(type, settle, true);
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || served || '/';
  const [path, qs = ''] = raw.split('?');
  // Some apps write the colon in "movie:Q25188" as %3A when a link is passed on.
  return { path: path.replace(/%3A/gi, ':'), query: Object.fromEntries(new URLSearchParams(qs)) };
}

const app = document.getElementById('app');
let main, footer, navEls = {}, placeLine, searchInput, renderToken = 0;

function shell() {
  searchInput = h('input', {
    type: 'search', placeholder: 'Search movies…', 'aria-label': 'Search',
    onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      go();
      if (matchMedia('(hover: none)').matches) searchInput.blur(); // puts the phone's keyboard away, off the results
    },
    oninput: debounce(go, 350),
    onfocus: () => document.body.classList.add('typing'),
    onblur: () => setTimeout(() => document.body.classList.toggle('typing', document.activeElement === searchInput), 250), // after a tap on a recent search has landed
  });
  // Typing refines one search page, so Cancel or Back leaves it in one step.
  function go() {
    const q = searchInput.value.trim();
    const searching = location.hash.startsWith('#/search');
    if (!q && !searching) return;
    const target = q ? `#/search?q=${encodeURIComponent(q)}` : '#/search';
    if (searching && q === (parseHash().query.q || '').trim()) return; // only whitespace changed: nothing new to search
    if (searching) history.replaceState(null, '', target), render();
    else location.hash = target;
  }

  const nav = h('nav.nav', { 'aria-label': 'Main', onclick: scrollTopOnActiveTab }, NAV.map(([key, href, label]) => (navEls[key] = h('a', { href }, label))));
  placeLine = navLine(nav);
  main = h('main.main', { id: 'main', tabIndex: -1 });
  // It waits for the page above it, so nothing jumps down while that loads.
  footer = h('footer.footer', { hidden: true }, h('div.container',
    h('a.footer-brand', { href: '#/' }, h('span.brand-mark', { 'aria-hidden': 'true' }), 'Kinora'),
    h('nav.footer-links', { 'aria-label': 'More of Kinora' }, FOOTER.map(([href, label]) => h('a', { href }, label))),
    h('p.footer-credit', 'Film data from Wikidata, Wikipedia and TVmaze')));
  if (landed) main.append(...app.querySelector('main').childNodes); // stays up until the app has drawn the same page
  app.replaceChildren(
    h('a.skip', { href: '#main', onclick: (e) => { e.preventDefault(); main.focus(); } }, 'Skip to content'),
    h('header.topbar',
      h('button.icon-btn.nav-back', { type: 'button', 'aria-label': 'Back', onclick: goBack }, icon('chevron')),
      h('a.brand', { href: '#/' }, h('span.brand-mark', { 'aria-hidden': 'true' }), 'Kinora'),
      nav,
      h('label.search', icon('search'), searchInput),
      h('button.search-cancel', { type: 'button', onclick: () => closeSearch() }, 'Cancel'),
      (navEls.settings = h('a.icon-btn.nav-gear', { href: '#/settings', 'aria-label': 'Settings', title: 'Settings' }, icon('gear')))),
    main,
    footer,
    h('nav.tabbar', { 'aria-label': 'Main', onclick: scrollTopOnActiveTab }, [...NAV, ['settings', '#/settings', 'Settings']].map(([key, href, label]) => h('a', { href, dataset: { key } }, h('span.tab-icon', icon(TAB_ICONS[key])), h('span', label)))));
}

// Search has the field at the top of the page on phones, and in the bar on larger screens.
function openSearch() {
  document.body.classList.add('searching');
  searchInput.focus(); // first, inside the tap: phones only open the keyboard then
  if (!location.hash.startsWith('#/search')) location.hash = '#/search';
}
function closeSearch() {
  document.body.classList.remove('searching');
  searchInput.value = '';
  searchInput.blur();
  if (location.hash.startsWith('#/search')) history.length > 1 ? history.back() : (location.hash = '#/');
}

history.scrollRestoration = 'manual'; // pages are drawn after the browser would restore, so it's done below

// ---------- getting around ----------
// Each history entry gets a key. Leaving a page remembers its scroll (and each sideways row's), and Back/Forward
// to it puts you exactly where you were; a new navigation starts at the top. The tabs are always one tap away
// and everything there is to look through starts on Search.
arriveFromGoogle();
const brought = await arriveOnHttps(); // before anything reads the address or the library
leaveHttp();
// A sync link from another device (?sync=CODE): keep the code out of the address and history, and open Settings to confirm.
const invited = readCode(new URLSearchParams(location.search).get('sync') || brought);
if (invited) {
  setInvitation(invited);
  history.replaceState(null, '', `${location.pathname}#/settings?at=sync`);
}
// Accounts can be tried before they're open to everyone (firebase-config.js): ?accounts=on, or off again.
const trying = new URLSearchParams(location.search).get('accounts');
if (trying) {
  updateDevice({ tryAccounts: trying === 'on' });
  history.replaceState(null, '', `${location.pathname}#/${trying === 'on' ? 'signin' : 'settings?at=sync'}`);
}
// A new visitor meets the sign-in page once. Anyone with a library, or a link to something, goes straight on.
if (accountsHere() && !getSync() && !librarySize() && !getDevice().loginSeen && !getDevice().welcomeClosed && parseHash().path === '/') {
  updateDevice({ loginSeen: true });
  history.replaceState(null, '', '#/signin');
}
const places = new Map();
const newKey = () => Math.random().toString(36).slice(2, 10);
let entryKey = history.state?.k || newKey();
if (!history.state?.k) history.replaceState({ ...(history.state || {}), k: entryKey }, '');
function capturePlace() {
  return { y: window.scrollY, rails: [...document.querySelectorAll('.rail-track, .row-scroll')].map((t) => t.scrollLeft) };
}
/**
 * A library change redraws the page under the person's finger. Remember where each row was scrolled sideways, and put
 * that back afterwards. The row they last touched (or else the one at the top of the screen) also stays at the same
 * height, even when a row such as the next film appears above it.
 */
const ROWS = '.next, .shelf';
const rowKey = (el) => (el.matches('.shelf') ? el.querySelector('h2')?.textContent : el.classList[0]);
let touchedRow = '';
document.addEventListener('pointerdown', (e) => { const row = e.target.closest?.(ROWS); if (row) touchedRow = rowKey(row); }, true);
function holdPlace() {
  const rows = () => new Map([...main.querySelectorAll(ROWS)].map((el) => [rowKey(el), el]));
  const track = (el) => el.querySelector('.rail-track, .row-scroll');
  const before = [...rows()].map(([key, el]) => ({ key, x: track(el)?.scrollLeft || 0, box: el.getBoundingClientRect() }));
  return () => {
    const now = rows();
    for (const { key, x } of before) if (x && now.has(key)) track(now.get(key)).scrollLeft = x;
    const onScreen = before.filter(({ key, box }) => box.height && box.bottom > 80 && box.top < window.innerHeight && now.has(key)); // 80: clear of the top bar
    const hold = onScreen.find(({ key }) => key === touchedRow) || onScreen[0];
    if (hold) window.scrollBy({ top: now.get(hold.key).getBoundingClientRect().top - hold.box.top, behavior: 'instant' });
  };
}
function goBack() {
  // Back within the app when there's somewhere to go back to; otherwise Home.
  if (places.size) history.back();
  else location.hash = '#/';
}
const TOP_LEVEL = new Set(['/', '/list', '/settings']);
/** Tapping the tab you're on scrolls to the top, as in native apps. */
function scrollTopOnActiveTab(e) {
  const a = e.target.closest('a');
  if (!a || !a.classList.contains('active')) return;
  if ((location.hash || '#/').split('?')[0] !== a.getAttribute('href')) return; // a filtered view: go to the tab's start
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });
}

function applySettings() {
  const s = getSettings();
  const theme = themeNow();
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#ffffff' : '#0e0e10'; // the bars around the page
  if (inApp) call('theme', { color: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), dark: theme !== 'light' }).catch(() => {}); // around the page
  try { localStorage.setItem('kinora:theme', s.theme); } catch { /* boot.js then starts dark */ }
  document.documentElement.dataset.shows = s.showsEnabled ? 'on' : 'off';
  searchInput.placeholder = matchMedia('(max-width: 520px)').matches ? 'Search' : s.showsEnabled ? 'Search titles and people' : 'Search movies and people';
}

/** Signed in, the way to Settings shows whose library this is, with a dot when syncing needs a look. */
let shownWho = '';
function showWho() {
  const s = getSync()?.account ? getSync() : null;
  const trouble = Boolean(s && syncStatus().problem);
  const unsaved = !s && backupDue(); // a dot, and Settings says what it's about
  const who = `${s?.name}|${s?.email}|${trouble}|${unsaved}`;
  if (who === shownWho) return;
  shownWho = who;
  const label = s ? `Settings, signed in as ${s.name || s.email}${trouble ? ', not syncing right now' : ''}` : unsaved ? 'Settings: your library isn’t backed up' : 'Settings';
  // Settings is in the top bar on computers and the last tab on phones.
  const tab = document.querySelector('.tabbar [data-key="settings"]');
  for (const el of [navEls.settings, tab.querySelector('.tab-icon')]) {
    el.replaceChildren(s ? initial(s) : icon('gear'));
    el.classList.toggle('trouble', trouble || unsaved);
  }
  for (const el of [navEls.settings, tab]) el.setAttribute('aria-label', label);
  navEls.settings.title = label;
}

/** What surrounds a page: the back button on pages inside, no top bar where the title is the top of the page. */
function frame(path) {
  document.body.classList.toggle('signing-in', path === '/signin');
  document.body.classList.toggle('deep', !TOP_LEVEL.has(path) && path !== '/search');
  document.body.classList.toggle('no-bar', path === '/list' || path === '/settings');
}

async function notFound() {
  return h('div.page', h('header.page-head', h('h1', 'Page not found')), emptyState('The link may be old or mistyped.', h('a.btn-ghost', { href: '#/' }, 'Go to Home')));
}

let litTab = ''; // the tab last shown as current
/** Which way a page lies from the one you're on. The tabs are in a row, and everything else is deeper in. */
const TABS = ['/', '/search', '/list', '/settings'];
function wayTo(from, to, back) {
  const [a, b] = [from, to].map((p) => TABS.indexOf(p));
  if (a >= 0 && b >= 0) return b > a ? 'next' : 'prev';
  return back || b >= 0 ? 'back' : 'ahead';
}

/** Between two lists in Library, what's under the tabs comes from the side its tab is on. */
function listWay(node) {
  const [was, now] = [main, node].map((el) => [...el.querySelectorAll('.tabs > a')].findIndex((a) => a.classList.contains('on')));
  return was < 0 || now < 0 || was === now ? [] : [now > was ? 'from-right' : 'from-left'];
}

let landing = null; // while a poster is on its way to its page (motion.js), a promise for when it's there
let shownPath = '', arriving = null; // arriving: where to scroll on the page that's still on its way
async function render({ keepScroll = false, restore = null } = {}) {
  if (keepScroll && landing) await landing; // redrawn halfway, the poster would jump
  const token = ++renderToken;
  const { path, query } = parseHash();
  // A library change while the next page is still loading draws that page, which has no place to keep yet.
  if (!keepScroll) arriving = restore;
  else if (path !== shownPath) { keepScroll = false; restore = arriving; }
  // Overview, Cast and Episodes are parts of one page: switching leaves you where you are, with the tabs in view.
  const samePage = path === shownPath && path.startsWith('/title/');
  let view = notFound, params = [], navKey = '', title = '', posters = '';
  for (const [re, fn, key, name, kind] of routes) {
    const m = path.match(re);
    if (m) { view = fn; params = m.slice(1); navKey = key; title = typeof name === 'function' ? name(params[0]) : name; posters = kind; break; }
  }

  if (path.startsWith('/year/') && litTab === 'search') navKey = 'search'; // it's opened from Search and from Stats
  litTab = navKey || litTab;

  const mark = (a, on) => { a.classList.toggle('active', on); a.toggleAttribute('aria-current', on); if (on) a.setAttribute('aria-current', 'page'); };
  for (const [k, el] of Object.entries(navEls)) mark(el, k === navKey);
  document.querySelectorAll('.tabbar a').forEach((a) => mark(a, a.dataset.key === navKey));
  placeLine();
  // Never rewrite the box while someone is typing in it: live search renders with the trimmed query, and
  // writing that back would eat a space the moment it's typed.
  if (document.activeElement !== searchInput) searchInput.value = path === '/search' ? query.q || '' : '';
  document.body.classList.toggle('searching', path === '/search' || (document.activeElement === searchInput && document.body.classList.contains('searching')));

  const scrollY = window.scrollY;
  // Only show a spinner when loading is actually slow, so re-renders don't flash.
  // A page that can already show part of itself does that instead (`preview`).
  let previewed = false;
  // Pages fade in as you move around, but the first one is simply there. Browsers don't count what starts out invisible as
  // painted, so with a fade the page had no "largest contentful paint" and speed tests answered with errors (NO_LCP).
  const opening = !shownPath;
  const fly = opening || keepScroll || landed || path === shownPath ? null : flight(main, shownPath, path, Boolean(restore), wayTo(shownPath, path, Boolean(restore)));
  let arrived = false, stood = false, meanwhile; // stood: something was shown in the meantime
  const spin = setTimeout(() => {
    if (token !== renderToken || keepScroll || landed) return;
    const early = samePage ? null : view.preview?.({ params, query });
    meanwhile = early || (posters === 'film' ? (query.tab ? loading() : filmOutline()) : title || posters ? h('div.page', h('header.page-head', title ? h('h1', title) : nameOutline()), posters === 'rail' ? [outline('rail'), outline('rail')] : posters ? outline() : loading()) : loading());
    stood = true;
    previewed = Boolean(early) && !restore;
    const show = () => {
      if (arrived || token !== renderToken) return;
      footer.hidden = true;
      main.replaceChildren(meanwhile);
      frame(path); // with the way back in place, a slow page can be left again
      if (!restore && !samePage) window.scrollTo({ top: 0, behavior: 'instant' });
    };
    if (fly) landing = fly(show);
    else {
      if (previewed && !opening) early.classList.add('view-enter');
      show();
    }
  }, 150);
  let node;
  try {
    node = await view({ params, query });
  } catch (err) {
    console.error(err);
    node = h('div.page', errorBox(err));
  }
  clearTimeout(spin);
  if (token !== renderToken) return;
  if (!opening && !keepScroll && !samePage && !landed && node instanceof Element) {
    if (fly && !stood) {
      node.classList.add('view-enter', 'whole'); // it comes in as one, with the page before it going out
      landing = fly(() => { if (token === renderToken) put(); });
      return;
    }
    // What was already up stays, and the rest joins it. A place you come back to is simply there.
    if (previewed || (stood && posters === 'film')) node.classList.add('filled', ...(meanwhile.querySelector('.o-story') ? ['story-new'] : []));
    else if (!restore) node.classList.add('view-enter');
    // Another list, or another search, on the page you're on: its heading stays and what's under it changes.
    if (path === shownPath && !restore) node.classList.add('same', ...listWay(node));
  }
  put();

  function put() {
    arrived = true;
    // The picture that's on its way to this page, or already there, is the one that stays.
    if (stood) {
      const [was, now] = [main, node].map((el) => el.querySelector?.('.film-art > *'));
      if (was && now && was.querySelector('img')?.src === now.querySelector('img')?.src) now.replaceWith(was);
    }
    // An update in place keeps keyboard focus on the control that caused it.
    const focusKey = keepScroll && main.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    const settle = keepScroll ? holdPlace() : null;
    main.replaceChildren(node);
    main.querySelector('.next-track')?.place(); // now, for a poster on its way back to it
    footer.hidden = false;
    footer.querySelector('.footer-credit').hidden = provider() === 'tmdb'; // someone's own TMDB key
    const name = path === '/' ? '' : main.querySelector('h1')?.textContent;
    // A landing page keeps the fuller title it came with for as long as it keeps its address: search engines read it.
    if (!served || location.hash) document.title = name ? `${name} · Kinora` : 'Kinora: keep track of the films you watch';
    landed = false;
    // The link that brought you here is gone, so screen readers and the keyboard continue from the new page's start.
    if (shownPath && shownPath !== path && document.activeElement === document.body) main.focus({ preventScroll: true });
    shownPath = path;
    if (focusKey) {
      const el = main.querySelector(`[data-focus-key="${focusKey}"]`);
      el?.focus({ preventScroll: true });
      if (el?.matches('input[type=search]')) el.setSelectionRange(el.value.length, el.value.length);
    }
    frame(path);
    if (restore) {
      window.scrollTo({ top: restore.y, behavior: 'instant' });
      document.querySelectorAll('.rail-track, .row-scroll').forEach((t, i) => { if (restore.rails[i]) t.scrollLeft = restore.rails[i]; });
    } else {
      window.scrollTo({ top: previewed ? window.scrollY : keepScroll || samePage ? scrollY : 0, behavior: 'instant' });
      if (!keepScroll && query.at) document.getElementById(query.at)?.scrollIntoView({ behavior: 'instant' }); // a link to one part of a page
    }
    settle?.();
    // A row of tabs wider than the screen opens with the current one in view.
    for (const on of main.querySelectorAll(':is(.tabs, .segmented) > .on')) {
      const row = on.parentElement;
      const past = on.getBoundingClientRect().right - row.getBoundingClientRect().right;
      if (past > 0) row.scrollLeft += past + 24;
    }
    if (!keepScroll && !restore) revealRows(main);
    syncBar();
  }
}

let lastY = 0;
function syncBar() {
  const y = window.scrollY;
  // Like a native app: the top bar slides away while you scroll down and comes back as soon as you scroll up.
  if (Math.abs(y - lastY) > 6) {
    document.body.classList.toggle('bar-hidden', y > lastY && y > 160 && !document.body.classList.contains('searching'));
    lastY = y;
  }
}
window.addEventListener('scroll', syncBar, { passive: true });

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

shell();
watchTaps();
applySettings();
showWho();
onSyncStatus(showWho);
document.documentElement.dataset.app = 'on'; // boot.js: it has arrived
const slowStart = setTimeout(() => { if (!landed) main.replaceChildren(loading()); }, 150);
await initCatalog();
clearTimeout(slowStart);
let catalogKey = catalogSettingsKey();
function catalogSettingsKey() {
  const s = getSettings();
  return [s.catalog, s.serverUrl, s.tmdbKey].join('|');
}
window.addEventListener('hashchange', () => {
  places.set(entryKey, capturePlace());
  const k = history.state?.k;
  if (k && places.has(k)) { entryKey = k; render({ restore: places.get(k) }); return; } // Back / Forward
  entryKey = k || newKey();
  if (!k) history.replaceState({ ...(history.state || {}), k: entryKey }, '');
  render();
});
// Library changes (here, in another tab, or in the extension popup) refresh the current view in place.
// Skip re-rendering while a dialog is open or the user is typing in a form field.
subscribe(debounce(async () => {
  applySettings();
  showWho();
  if (catalogSettingsKey() !== catalogKey) {
    catalogKey = catalogSettingsKey();
    await initCatalog();
  }
  if (document.querySelector('dialog[open]')) return;
  const active = document.activeElement;
  if (active && main.contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName) && active.type !== 'checkbox') return;
  render({ keepScroll: true });
}, 30));
render();
startSync();
if (inApp) keepPhoneInformed();
setTimeout(catchUp, 4000); // the page they came for goes first

/** Once a day, what's still to watch gets the catalog's news: a poster, another date, new episodes. So does what's saved without a poster. */
async function catchUp() {
  if (provider() !== 'kinora' || getDevice().caughtUp === today()) return;
  const open = getEntries().filter((e) => (e.status !== 'completed' && e.status !== 'dropped') || !e.media.poster).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 240);
  const news = await titles(open.map((e) => e.id)).catch(() => null);
  if (!news) return;
  batch(() => { updateDevice({ caughtUp: today() }); refreshMedia(news); });
}

// A film in the library keeps the poster's address from the day it was added. When that one is gone, the catalog may have another.
const askedAgain = new Set();
let withoutPoster = [];
window.addEventListener('kinora:no-poster', ({ detail: id }) => {
  if (provider() !== 'kinora' || askedAgain.has(id) || !getEntries().some((e) => e.id === id)) return;
  askedAgain.add(id);
  if (withoutPoster.push(id) > 1) return;
  setTimeout(async () => {
    const ids = withoutPoster.splice(0);
    const news = await titles(ids).catch(() => null);
    if (news) batch(() => refreshMedia(news));
  }, 1000);
});

// After an error: from its button, or by itself once the phone is back online.
async function retry() {
  if (provider() !== 'kinora') await initCatalog();
  render();
}
window.addEventListener('kinora:retry', retry);
window.addEventListener('kinora:redraw', () => render({ keepScroll: true }));
// Left open overnight: today's puzzle, what's out and "on this day" have changed.
let drawnOn = today();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || drawnOn === today()) return;
  drawnOn = today();
  if (!document.querySelector('dialog[open], .picker') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) render({ keepScroll: true });
});
window.addEventListener('pageshow', (e) => { if (e.persisted) render({ keepScroll: true }); }); // Back from Google's page: its button works again
window.addEventListener('online', () => { if (main.querySelector('.error-box, .film-rest, .from-library, .no-ideas')) retry(); });

// iPhones only show the pressed look of buttons and cards on pages that listen for touches.
document.addEventListener('touchstart', () => {}, { passive: true });

matchMedia('(prefers-color-scheme: light)').addEventListener('change', applySettings); // the device went dark or light

// Nothing is lost without a word: the browser refused to save, or what it had saved can't be read.
window.addEventListener('kinora:unsaved', () => setTimeout(() => toast(`${inApp ? 'This device' : 'This browser'} is out of space, so your last change will be gone when you close Kinora.`, { action: inApp ? 'Save backup' : 'Download backup', onAction: downloadBackup, about: 'unsaved', stay: 20000 }))); // after the change's own message, which clears the others
if (libraryDamaged() && damagedCopy()) toast('Your saved library couldn’t be read, so Kinora started a new one. The old one is kept.', { action: 'Download it', onAction: () => saveFile('kinora-unreadable.json', damagedCopy()), about: 'damaged', stay: 30000 });

window.addEventListener('kinora:search', openSearch); // “Add a movie” on Home

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) {
    e.preventDefault();
    searchInput.focus();
  }
  // Down from the search field goes through the results, and up from the first one goes back to it.
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !document.querySelector('.picker, dialog[open]')) {
    const stops = [searchInput, ...main.querySelectorAll('.result-link')], at = stops.indexOf(document.activeElement);
    const next = at < 0 ? null : stops[at + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus({ preventScroll: next === searchInput });
  }
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http') && location.hostname !== 'localhost') {
  const { serviceWorker } = navigator;
  const registered = serviceWorker.register(served ? '/sw.js' : './sw.js').catch(() => null);
  // On a phone's home screen Kinora can stay open for days, and would go on running the version it was opened with. So it
  // looks for a new one when someone comes back to it, and moves to it the next time they do. Never while they're in the
  // middle of something that a reload would lose.
  let controlled = Boolean(serviceWorker.controller), updated = false, leftAt = 0;
  serviceWorker.addEventListener('controllerchange', () => { updated ||= controlled; controlled = true; });
  const busy = () => document.querySelector('dialog[open], .rate-prompt, .picker, .toast-action') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)
    || /^\/(signin|settings|start|poll|puzzle)/.test(parseHash().path);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { leftAt = Date.now(); return; }
    const away = Date.now() - leftAt;
    if (updated && away > 60e3 && navigator.onLine !== false && !busy()) location.reload();
    else if (away > 30 * 60e3) registered.then((r) => r?.update()).catch(() => {});
  });
}
