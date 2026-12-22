// The deck on Home: what you've planned, as a stack of posters you flick through one at a time, the way the Kinora
// (an 1890s home cinema) turned a reel of cards. The page takes the color of the film on top.
import { h, icon, poster, titleHref } from './ui.js';
import { tint } from './tint.js';

const BEHIND = 4; // cards showing behind the top one
let at = { id: '', index: 0, left: '' }; // where you were, and the film that last left the list from the top; kept while Kinora is open

/**
 * items: [{ media, line, action }]: what's under the title, and a function that makes the button for it.
 * title and href name the list the cards come from.
 */
export function deck({ title, href, items }) {
  const find = (id) => (id ? items.findIndex((x) => x.media.id === id) : -1);
  let index = find(at.left); // back in the list, after Undo: it's on top again
  if (index >= 0) at.left = '';
  else index = find(at.id);
  if (index < 0) { // the top card has just left the list: the next one takes its place
    at.left = at.id;
    index = Math.min(at.index, items.length - 1);
  }
  const stage = h('div.deck-stage');
  const copy = h('div.deck-copy', { 'aria-live': 'polite' });
  const count = h('span.deck-count');
  const back = h('button.icon-btn', { type: 'button', 'aria-label': 'Previous title', dataset: { focusKey: 'deck-back' }, onclick: () => flick(-1) }, icon('chevron'));
  const next = h('button.icon-btn', { type: 'button', 'aria-label': 'Next title', dataset: { focusKey: 'deck-next' }, onclick: () => flick(1) }, icon('chevron'));
  const root = h('section.shelf.deck.film', { 'aria-label': title },
    h('div.container.deck-grid',
      h('header.shelf-head', h('h2', title), href && h('a.more', { href }, 'View all', icon('chevron'))),
      stage, copy,
      h('div.deck-turn', back, count, next)));

  const cards = new Map(); // index -> element
  const place = (el, i) => {
    const depth = i - index;
    el.style.setProperty('--depth', depth);
    el.classList.toggle('gone', depth < 0 || depth > BEHIND);
    el.style.zIndex = String(50 - depth);
    el.inert = depth !== 0;
  };
  function make(i, from = 0) {
    const m = items[i].media;
    const el = h('a.deck-card', { href: titleHref(m), 'aria-label': m.title, draggable: 'false' }, poster(m, 'lg'));
    el.style.setProperty('--depth', i - index + from);
    if (from) el.classList.add('gone');
    cards.set(i, el);
    stage.append(el);
    if (from) el.getBoundingClientRect(); // start from outside, so it moves in
  }
  function show(step = 0) {
    for (let i = index; i <= Math.min(items.length - 1, index + BEHIND); i++) if (!cards.has(i)) make(i, step);
    for (const [i, el] of cards) {
      place(el, i);
      if (i < index || i > index + BEHIND) { cards.delete(i); setTimeout(() => el.remove(), 350); }
    }
    const { media, line, action } = items[index];
    at = { ...at, id: media.id, index };
    copy.replaceChildren(h(`h3.t-title${media.title.length > 24 ? '.long' : ''}`, h('a', { href: titleHref(media) }, media.title)), h('p.deck-line', line), action(media));
    count.textContent = `${index + 1} of ${items.length}`;
    back.disabled = index === 0;
    next.disabled = index === items.length - 1;
    tint(root, media.poster);
    if (items[index + 1]) tint(h('i'), items[index + 1].media.poster); // ready for the next flick
  }
  function flick(step) {
    if (!items[index + step]) return;
    index += step;
    at.left = '';
    show(step);
  }

  // Drag sideways with a finger or the mouse. The card follows, and a short pull is enough.
  let start = null, moved = false;
  stage.addEventListener('pointerdown', (e) => { if (e.button === 0) { start = e.clientX; moved = false; } });
  stage.addEventListener('pointermove', (e) => {
    if (start === null) return;
    const dx = e.clientX - start;
    if (!moved && Math.abs(dx) > 8) { moved = true; stage.setPointerCapture(e.pointerId); }
    if (moved) cards.get(index).style.setProperty('--drag', `${dx}px`);
  });
  const release = (e) => {
    if (start === null) return;
    const dx = e.clientX - start;
    start = null;
    cards.get(index).style.removeProperty('--drag');
    if (moved && e.type === 'pointerup' && Math.abs(dx) > 40) flick(dx < 0 ? 1 : -1);
  };
  stage.addEventListener('dragstart', (e) => e.preventDefault()); // or the browser drags the picture instead
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('click', (e) => {
    if (moved) { e.preventDefault(); moved = false; } else if (e.target === stage) flick(1); // a tap on the cards behind
  }, true);

  show();
  return root;
}
