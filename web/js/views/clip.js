// "Films from a video", in the iPhone app: paste a link from Instagram, TikTok or Facebook, or choose a screenshot or a
// saved video, and add the films that are named in it.
import { getEntry, getSettings, saveEntry, batch, undoable } from '../store.js';
import { h, loading, toast } from '../ui.js';
import { call } from '../native.js';
import { filmsIn, readPage, spokenIn, videoLink } from '../clip.js';
import { pickCard } from './poll.js';

const PROBLEMS = {
  offline: 'You’re offline. Try again once you’re connected.',
  unreadable: 'That link couldn’t be read. The post may be private or deleted. Try a screenshot of it instead.',
};
const NOTHING = 'No film names found in the caption or in the picture. If they’re only said out loud, Kinora may not catch them.';

// Kept outside the view: adding films redraws the page.
let typed = '', found = null, picked = new Map(), message = '', reading = '', unwatched = '', turn = 0;
let read = { caption: '', lines: [] }; // everything read so far from this link or these pictures

/** Everything the video's page says: its caption, the words on the cover, and what's spoken when TikTok has subtitles. */
async function page(url) {
  const { caption, lines, cover, speech } = readPage(await call('page', { url }));
  const [seen, said] = await Promise.all([cover, speech].map((from) => (from ? call('read', { url: from }).catch(() => '') : '')));
  if (!caption && !lines.length && !seen && !said) throw new Error('unreadable');
  return { caption: [caption, spokenIn(said)].filter(Boolean).join('\n'), lines: [...lines, ...seen.split('\n')] };
}

export default async function clip({ query }) {
  const root = h('div.page.start.clip');
  const redraw = () => { if (root.isConnected) draw(); else window.dispatchEvent(new Event('kinora:redraw')); };

  /** Adds what the app reads (`ask` gets { caption, lines }) to what was read before, and looks for films in all of it. */
  async function look(ask) {
    const mine = turn, more = await ask();
    if (mine !== turn) return;
    read = { caption: [read.caption, more.caption].filter(Boolean).join('\n'), lines: [...read.lines, ...more.lines || []] };
    const before = new Set(found?.sure.map((m) => m.id)), films = await filmsIn(read.caption, read.lines, { shows: getSettings().showsEnabled });
    if (mine !== turn) return;
    found = films;
    for (const m of films.sure) if (!before.has(m.id) && !getEntry(m.id)) picked.set(m.id, m);
  }

  async function run(steps) {
    const mine = ++turn;
    message = '';
    try {
      await steps(() => mine === turn);
      if (mine === turn && !found?.sure.length && !found?.maybe.length) message = NOTHING;
    } catch (err) {
      const what = String(err?.message || err), known = Object.keys(PROBLEMS).find((k) => what.includes(k));
      if (mine === turn && !what.includes('cancelled')) message = known ? PROBLEMS[known] : what.startsWith('The catalog') ? what : 'That didn’t work. Please try again.';
    } finally { if (mine === turn) { reading = ''; redraw(); } }
  }
  const say = (what) => { reading = what; redraw(); };
  const fresh = () => { found = null; picked = new Map(); unwatched = ''; read = { caption: '', lines: [] }; };

  const watch = async (url) => {
    say('Looking through the video, up to a minute');
    unwatched = '';
    await look(() => call('watch', { url }));
  };
  /** The caption and the cover first, which is quick. When they name no film, the video itself. */
  const readLink = (url) => run(async (current) => {
    typed = url;
    fresh();
    say('Reading the caption');
    let problem;
    await look(() => page(url)).catch((err) => { if (/offline|The catalog/.test(String(err?.message || err))) throw err; problem = err; });
    if (!current()) return;
    if (found?.sure.length) unwatched = url;
    else await watch(url).catch((err) => { if (problem || !found) throw problem || err; }); // the caption was read, at least
  });
  const choose = () => run(async () => {
    const chosen = await call('pick'); // Cancel leaves everything as it was
    fresh();
    typed = '';
    say('Reading the words in the picture');
    await look(() => chosen);
  });

  function draw() {
    const field = h('input', { type: 'text', inputMode: 'url', value: typed, placeholder: 'Instagram, TikTok or Facebook link', 'aria-label': 'Link to a video', autocomplete: 'off', autocapitalize: 'none', spellcheck: false,
      oninput: () => { typed = field.value; },
      onpaste: () => setTimeout(() => { const url = videoLink(field.value); if (url) { field.blur(); readLink(url); } }) });
    const films = found && (!reading || found.sure.length) ? [...found.sure, ...found.maybe] : [];
    const button = h('button.btn', { type: 'button', onclick: save });
    const label = () => { const n = picked.size; button.textContent = n ? `Plan to watch ${n} ${n === 1 ? 'film' : 'films'}` : 'Tap the films to add'; button.disabled = !n; };
    label();
    const grid = (list) => h('div.grid.captioned.pick-grid', list.map((m) => pickCard(m, picked.has(m.id), (on) => { if (on) picked.set(m.id, m); else picked.delete(m.id); label(); return true; })));
    root.replaceChildren(...[
      h('header.page-head', h('h1', 'Films from a video')),
      !films.length && h('p.muted', 'Paste a link, and Kinora finds the films named in it.'),
      h('form.key-row.clip-row', { onsubmit: (e) => {
        e.preventDefault();
        const url = videoLink(field.value);
        if (url) { field.blur(); readLink(url); } else { message = 'Paste a link from Instagram, TikTok or Facebook.'; draw(); }
      } }, field, h(`button.${films.length || reading ? 'btn-ghost' : 'btn'}`, { type: 'submit', disabled: !!reading }, 'Find')),
      reading ? h('div', { role: 'status' }, loading(), h('p.muted', reading))
        : h('p.clip-other', unwatched ? h('button.btn-text', { type: 'button', onclick: () => run(() => watch(unwatched)) }, 'Look through the video too')
          : h('button.btn-text', { type: 'button', onclick: choose }, 'Use a screenshot or saved video')),
      h('p', { 'aria-live': 'polite', hidden: !message }, message),
      found?.sure.length > 0 && grid(found.sure),
      films.length > 0 && found.maybe.length > 0 && h('section.shelf', h('h2.section-title', 'Maybe'), grid(found.maybe)),
      films.length > 0 && h('div.stick', button),
    ].filter(Boolean));
  }

  function save() {
    const films = [...picked.values()].filter((m) => !getEntry(m.id));
    const undo = batch(() => films.map((m) => undoable(m.id, () => saveEntry(m, { status: 'planning' }, { quiet: true }))));
    fresh(); typed = '';
    location.hash = '#/list?status=planning';
    toast(films.length === 1 ? `Added “${films[0].title}”` : `Added ${films.length} films to Plan to watch`, { action: 'Undo', onAction: () => batch(() => undo.forEach((back) => back())), about: 'clip' });
  }

  const link = videoLink(query.url || '');
  if (link) {
    history.replaceState(history.state, '', '#/clip'); // so coming back doesn't read it again
    draw();
    readLink(link);
  } else draw();
  return root;
}
