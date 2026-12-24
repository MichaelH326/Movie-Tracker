// "Pick for me": one film to watch now, from your own list, by how long you have and what you're in the mood for.
// When nothing on the list fits, a well-rated one from the catalog that you haven't seen.
import { getEntries, getEntry, today, isOut } from '../store.js';
import { h, icon, poster, titleHref, runtime, headOutline } from '../ui.js';
import { discover, hasServer } from '../api.js';
import { myPolls } from '../polls.js';

const TIMES = [[0, 'Any length'], [90, 'Under 1½ hours'], [120, 'Under 2 hours'], [150, 'Under 2½ hours']];
// A mood is any of its genres, and none of the ones after "not": a horror comedy isn't what "Funny" is after.
const MOODS = [
  ['', 'Any mood', []],
  ['funny', 'Funny', ['Comedy'], ['Horror', 'War']],
  ['exciting', 'Exciting', ['Action', 'Adventure'], ['Horror']],
  ['tense', 'Tense', ['Thriller', 'Mystery', 'Crime'], ['Comedy']],
  ['scary', 'Scary', ['Horror'], ['Comedy']],
  ['romantic', 'Romantic', ['Romance'], ['Horror']],
  ['moving', 'Moving', ['Drama'], ['Horror', 'Action', 'Comedy']],
  ['faraway', 'Out of this world', ['Science Fiction', 'Fantasy'], []],
  ['family', 'For the family', ['Family', 'Animation'], ['Horror', 'War', 'Thriller', 'Crime']],
];

// Animation that isn't for children says so in its first sentence, if anywhere.
const GROWN_UP = /\b(adult|sexual|erotic|cyberpunk|post-apocalyptic|dystopian|graphic novel|biographical)\b/i;

// Kept while the app is open, so Back from a film finds the same pick.
const now = { time: 0, mood: '', at: 0, seed: Math.random() };
/** The same shuffle until the page is reloaded; "Another" walks along it. */
const place = (id) => { let x = Math.floor(now.seed * 2 ** 32); for (const c of id) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0; return Math.imul(x ^ (x >>> 15), 2246822507) >>> 0; };
const shuffled = (list) => [...list].sort((a, b) => place(a.id) - place(b.id));

function fits(m) {
  const [, , any, not = []] = MOODS.find(([k]) => k === now.mood);
  const g = m.genres || [];
  return (!now.time || (m.runtime && m.runtime <= now.time)) && (!any.length || any.some((x) => g.includes(x))) && !not.some((x) => g.includes(x))
    && !(now.mood === 'family' && !g.includes('Family') && GROWN_UP.test((m.overview || '').slice(0, 250)));
}

const mine = () => getEntries({ type: 'movie' }).filter((e) => (e.status === 'planning' || e.status === 'watching' || e.status === 'paused') && isOut(e.media)).map((e) => e.media);
async function others() {
  const genres = MOODS.find(([k]) => k === now.mood)[2];
  const pages = await Promise.all((genres.length ? genres : ['']).flatMap((genre) => [1, 2, 3].map((page) => discover('movie', { genre, page, sort: 'popularity', status: 'released' }).catch(() => ({ items: [] })))));
  return [...new Map(pages.flatMap((p) => p.items).filter((m) => m.poster && !getEntry(m.id) && !(m.date > today()) && fits(m) && (!m.rating || m.rating >= 65)).map((m) => [m.id, m])).values()];
}

export default async function tonight() {
  const box = h('div.pick', { 'aria-live': 'polite' });
  let list = [], own = true, asked = 0;
  async function choose() {
    const turn = ++asked;
    now.at = 0;
    await find(turn);
  }
  async function find(turn) {
    list = shuffled(mine().filter(fits));
    own = list.length > 0;
    if (!own) {
      box.replaceChildren(headOutline());
      const found = shuffled(await others());
      if (turn !== asked) return; // another choice was made meanwhile
      list = found;
    }
    draw();
  }
  function draw() {
    const m = list[now.at % list.length];
    if (!m) { box.replaceChildren(h('p.muted', 'Nothing fits that. Try more time or another mood.')); return; }
    box.replaceChildren(h('section.film-head',
      h('a.film-art', { href: titleHref(m), tabIndex: -1, 'aria-hidden': 'true' }, poster(m, 'lg')),
      h('div.film-copy',
        !own && h('p.muted.small', mine().length ? 'Nothing on your list fits, so here’s one you haven’t added:' : 'Your list is empty, so here’s one to start with:'),
        h('h2.title', m.title),
        h('p.facts', [m.year, m.runtime && runtime(m.runtime), m.genres?.slice(0, 2).join(', ')].filter(Boolean).join(' · ')),
        h('div.actions', h('a.btn', { href: titleHref(m) }, 'See this film'),
          list.length > 1 && h('button.btn-ghost', { type: 'button', onclick: () => { now.at++; draw(); } }, 'Another')))));
  }
  const pills = (label, options, key) => h('div.pills', { role: 'group', 'aria-label': label }, options.map(([v, text]) => {
    const b = h('button.pill', { type: 'button', 'aria-pressed': String(now[key] === v), onclick: () => {
      now[key] = v;
      for (const x of b.parentElement.children) x.setAttribute('aria-pressed', String(x === b));
      choose();
    } }, text);
    return b;
  }));
  const polls = myPolls();
  const page = h('div.page.tonight', h('header.page-head', h('h1', 'Pick for me')),
    pills('How long', TIMES, 'time'), pills('Mood', MOODS, 'mood'),
    box,
    hasServer() && h('section', h('a.fold-link', { href: '#/poll' }, h('span', 'Watching with others? Start a poll'), icon('chevron')),
      polls.map((p) => h('a.fold-link', { href: `#/poll/${p.code}` }, h('span', p.name, h('span.muted.small', p.key ? 'Your poll' : 'You voted')), icon('chevron')))));
  await find(++asked);
  return page;
}
