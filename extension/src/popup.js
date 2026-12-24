// The toolbar popup: what's playing in this tab, a search to add things, and what you're in the middle of. It shows the
// library on kinora.xo.je, the same one as the site.
import { STATUSES, statusLabel, caughtUp, episodesOut } from '../../web/js/store.js';
import { h, poster, metaLine } from '../../web/js/ui.js';
import { askView, kinora, clock } from './ask.js';

const body = document.getElementById('body'), q = document.getElementById('q'), now = document.getElementById('now');
const open = (path) => { chrome.runtime.sendMessage({ type: 'open', path }); window.close(); };
document.getElementById('open-app').addEventListener('click', (e) => { e.preventDefault(); open('/'); });
document.getElementById('open-list').addEventListener('click', (e) => { e.preventDefault(); open('/list'); });
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const { theme } = await chrome.storage.local.get('theme');
document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';

/** Where they were watching it, if it was in this browser: the newest page kept for the title. */
const { videos = {} } = await chrome.storage.local.get('videos');
const pageOf = (id) => Object.values(videos).findLast((v) => v.media?.id === id && /^https?:/.test(v.href || ''))?.href;
function goOn(e) {
  const href = e.resume && pageOf(e.id);
  return href && href !== tab?.url && h('button.link', { type: 'button', title: new URL(href).host, onclick: () => { chrome.tabs.create({ url: href }); window.close(); } }, 'Continue');
}

let library = null, results = null, token = 0;
const status = (id) => library?.status[id];
const act = (does, args) => async (e) => {
  e.currentTarget.disabled = true;
  try { await kinora(does, args); library = await kinora('library'); draw(); } catch (err) { say(err.message); }
};
const say = (text) => body.replaceChildren(h('p.empty', text));

function item(media, facts, actions) {
  return h('li.p-item', poster(media, 'xs'),
    h('div.p-body', h('button.p-title', { type: 'button', onclick: () => open(`/title/${media.id}`) }, media.title), h('div.muted.small', facts)), actions);
}
const set = (media, to, label, cls = 'btn-ghost') => h(`button.${cls}.small`, { type: 'button', onclick: act('set', { media, status: to }) }, label);
function quick(media) {
  const at = status(media.id);
  return h('div.p-actions', !at && set(media, 'planning', 'Plan'),
    media.type === 'tv' ? at !== 'watching' && set(media, 'watching', 'Watching') : at !== 'completed' && set(media, 'completed', 'Watched'));
}
const facts = (m) => [metaLine(m), STATUSES[status(m.id)] && statusLabel(status(m.id), m.type)].filter(Boolean).join(' · ');
function sofar(e) {
  const left = e.resume && `${clock(Math.max(0, e.resume.of - e.resume.at))} left`;
  if (e.media.type === 'tv') return [e.resume?.e ? `S${e.resume.s} E${e.resume.e}` : caughtUp(e) ? 'Caught up' : e.media.episodes ? `${e.progress} of ${episodesOut(e.media)} episodes` : `${e.progress} episodes`, left].filter(Boolean).join(' · ');
  return left || metaLine(e.media);
}

function draw() {
  if (results) {
    body.replaceChildren(results.length ? h('ul.p-list', results.map((m) => item(m, facts(m), quick(m)))) : h('p.empty', 'No matches.'));
    return;
  }
  if (!library) { say('Opening your library…'); return; }
  const part = (title, list) => list.length && h('section.p-section', h('h2', title), h('ul.p-list', list));
  const parts = [
    part('Watching', library.watching.map((e) => item(e.media, [library.fresh?.includes(e.id) && h('strong.p-new', 'New episode'), sofar(e), ' ', goOn(e)], e.media.type === 'tv' ? !caughtUp(e) && h('button.btn-ghost.small', { type: 'button', title: `Mark episode ${e.progress + 1} watched`, onclick: act('bump', { id: e.id }) }, `Ep ${e.progress + 1}`) : set(e.media, 'completed', 'Watched')))),
    part('Up next', library.planning.map((e) => item(e.media, metaLine(e.media), quick(e.media)))),
  ].filter(Boolean);
  body.replaceChildren(...(parts.length ? parts : [h('p.empty', 'Play a movie anywhere, or search for one, to start your library.')]),
    ...(library.synced ? [] : [h('p.p-note.muted.small', 'This library is only on this computer. ', h('button.link', { type: 'button', onclick: () => open('/signin') }, 'Sign in'), ' to have it on your phone too.')]));
}

async function runSearch() {
  const text = q.value.trim(), t = ++token;
  if (!text) { results = null; draw(); return; }
  try {
    const items = await kinora('search', { q: text });
    if (t === token) { results = items; draw(); }
  } catch (err) { if (t === token) say(err.message); }
}

/** Two switches, kept in this browser. */
const kept = await chrome.storage.local.get(['auto', 'share']);
const option = (key, or, label, desc) => h('label.p-option', h('span', h('strong', label), h('span.muted.small', desc)),
  h('span.switch', h('input', { type: 'checkbox', role: 'switch', checked: kept[key] ?? or, onchange: (e) => chrome.storage.local.set({ [key]: e.target.checked }) }), h('span.knob')));
document.getElementById('options').append(
  option('auto', false, 'Track without asking', 'When the title, the length and the year or episode all match. You can still undo it.'),
  option('share', true, 'Recognize videos together', 'Uses what others confirmed, and adds what you confirm and watch. Never your name or the address.'));

let wait;
q.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(runSearch, 300); });

draw();
const refresh = async () => { try { library = await kinora('library'); draw(); } catch (err) { say(`${err.message}. Check your connection and open this again.`); } };
let phase;
if (tab) askView(now, { tabId: tab.id, inPopup: true, onChange: (w) => { if (phase !== undefined && w?.phase !== phase) refresh(); phase = w?.phase || ''; } }).load();
await refresh();
