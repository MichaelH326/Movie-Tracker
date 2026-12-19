import { subscribe, getSettings } from './store.js';
import { h, icon, loading, errorBox } from './ui.js';
import { findByImdb, init as initCatalog } from './api.js';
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
import genresView, { genreView } from './views/genres.js';

const routes = [
  [/^\/?$/, home, 'home'],
  [/^\/browse$/, browse, 'browse'],
  [/^\/genres$/, genresView, 'genres'],
  [/^\/genre\/([^/]+)$/, genreView, 'genres'],
  [/^\/top$/, topView, 'top'],
  [/^\/people$/, peopleView, 'people'],
  [/^\/person\/(person:[a-z0-9-]+)$/, personView, 'people'],
  [/^\/search$/, search, 'search'],
  [/^\/title\/((?:movie|tv):[\w-]+)$/, detail, 'browse'],
  [/^\/list$/, library, 'list'],
  [/^\/stats$/, stats, 'stats'],
  [/^\/settings$/, settings, 'settings'],
  [/^\/imdb\/(tt\d+)$/, async ({ params: [imdb] }) => {
    const media = await findByImdb(imdb);
    location.replace(`#/title/${media.id}`);
    return loading();
  }, ''],
];

const NAV = [
  ['home', '#/', 'Home'],
  ['browse', '#/browse', 'Browse'],
  ['genres', '#/genres', 'Genres'],
  ['top', '#/top', 'Top 100'],
  ['people', '#/people', 'People'],
  ['list', '#/list', 'Library'],
  ['stats', '#/stats', 'Stats'],
];
const TAB_ICONS = { home: 'home', browse: 'grid', top: 'trophy', people: 'user', list: 'library', settings: 'gear' };
// Phones: five tabs at the bottom; Settings sits behind the gear in the header.
const MOBILE_NAV = NAV.filter(([k]) => k !== 'stats' && k !== 'genres').map(([k, href, label]) => [k, href, k === 'top' ? 'Top' : label]);

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs)) };
}

const app = document.getElementById('app');
let main, navEls = {}, searchInput, renderToken = 0;

function shell() {
  searchInput = h('input', {
    type: 'search', placeholder: 'Search movies…', 'aria-label': 'Search',
    onkeydown: (e) => { if (e.key === 'Enter') go(); },
    oninput: debounce(() => go(true), 350),
  });
  function go(replace) {
    const q = searchInput.value.trim();
    if (!q) return;
    const target = `#/search?q=${encodeURIComponent(q)}`;
    if (replace && location.hash === target) return; // only whitespace changed: nothing new to search
    if (replace && location.hash.startsWith('#/search')) history.replaceState(null, '', target), render();
    else location.hash = target;
  }

  const nav = h('nav.nav', { 'aria-label': 'Main' }, NAV.map(([key, href, label]) => (navEls[key] = h('a', { href }, label))));
  main = h('main.main', { id: 'main', tabIndex: -1 });
  app.replaceChildren(
    h('a.skip', { href: '#main', onclick: (e) => { e.preventDefault(); main.focus(); } }, 'Skip to content'),
    h('header.topbar',
      h('a.brand', { href: '#/' }, h('span.brand-mark', { 'aria-hidden': 'true' }), 'Kinora'),
      nav,
      h('label.search', icon('search'), searchInput),
      h('button.icon-btn.search-open', { type: 'button', 'aria-label': 'Search', onclick: () => openSearch() }, icon('search')),
      h('button.search-cancel', { type: 'button', onclick: () => closeSearch() }, 'Cancel'),
      (navEls.settings = h('a.icon-btn.nav-gear', { href: '#/settings', 'aria-label': 'Settings', title: 'Settings' }, icon('gear')))),
    main,
    h('nav.tabbar', { 'aria-label': 'Main' }, MOBILE_NAV.map(([key, href, label]) => h('a', { href, dataset: { key } }, icon(TAB_ICONS[key]), h('span', label)))));
}

// Phones: the header shows a search icon; tapping it turns the bar into a full-width field with Cancel.
function openSearch() {
  document.body.classList.add('searching');
  searchInput.focus();
}
function closeSearch() {
  document.body.classList.remove('searching');
  searchInput.value = '';
  searchInput.blur();
  if (location.hash.startsWith('#/search')) history.length > 1 ? history.back() : (location.hash = '#/');
}

function applySettings() {
  const s = getSettings();
  document.documentElement.dataset.theme = s.theme;
  document.documentElement.dataset.shows = s.showsEnabled ? 'on' : 'off';
  searchInput.placeholder = matchMedia('(max-width: 520px)').matches ? 'Search' : s.showsEnabled ? 'Search titles & people…' : 'Search movies & people…';
}

async function render({ keepScroll = false } = {}) {
  const token = ++renderToken;
  const { path, query } = parseHash();
  let view = null, params = [], navKey = '';
  for (const [re, fn, key] of routes) {
    const m = path.match(re);
    if (m) { view = fn; params = m.slice(1); navKey = key; break; }
  }

  for (const [k, el] of Object.entries(navEls)) el.classList.toggle('active', k === navKey);
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.key === navKey));
  // Never rewrite the box while someone is typing in it: live search renders with the trimmed query, and
  // writing that back would eat a space the moment it's typed.
  if (document.activeElement !== searchInput) searchInput.value = path === '/search' ? query.q || '' : '';
  document.body.classList.toggle('searching', path === '/search' || (document.activeElement === searchInput && document.body.classList.contains('searching')));

  if (!view) { main.replaceChildren(h('div.page', h('h1', 'Not found'), h('a', { href: '#/' }, 'Go home'))); return; }

  const scrollY = window.scrollY;
  // Only show a spinner when loading is actually slow, so re-renders don't flash.
  const spin = setTimeout(() => { if (token === renderToken && !keepScroll) main.replaceChildren(loading()); }, 150);
  let node;
  try {
    node = await view({ params, query });
  } catch (err) {
    console.error(err);
    node = h('div.page', errorBox(err));
  }
  clearTimeout(spin);
  if (token !== renderToken) return;
  if (!keepScroll && node instanceof Element) node.classList.add('view-enter');
  main.replaceChildren(node);
  // Pages that open on a full-bleed hero tuck it under a see-through top bar.
  document.body.classList.toggle('has-hero', Boolean(main.querySelector('.billboard, .t-head, .p-hero, .genre-hero')));
  window.scrollTo(0, keepScroll ? scrollY : 0);
  syncBar();
}

let lastY = 0;
function syncBar() {
  const y = window.scrollY;
  document.body.classList.toggle('scrolled', y > 24);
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
applySettings();
await initCatalog();
let catalogKey = catalogSettingsKey();
function catalogSettingsKey() {
  const s = getSettings();
  return [s.catalog, s.serverUrl, s.tmdbKey].join('|');
}
window.addEventListener('hashchange', () => render());
// Library changes (here, in another tab, or in the extension popup) refresh the current view in place.
// Skip re-rendering while a dialog is open or the user is typing in a form field.
subscribe(debounce(async () => {
  applySettings();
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

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) {
    e.preventDefault();
    searchInput.focus();
  }
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http') && location.hostname !== 'localhost') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
