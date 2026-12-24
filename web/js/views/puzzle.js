// The daily puzzle: one film a day, the same for everyone. Its poster starts out blurred and gets clearer with each
// guess, and each miss adds a hint. The films are in web/data/puzzle.json, in order (scripts/lists.mjs).
import { h, icon, onImageFail, titleHref } from '../ui.js';
import { savedFile, details, search } from '../api.js';
import { shareLink, puzzleLink, shareable } from '../share.js';

const KEY = 'kinora:puzzle';
const FIRST = Date.UTC(2026, 11, 22); // the day of puzzle 1
const TRIES = 6;
const BLUR = [30, 22, 15, 10, 6, 3]; // pixels, on a poster 200 wide

/** Which puzzle it is where the player is: a new one at their own midnight. */
export const puzzleNumber = (now = new Date()) => Math.max(1, Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - FIRST) / 864e5) + 1);
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* it can still be played */ } };

/** One square a guess, for the message. */
export const squares = ({ tries, won }) => tries.map((_, i) => (won && i === tries.length - 1 ? '🟩' : '⬛')).join('');

export default async function puzzle() {
  const n = puzzleNumber();
  const films = await savedFile('puzzle.json');
  const film = await details(`movie:Q${films[(n - 1) % films.length]}`);
  const saved = load();
  // The run of days carries on when yesterday's was solved.
  let state = saved.n === n ? saved : { n, tries: [], won: false, run: saved.won && saved.n === n - 1 ? saved.run || 1 : 0 };

  const img = h('img', { alt: 'Today’s film poster, blurred', src: film.poster, draggable: false });
  const art = h('div.puzzle-art.asking', img);
  img.addEventListener('load', () => art.classList.remove('asking'), { once: true });
  onImageFail(img, () => art.replaceChildren(h('p.muted', 'The poster didn’t load. The hints still work.')));
  const lead = film.cast?.find((c) => c.name)?.name;
  const hints = [['Year', film.year], ['Genre', film.genres?.slice(0, 2).join(', ')], ['Director', film.director], ['With', lead], ['Starts with', film.title.replace(/^(the|an?) /i, '')[0]?.toUpperCase()]].filter(([, v]) => v);

  const box = h('div.puzzle-play');
  const page = h('div.page.puzzle', h('header.page-head', h('h1', 'Guess the film')), art, box);
  const over = () => state.won || state.tries.length >= TRIES;

  function guess(m) {
    const won = m?.id === film.id;
    state = { ...state, tries: [...state.tries, m ? m.title : ''], won, run: won ? state.run + 1 : state.run };
    save(state);
    draw();
    if (over()) art.classList.add('solved');
    box.querySelector('input')?.focus({ preventScroll: true });
  }

  function draw() {
    img.style.filter = over() ? '' : `blur(${BLUR[state.tries.length]}px)`;
    box.replaceChildren(...(over() ? ending() : playing()).filter(Boolean));
    if (over()) img.alt = '';
  }

  function playing() {
    const missed = state.tries.length, left = TRIES - missed;
    const list = h('div.puzzle-found');
    let wait, turn = 0;
    const field = h('input', { type: 'search', placeholder: 'Name the film', 'aria-label': 'Name the film', autocomplete: 'off', oninput: () => { clearTimeout(wait); wait = setTimeout(look, 250); } });
    async function look() {
      const q = field.value.trim(), mine = ++turn;
      const found = q ? await search(q, { types: ['movie'] }).then((r) => r.items.filter((m) => shareable(m.id)).slice(0, 5)).catch(() => null) : [];
      if (mine !== turn) return;
      // Names only: a poster beside the blurred one would give it away.
      list.replaceChildren(...(found?.length ? found.map((m) => h('button.puzzle-guess', { type: 'button', onclick: () => guess(m) }, m.title, h('span.muted.small', m.year || ''))) : q ? [h('p.muted', found ? 'Nothing found.' : 'Search didn’t answer. Try again in a moment.')] : []));
    }
    return [
      missed > 0 && h('dl.puzzle-hints', hints.slice(0, missed).map(([k, v]) => h('div', h('dt', k), h('dd', String(v))))),
      h('form', { onsubmit: (e) => { e.preventDefault(); clearTimeout(wait); look(); } }, field),
      list,
      h('div.actions.puzzle-foot', h('span.muted', left === 1 ? 'Last guess' : `${left} guesses left`), h('button.btn-text', { type: 'button', onclick: () => guess(null) }, 'Skip')),
      missed > 0 && state.tries.some(Boolean) && h('p.muted.small', `Not ${state.tries.filter(Boolean).join(', ')}`),
    ];
  }

  const ending = () => [
    h('p.muted', state.won ? (state.tries.length === 1 ? 'You got it on the first guess' : `You got it in ${state.tries.length} guesses`) : 'Not this time. It was'),
    h('h2.title', film.title),
    h('p.facts', [film.year, state.won && state.run > 1 && `${state.run} days in a row`].filter(Boolean).join(' · ')),
    h('div.actions', h('button.btn', { type: 'button', onclick: () => shareLink('Guess the film', puzzleLink(), `Kinora film puzzle ${n}: ${state.won ? state.tries.length : 'X'}/${TRIES}\n${squares(state)}`) }, icon('share'), 'Share my score'),
      h('a.btn-ghost', { href: titleHref(film) }, 'See this film')),
    h('p.muted.small', 'A new film tomorrow.'),
  ];

  draw();
  return page;
}
