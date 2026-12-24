// The questions and answers about the video in a tab, as shown on the card over the page and at the top of the popup.
import { h, icon, poster, metaLine, ratingScale } from '../../web/js/ui.js';
import { getSettings, updateSettings, formatScore } from '../../web/js/store.js';

async function send(message) {
  const res = await chrome.runtime.sendMessage(message);
  if (res?.error) throw new Error(res.error);
  return res?.out;
}
export const kinora = (does, args) => send({ type: 'kinora', does, args });
export const stateOf = (tabId) => send({ type: 'state', tabId });

export const clock = (sec) => { const m = Math.floor(sec / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
/** Netflix's player breaks when anything but its own controls moves it. */
const SKIPS_ITSELF = /(^|\.)netflix\.com$/;
const episodeName = (w) => (w.media.type === 'tv' && w.e ? `S${w.s} E${w.e}` : '');

/** Draws what's going on in this tab into host. tabId: which one, for the popup. inPopup leaves out what the card needs only over a page. */
export function askView(host, { tabId, inPopup = false, onChange = () => {} }) {
  let w = null, searching = false, picked = null, token = 0;
  const answer = async (name, more = {}) => {
    host.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try { w = await send({ type: 'answer', answer: name, tabId, ...more }); } catch (err) { problem(err); return; }
    searching = false; picked = null;
    draw(); onChange(w);
  };
  const problem = (err) => {
    host.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    host.querySelector('.a-problem')?.remove();
    host.append(h('p.a-problem.small', { role: 'alert' }, err.message));
  };
  const button = (cls, label, onclick) => h(`button.${cls}`, { type: 'button', onclick }, label);
  const film = (media, facts) => h('div.a-film', poster(media, 'xs'), h('div.a-names', h('strong', media.title), h('span.muted.small', facts)));
  const head = (text) => h('header.a-head', h('h1', text), !inPopup && h('button.icon-btn', { type: 'button', 'aria-label': 'Close', onclick: () => answer('shut') }, icon('x')));

  /** "Is this it?" with the episode to check, when it's a show. */
  function confirm(media, heading) {
    const number = (label, value) => h('label.a-number', label, h('input', { type: 'number', min: 1, max: 999, value, required: true }));
    const tv = media.type === 'tv';
    const s = tv && number('Season', w.s || 1), e = tv && number('Episode', w.e || 1);
    const val = (x) => (x ? Math.max(1, Math.floor(Number(x.querySelector('input').value)) || 1) : 0);
    return h('form', { onsubmit: (ev) => { ev.preventDefault(); answer('yes', { media, s: val(s), e: val(e) }); } },
      head(heading), film(media, [tv ? 'Show' : '', metaLine(media)].filter(Boolean).join(' · ')),
      w.others && media === w.guess && h('p.a-others.small', 'Other people watching this said so.'),
      tv && h('div.a-episode', s, e),
      h('div.a-actions', h('button.btn', { type: 'submit' }, 'Yes, track it'), button('btn-ghost', 'Something else', () => { searching = true; picked = null; draw(); })),
      quiet());
  }
  const quiet = () => h('div.a-quiet', button('btn-text', 'Not a movie or show', () => answer('no')), button('btn-text', 'Never ask on this site', () => answer('never')));

  function find() {
    const list = h('ul.a-list');
    const show = (items) => list.replaceChildren(...items.slice(0, 5).map((m) => h('li', h('button.a-pick', { type: 'button', onclick: async () => {
      if (m.type === 'movie') { answer('yes', { media: m }); return; }
      picked = m;
      const next = await kinora('next', { media: m }).catch(() => null);
      if (next) Object.assign(w, next);
      draw();
    } }, film(m, [m.type === 'tv' ? 'Show' : 'Movie', m.year].filter(Boolean).join(' · '))))));
    const say = (text) => list.replaceChildren(h('li.muted.small', text));
    let wait;
    const look = async () => {
      const q = input.value.trim(), t = ++token;
      if (!q) { show(w.options || []); return; }
      if (!list.children.length) say('Searching…');
      try {
        const items = await kinora('search', { q });
        if (t !== token) return;
        if (items.length) show(items); else say('Nothing by that name in Kinora.');
      } catch (err) { if (t === token) say(err.message); }
    };
    const input = h('input', { type: 'search', placeholder: 'Movie or show', 'aria-label': 'What are you watching?', oninput: () => { clearTimeout(wait); wait = setTimeout(look, 250); } });
    show((w.options || []).filter((m) => m.id !== w.guess?.id));
    return h('div', head('What are you watching?'), input, list, quiet());
  }

  function draw() {
    let body = null;
    if (!w?.phase) body = null;
    else if (w.phase === 'asking') body = picked ? confirm(picked, 'Which episode?') : w.guess && !searching ? confirm(w.guess, 'Are you watching this?') : find();
    else if (w.phase === 'off') body = inPopup && h('div', h('p.muted.small', w.siteOff ? `Kinora doesn’t ask on ${w.host}.` : 'Kinora isn’t tracking this video.'), button('btn-ghost.small', 'Track it', () => answer('again')));
    else if (w.phase === 'tracking') {
      const undo = w.undo && button('btn-text', 'Undo', () => answer('undo'));
      if (!inPopup && w.card === 'finish') body = h('div', head('Did you finish it?'), film(w.media, episodeName(w) || metaLine(w.media)), h('div.a-actions', button('btn', 'Mark as watched', () => answer('finished')), button('btn-ghost', 'Not yet', () => answer('shut'))));
      else if (!inPopup && w.card === 'resume') body = h('div', head(`You stopped at ${clock(w.from)}`), film(w.media, episodeName(w) || metaLine(w.media)),
        h('div.a-actions', !SKIPS_ITSELF.test(w.host) && button('btn', 'Continue there', () => answer('jump')), button('btn-ghost', 'Start over', () => answer('restart'))), undo && h('div.a-quiet', undo));
      else if (!inPopup) {
        const done = w.card === 'done';
        if (w.rate && w.rate !== getSettings().scoreFormat) updateSettings({ scoreFormat: w.rate }); // the scale they use in Kinora
        body = h('div', h('div.a-said', film(w.media, w.waits && !done ? 'Kinora can’t be reached. This is saved once it can.' : done ? [episodeName(w) ? `${episodeName(w)} watched` : 'Marked as watched', w.rated && formatScore(w.rated)].filter(Boolean).join(' · ') : w.turnedOn ? 'Tracking. Shows are now on in Kinora.' : ['Tracking', episodeName(w)].filter(Boolean).join(' ')), undo),
          done && w.rate && h('div.a-rate', ratingScale(0, (score) => score && answer('rate', { score }))));
      } else {
        body = h('div', film(w.media, [episodeName(w), w.done ? 'Watched' : `${clock(w.at)} of ${clock(w.of)}`].filter(Boolean).join(' · ')),
          h('div.a-bar', h('span', { style: { width: `${Math.min(100, (w.at / w.of) * 100)}%` } })),
          h('div.a-quiet', button('btn-text', 'Not what I’m watching', () => answer('change')), button('btn-text', 'Stop tracking', () => answer('no'))));
      }
    }
    host.replaceChildren(...[body].filter(Boolean));
    // Not on its own over a page: the space bar still has to pause the film.
    if (searching || (inPopup && w?.phase === 'asking' && !w.guess && !picked)) host.querySelector('input')?.focus({ preventScroll: true });
  }

  const load = async () => { w = await stateOf(tabId).catch(() => null); draw(); onChange(w); return w; };
  chrome.runtime.onMessage.addListener((m) => { if (m.type === 'card-changed' && (!tabId || m.tabId === tabId) && !searching && !picked) load(); });
  return { load, answer, busy: () => searching || picked };
}
