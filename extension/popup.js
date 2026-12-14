// Extension popup: search + quick add, and +1 episode for what you're watching.
// Shares the library with the full app (same extension origin → same localStorage).
import { getEntries, getEntry, saveEntry, getSettings, statusLabel, STATUSES, subscribe } from './app/js/store.js';
import { search, isLive, init } from './app/js/api.js';
import { h, poster, metaLine, plusOne } from './app/js/ui.js';

const body = document.getElementById('body');
const q = document.getElementById('q');
const open = (path) => { chrome.tabs.create({ url: chrome.runtime.getURL(`app/index.html#${path}`) }); window.close(); };

document.getElementById('open-app').addEventListener('click', (e) => { e.preventDefault(); open('/'); });
document.getElementById('open-list').addEventListener('click', (e) => { e.preventDefault(); open('/list'); });

await init();
const settings = getSettings();
document.documentElement.dataset.theme = settings.theme;
if (settings.showsEnabled) q.placeholder = 'Search movies & shows…';

function item(media, actions) {
  const entry = getEntry(media.id);
  return h('li.p-item',
    poster(media, 'xs'),
    h('div.p-body',
      h('span.p-title', { onclick: () => open(`/title/${media.id}`) }, media.title),
      h('div.muted.small', metaLine(media)),
      entry && h('span.p-status', { style: { '--c': STATUSES[entry.status].color } }, statusLabel(entry.status, media.type))),
    actions);
}

function quickActions(media) {
  const entry = getEntry(media.id);
  const set = (status) => () => { saveEntry(media, { status }); draw(); };
  return h('div.p-actions',
    entry?.status !== 'planning' && h('button.btn-ghost', { type: 'button', onclick: set('planning') }, 'Plan'),
    media.type === 'tv'
      ? entry?.status !== 'watching' && h('button.btn', { type: 'button', onclick: set('watching') }, 'Watching')
      : entry?.status !== 'completed' && h('button.btn', { type: 'button', onclick: set('completed') }, 'Watched'));
}

let results = null;
let token = 0;

async function runSearch() {
  const text = q.value.trim();
  const t = ++token;
  if (!text) { results = null; draw(); return; }
  try {
    const items = await search(text, { types: getSettings().showsEnabled ? ['movie', 'tv'] : ['movie'] });
    if (t === token) { results = items.slice(0, 12); draw(); }
  } catch (err) {
    if (t === token) body.replaceChildren(h('p.empty', err.message));
  }
}

function draw() {
  if (results) {
    body.replaceChildren(h('section.p-section', h('h2', 'Results'),
      results.length ? h('ul.p-list', results.map((m) => item(m, quickActions(m))))
        : h('p.empty', isLive() ? 'No matches.' : 'No matches in the demo catalog. Set up a catalog in the app’s Settings.')));
    return;
  }
  const entries = getEntries();
  const watching = entries.filter((e) => e.status === 'watching').sort((a, b) => b.updatedAt - a.updatedAt);
  const planning = entries.filter((e) => e.status === 'planning').sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  const sections = [];
  if (watching.length) {
    sections.push(h('section.p-section', h('h2', 'Watching'), h('ul.p-list', watching.map((e) =>
      item(e.media, e.media.type === 'tv' ? plusOne(e) : quickActions(e.media))))));
  }
  if (planning.length) sections.push(h('section.p-section', h('h2', 'Up next'), h('ul.p-list', planning.map((e) => item(e.media, quickActions(e.media))))));
  if (!sections.length) sections.push(h('p.empty', 'Search for a movie to start your library.'));
  body.replaceChildren(...sections);
}

let debounce;
q.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(runSearch, 300); });
subscribe(() => draw());
draw();
