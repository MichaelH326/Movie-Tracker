// The extension's settings page. Every change counts at once.
import { h } from '../../web/js/ui.js';
import { prefs } from './prefs.js';

const page = document.getElementById('page');
const { theme, sitesOff = [] } = await chrome.storage.local.get(['theme', 'sitesOff']);
document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
const now = await prefs();
const keep = (key, value) => chrome.storage.local.set({ [key]: value });

const words = (label, desc) => h('div', h('div.setting-label', label), desc && h('div.muted.small', desc));
const toggle = (key, label, desc, onChange = () => {}) => h('label.setting', words(label, desc),
  h('span.switch', h('input', { type: 'checkbox', role: 'switch', checked: now[key], onchange: (e) => { keep(key, e.target.checked); onChange(e.target.checked); } }), h('span.knob')));
/** options: [[value, name]] */
const choice = (key, label, desc, options) => h('label.setting', words(label, desc),
  h('select', { onchange: (e) => keep(key, options[e.target.selectedIndex][0]) }, options.map(([value, name]) => h('option', { selected: value === now[key] }, name))));
const part = (title, ...rows) => h('section', h('h2', title), rows);

const sites = h('div');
function drawSites() {
  sites.replaceChildren(...(sitesOff.length ? sitesOff.map((host) => h('div.setting', h('div.setting-label.site', host), h('button.btn-ghost.small', { type: 'button', 'aria-label': `Ask on ${host} again`, onclick: () => again(host) }, 'Ask again')))
    : [h('p.muted', 'None. “Never ask on this site” on the card adds one.')]));
}
async function again(host) {
  // From what's kept now: the card may have added a site since this page opened.
  const { sitesOff: kept = [] } = await chrome.storage.local.get('sitesOff');
  await keep('sitesOff', kept.filter((x) => x !== host));
}
chrome.storage.onChanged.addListener(({ sitesOff: change }) => { if (change) { sitesOff.splice(0, Infinity, ...(change.newValue || [])); drawSites(); } });
drawSites();

const days = choice('remindDays', 'Remind me after', '', [[1, 'A day'], [3, '3 days'], [7, 'A week'], [14, '2 weeks']]);
days.hidden = !now.remind;
page.append(h('h1', 'Extension settings'),
  part('Asking',
    choice('limit', 'Ask about videos from', 'As soon as they have loaded, playing or not.', [20, 30, 40, 60, 90].map((m) => [m, `${m} minutes`])),
    toggle('shorter', 'Shorter videos too', 'From 18 minutes, once they have played for half a minute. For shorter episodes.'),
    toggle('auto', 'Track without asking', 'When the title, the length and the year or episode all match. You can still undo it.'),
    choice('corner', 'Where the card shows', '', ['Top right', 'Top left', 'Bottom right', 'Bottom left'].map((x) => [x.toLowerCase(), x]))),
  part('Finishing what you started',
    toggle('remind', 'Remind me to finish', 'One notification an evening at most, with a button to continue.', (on) => { days.hidden = !on; }), days,
    toggle('links', 'Save the link', 'Keeps the page you watch on with the title in your library, so Kinora can offer Continue on all your devices.')),
  part('Recognizing videos', toggle('share', 'Recognize videos together', 'Uses what others confirmed, and adds what you confirm and watch. Never your name or the address.')),
  part('Sites it never asks on', sites));
