// Small DOM helpers and shared components (poster, card, entry editor, toasts).

import {
  STATUS_ORDER, statusLabel, getEntry, saveEntry, removeEntry, getSettings,
  SCORE_FORMATS, toDisplayScore, fromDisplayScore, formatScore, bumpProgress, undoable, today, episodeAt, caughtUp, goesOn, episodesOut, nextEpisodeOn, isLink,
} from './store.js';
import { attachCover } from './covers.js';
import { pullToClose } from './pull.js';
import { calm, leave, justChanged, isFresh } from './motion.js';
import { inApp, tick } from './native.js';
import { systemMenu } from './bars.js';

/** h('div.card#id', {onclick}, ...children) */
export function h(tag, attrs, ...children) {
  const [, name = 'div', rest = ''] = tag.match(/^([a-z0-9-]*)(.*)$/i);
  const el = document.createElement(name || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  if (attrs !== null && attrs !== undefined && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') {
      for (const [prop, val] of Object.entries(v)) {
        if (prop.startsWith('--')) el.style.setProperty(prop, val);
        else el.style[prop] = val;
      }
    }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const icon = (name) => {
  const paths = {
    plus: 'M12 5v14M5 12h14',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    bookmark: 'M7 4h10v16l-5-4-5 4z',
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4.2-4.2',
    edit: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
    heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
    dots: 'M5 12h.01M12 12h.01M19 12h.01',
    x: 'M6 6l12 12M18 6L6 18',
    grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    rows: 'M4 6h16M4 12h16M4 18h16',
    play: 'M8 5v14l11-7z',
    ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
    home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
    library: 'M5 4h4v16H5zM11 4h4v16h-4zM16.5 5.2l3.4-.9 3.1 15.5-3.4.9z',
    star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
    chevron: 'M6 9l6 6 6-6',
    share: 'M12 15V4M8 8l4-4 4 4M5 12v8h14v-8',
    info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16v-5M12 8h.01',
    calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5M12 13v4M10 15h4',
    filter: 'M4 7h16M7 12h10M10 17h4',
    trophy: 'M8 4h8v5a4 4 0 0 1-8 0V4zM5 5h3v3a3 3 0 0 1-3-3zM19 5h-3v3a3 3 0 0 0 3-3zM12 13v4M8 20h8',
    gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', paths[name] || '');
  svg.append(p);
  return svg;
};

// ---------- generated poster art ----------
// Most open-licensed titles have no poster, so every title gets a designed one: a palette from its
// main genre, one of four layouts picked by a stable hash, type sized to the title.
// [background, accent, ink]
const PALETTES = {
  Horror: ['#170b0d', '#b3202a', '#efe3d3'],
  'Science Fiction': ['#091a21', '#2fbfb0', '#dcf3ef'],
  Comedy: ['#f4c548', '#d8432a', '#1e1a12'],
  Romance: ['#f2d4cd', '#c23c5c', '#3b1620'],
  Animation: ['#2856c4', '#ffd23f', '#fff8e8'],
  Western: ['#c9783a', '#2b1a0f', '#f7e4c7'],
  Drama: ['#1e2939', '#d0ae70', '#ece6da'],
  Crime: ['#101010', '#e6b43a', '#f3efe6'],
  Documentary: ['#ecebe5', '#e04d37', '#161616'],
  War: ['#393d28', '#c7b886', '#eee8d4'],
  Fantasy: ['#291d47', '#d8aaff', '#f3ebff'],
  Music: ['#1a0f2f', '#ff4f9b', '#ffe9f3'],
  Thriller: ['#141a21', '#bcc7d3', '#eff3f6'],
  Family: ['#82c9ea', '#f25c54', '#10263b'],
  History: ['#dbc9a4', '#7c3f1d', '#2b1e13'],
  Action: ['#1b1b1b', '#ff6b1c', '#f6f2eb'],
  Adventure: ['#1e3c2a', '#ebb64d', '#f2ebd9'],
  Mystery: ['#15163a', '#9090ff', '#e8e8ff'],
  Reality: ['#f6b9a6', '#a3264b', '#2f1420'],
  'Game Show': ['#3a1c8c', '#ffcf3a', '#fff6dc'],
  'Talk Show': ['#143a52', '#ffb454', '#eaf4fa'],
  News: ['#e7eaee', '#c0272d', '#141a22'],
};
const LAYOUTS = ['disc', 'band', 'frame', 'year'];

function hash(str) {
  let x = 2166136261;
  for (const ch of str) x = Math.imul(x ^ ch.charCodeAt(0), 16777619) >>> 0;
  return x;
}

export function paletteFor(media) {
  const g = (media.genres || []).find((x) => PALETTES[x]);
  if (g) return PALETTES[g];
  const hue = hash(media.title || '?') % 360;
  return [`hsl(${hue} 30% 16%)`, `hsl(${(hue + 40) % 360} 70% 62%)`, `hsl(${hue} 30% 92%)`];
}

function posterArt(media, wrap) {
  const title = media.title || 'Untitled';
  const n = hash(title + (media.year || ''));
  const layout = LAYOUTS[n % LAYOUTS.length];
  const [bg, accent, ink] = paletteFor(media);
  const len = title.length;
  const longest = Math.min(16, Math.max(...title.split(/\s+/).map((w) => w.length))); // a longer word is broken rather than set too small to read
  // Size by total length, then cap so the longest word fits the width (bold condensed caps ≈ 0.6em each, plus margin).
  const k = Math.min(len <= 6 ? 24 : len <= 10 ? 18 : len <= 16 ? 14 : len <= 26 ? 11 : len <= 40 ? 9 : 7.5, 76 / (longest * 0.64));
  wrap.classList.add('poster-blank', `pl-${layout}`);
  wrap.style.setProperty('--bg', bg);
  wrap.style.setProperty('--ac', accent);
  wrap.style.setProperty('--ink', ink);
  wrap.style.setProperty('--k', k);
  wrap.style.setProperty('--fit', `${80 / (longest * 0.7)}cqw`); // the text column is 80cqw wide
  wrap.style.setProperty('--r', `${(n >> 4) % 60 - 30}deg`);
  wrap.style.setProperty('--x', `${38 + ((n >> 8) % 34)}%`);
  // Layout lives on an inner element: the poster is the size container, and a container's own
  // padding can't use its own cqw units.
  wrap.append(h('div.pa',
    h('span.pa-shape', { 'aria-hidden': 'true' }),
    layout === 'year' && media.year ? h('span.pa-year', { 'aria-hidden': 'true' }, String(media.year).slice(-2)) : null,
    h('span.pa-title', title),
    h('span.pa-meta', [media.year, media.director ? media.director.split(', ')[0] : media.type === 'tv' ? 'Series' : ''].filter(Boolean).join(' ⋅ '))));
}

/**
 * Pictures are asked for only when they're nearly on screen, a few at a time. The browser's own loading="lazy" reaches
 * several screens ahead: on Home that was 100 posters at once, and Wikimedia refuses such a burst (429). One scrolled
 * past before its turn isn't asked for until it's back in view. A picture that has been shown before is still on the
 * device, so it comes back at once and a redraw doesn't flash.
 */
const AT_ONCE = 6;
const SLOW = 8000; // a picture this slow no longer keeps the next one waiting
const shownPictures = new Set();
const waiting = new Set();
let loadingNow = 0, restUntil = 0, refusals = 0;
const nearby = 'IntersectionObserver' in window && new IntersectionObserver((seen) => {
  for (const { target, isIntersecting } of seen) if (isIntersecting) waiting.add(target); else waiting.delete(target);
  loadWaiting();
}, { rootMargin: '300px 0px', scrollMargin: '0px 150px' }); // scrollMargin: rows that scroll sideways, where it's supported

function loadWaiting() {
  if (!waiting.size || loadingNow >= AT_ONCE) return;
  const rest = restUntil - Date.now();
  if (rest > 0) { setTimeout(loadWaiting, rest + 20); return; }
  for (const img of waiting) {
    if (loadingNow >= AT_ONCE) return;
    waiting.delete(img);
    nearby.unobserve(img);
    if (!img.isConnected) continue;
    loadingNow++;
    let over = false;
    const done = (e) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      loadingNow--;
      if (e?.type === 'load') refusals = 0;
      // One failure can be a dead link. Several in a row is a host that wants a pause, longer each time.
      else if (e && ++refusals > 1) restUntil = Date.now() + Math.min(500 * 2 ** (refusals - 1), 8000);
      loadWaiting();
    };
    const timer = setTimeout(done, SLOW);
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
    img.parentElement?.classList.add('asking'); // a soft light passes over it while it's on its way
    img.src = img.dataset.src;
  }
}

function loadNearby(img, src) {
  img.addEventListener('load', () => shownPictures.add(src), { once: true });
  if (!nearby || shownPictures.has(src)) { img.src = src; return; }
  img.dataset.src = src;
  nearby.observe(img);
}

/**
 * A picture that fails is asked for again, after a longer pause each time, before giving up. Image hosts (Wikimedia)
 * refuse requests for a while when there were many, and a picture given up on too soon stays missing.
 */
const PAUSES = [1200, 3000, 7000, 15000];
export function onImageFail(img, giveUp) {
  let tries = 0;
  img.addEventListener('error', function retry() {
    if (tries >= PAUSES.length) { img.removeEventListener('error', retry); giveUp(); return; }
    img.style.visibility = 'hidden'; // no broken-image icon while waiting
    img.addEventListener('load', () => { img.style.visibility = ''; }, { once: true });
    const { src } = img;
    setTimeout(() => { if (img.isConnected) { img.removeAttribute('src'); loadNearby(img, src); } else giveUp(); }, PAUSES[tries++] * (1 + Math.random() / 2));
  });
}

const drawn = new Map();
/** A title as it was last on screen, for its own page to start with while the rest is on its way. */
export const drawnBefore = (id) => drawn.get(id);

export function poster(media, size = '') {
  if (media.id) {
    drawn.delete(media.id);
    drawn.set(media.id, media);
    if (drawn.size > 500) drawn.delete(drawn.keys().next().value);
  }
  const wrap = h(`div.poster${size ? '.poster-' + size : ''}`);
  if (media.poster) {
    const img = h('img.loading', { alt: '', decoding: 'async' });
    img.addEventListener('load', () => {
      // An announced film often has only its logo, as wide as a screen: cut to a poster's shape, "Avengers" reads "ENG".
      wrap.classList.toggle('wide', img.naturalWidth > img.naturalHeight * 1.15);
      img.classList.remove('loading');
      wrap.classList.remove('asking');
    }, { once: true });
    loadNearby(img, media.poster);
    if (img.src && img.complete) img.classList.remove('loading');
    // A dead or blocked image falls back to generated art instead of a broken-image icon.
    onImageFail(img, () => {
      wrap.classList.remove('asking');
      wrap.replaceChildren();
      posterArt(media, wrap);
      if (media.id && wrap.isConnected) window.dispatchEvent(new CustomEvent('kinora:no-poster', { detail: media.id }));
    });
    // Until it arrives, the film's name: on a slow connection a page of posters is otherwise a page of grey boxes.
    if (img.classList.contains('loading') && media.title) {
      const name = h('span.poster-name', { 'aria-hidden': 'true' }, media.title);
      img.addEventListener('load', () => setTimeout(() => name.remove(), 400), { once: true });
      wrap.append(name);
    }
    wrap.append(img);
  } else {
    posterArt(media, wrap);
    attachCover(wrap, media); // real cover, looked up live when visible (not stored)
  }
  return wrap;
}

export const titleHref = (media) => `#/title/${media.id}`;

export function metaLine(media) {
  const bits = [];
  if (media.year) bits.push(media.year);
  if (media.type === 'tv') {
    if (media.episodes) bits.push(`${media.episodes} eps`);
  } else if (media.runtime) bits.push(runtime(media.runtime));
  return bits.join(' ⋅ ');
}

/** Where someone stopped in what they're watching: "S1 E3, 24m left", or '' when that isn't known. */
export function timeLeft(entry) {
  const r = entry?.resume;
  if (!r?.of || r.at < 60) return '';
  return `${r.e ? `S${r.s} E${r.e}, ` : ''}${runtime(Math.max(1, Math.round((r.of - r.at) / 60)))} left`;
}

/** Back to the page where they were watching it, or null when that isn't known. */
export function goOn(entry, cls = 'btn', then) {
  if (!isLink(entry?.link) || (entry.status !== 'watching' && entry.status !== 'paused')) return null;
  const host = new URL(entry.link).host.replace(/^www\./, '');
  return h(`a.${cls}`, { href: entry.link, target: '_blank', rel: 'noopener noreferrer', title: `On ${host}`, 'aria-label': `Continue ${entry.media.title} on ${host}`, onclick: then }, cls === 'btn' && icon('play'), 'Continue');
}

export const runtime = (min) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`);

/**
 * A film anywhere but its own page is its poster, and tapping it opens the film. Nothing sits on top of it except a
 * tick on what you've watched and how far you are into what you're watching. `caption` adds a line under it, on Library.
 */
export function card(media, { caption, ticked = caption === undefined } = {}) {
  const entry = getEntry(media.id);
  const seen = entry?.status === 'completed' && ticked;
  const said = caption?.getAttribute ? caption.getAttribute('aria-label') || caption.textContent : caption; // a rating, a date
  // How far into it: a show by its episodes, a film by the time, if the browser extension has kept that.
  const part = entry?.status !== 'watching' ? null : media.type === 'tv' ? (media.episodes ? entry.progress / (episodesOut(entry.media) || 1) : null) : entry.resume ? entry.resume.at / entry.resume.of : null;
  return h('a.card', { href: titleHref(media), 'aria-label': [media.title, media.year, seen && 'watched', said].filter(Boolean).join(', '), title: media.title },
    h('span.card-art', poster(media), seen && h(`span.seen${isFresh(media.id) ? '.fresh' : ''}`, icon('check')),
      part !== null ? h('span.card-progress', h('span', { style: { width: `${Math.min(100, part * 100)}%` } })) : null),
    caption != null && h('span.card-caption', caption));
}

/**
 * A list that may hold a thousand titles. Past the first screens, each batch keeps its space and is drawn as it comes
 * near the screen, so opening a big library on a phone doesn't wait for rows nobody is looking at. `tall` guesses the
 * height of a batch of n items, which keeps the scroll position right when you come back to the page. Once a batch has
 * been drawn its real height is used, so changing a title far down a list doesn't move the ones around it.
 * A list in several parts passes how many items come `before` this one, and what tells its parts apart (`name`).
 */
const drawnHeights = new Map();
export function longList(cls, items, draw, tall, { before = 0, name = '', batch = 48 } = {}) {
  if (before + items.length <= batch * 2 || !('IntersectionObserver' in window)) return h(cls, items.map(draw));
  const near = new IntersectionObserver((seen) => {
    for (const { isIntersecting, target } of seen) {
      if (!isIntersecting) continue;
      near.unobserve(target);
      target.append(...target._items.map(draw));
      target.style.minHeight = '';
      drawnHeights.set(target._key, target.offsetHeight);
    }
  }, { rootMargin: '1500px 0px' });
  const parts = [];
  for (let i = 0; i < items.length; i += batch) {
    const part = items.slice(i, i + batch);
    if (before + i < batch) { parts.push(h(cls, part.map(draw))); continue; }
    const key = [cls, name, i, part.length, window.innerWidth].join();
    const later = h(cls, { style: { minHeight: `${drawnHeights.get(key) || tall(part.length)}px` } });
    later._key = key;
    later._items = part;
    near.observe(later);
    parts.push(later);
  }
  return parts.length > 1 ? h('div.long-list', parts) : parts[0];
}
const ROW = 88; // a library row
export const rowsTall = (n) => n * ROW;
/** As the .grid rules in app.css lay cards out. */
export function gridTall(n, captioned) {
  const wide = Math.min(window.innerWidth, 1240), side = window.innerWidth < 600 ? 40 : window.innerWidth < 900 ? 56 : 80;
  const [cols, gap] = window.innerWidth < 600 ? [3, 12] : [Math.floor((wide - side + 16) / ((window.innerWidth < 1200 ? 128 : 148) + 16)), 16];
  return Math.ceil(n / cols) * (((wide - side - gap * (cols - 1)) / cols) * 1.5 + gap + (captioned ? 28 : 0));
}

export function cardGrid(items, empty = 'Nothing here yet.') {
  if (!items.length) return emptyState(empty);
  return h('div.grid', items.map((m) => card(m)));
}

/** The first `upTo` pages of a list together, so Back or a shared link shows everything that was on screen. */
export async function loadPages(load, upTo) {
  const page = Math.min(Math.max(1, Number(upTo) || 1), 10); // a hand-typed page can't ask for hundreds at once
  const results = await Promise.all(Array.from({ length: page }, (_, i) => load(i + 1)));
  return { ...results[0], page, items: results.flatMap((r) => r.items) };
}

/** A row that scrolls sideways. On a computer it gets a button at each end that has more, since a mouse wheel can't move it. */
export function sideways(title, track) {
  const page = (dir) => track.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: calm() ? 'auto' : 'smooth' });
  const prev = h('button.rail-btn.back', { type: 'button', 'aria-label': `Scroll ${title} back`, onclick: () => page(-1) }, icon('chevron'));
  const next = h('button.rail-btn.ahead', { type: 'button', 'aria-label': `Scroll ${title} forward`, onclick: () => page(1) }, icon('chevron'));
  const sync = () => {
    prev.hidden = track.scrollLeft < 8;
    next.hidden = track.scrollLeft + track.clientWidth > track.scrollWidth - 8;
  };
  track.addEventListener('scroll', sync, { passive: true });
  requestAnimationFrame(sync);
  return h('div.rail-body', prev, track, next);
}

/**
 * The button under every long list: adds the next page below what's there. `add(items, page)` draws the new ones, and
 * the address keeps the page number (without a new Back step), so returning here finds the same list. With `endless` it
 * presses itself a few screens before you get to it, and only waits for a tap after an error.
 */
export function showMore({ page, totalPages, load, add, hrefFor, label = () => 'Show more', endless = false }) {
  if (page >= totalPages) return null;
  const button = h('button.btn-ghost', { type: 'button', onclick: async () => {
    const here = location.hash;
    button.disabled = true;
    button.replaceChildren(spinner(), 'Loading');
    if (near) near.disconnect();
    try {
      const { items } = await load(page + 1);
      if (!button.isConnected || location.hash !== here) return; // they've moved on to another page, or it's on its way
      add(items, ++page);
      history.replaceState(history.state, '', hrefFor(page));
      if (page >= totalPages) { nav.remove(); return; }
      button.textContent = label(page);
      if (near) near.observe(nav); // says at once whether that filled the space
    } catch {
      button.textContent = 'Couldn’t load more. Try again';
    }
    button.disabled = false;
  } }, label(page));
  const nav = h(endless ? 'div.pager.endless' : 'div.pager', button);
  const near = endless && 'IntersectionObserver' in window && new IntersectionObserver((seen) => { if (seen.at(-1).isIntersecting) button.click(); }, { rootMargin: '1500px 0px' });
  if (near) near.observe(nav);
  return nav;
}

export function shelf(title, items, moreHref) {
  if (!items.length) return document.createDocumentFragment(); // empty shelves are just noise
  const track = h('div.rail-track', items.slice(0, 20).map((m) => card(m)));
  return h('section.shelf.rail',
    h('header.shelf-head', h('h2', title), moreHref && h('a.more', { href: moreHref }, 'View all', icon('chevron'))),
    sideways(title, track));
}

/** Opened with a tap, a fold slides open. One that's drawn open just is. */
export const byHand = (e) => e.currentTarget.parentElement.classList.add('moved');

const openFolds = new Set();
/** A part of a page that stays closed until it's wanted. Once opened it stays open while you're in the app. */
export function fold(id, title, ...body) {
  return h('details.fold', { id, open: openFolds.has(id), ontoggle: (e) => { if (e.target.isConnected) openFolds[e.target.open ? 'add' : 'delete'](id); } },
    h('summary', { onclick: byHand }, h('h2', title), icon('chevron')), h('div.fold-body', body));
}

/** Three small posters that rise in turn. */
const spinner = () => h('span.spinner', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
export function loading() {
  return h('div.loading', { role: 'status' }, spinner(), h('span.sr-only', 'Loading'));
}
export const nameOutline = () => h('div.name-outline');
/** Under a film or a person whose head is already up: where the rows will be. */
export const restOutline = () => h('div.rest-outline', nameOutline(), outline('rail'));
/** Lines of text on their way: `cls` says which part of the page they stand for. */
export const textOutline = (cls, lines = 1) => h(`div.text-outline.${cls}`, { 'aria-hidden': 'true' }, Array.from({ length: lines }, () => h('div')));
/** A film's or a person's page when all we have is its address. */
export const headOutline = () => h('section.film-head', { 'aria-hidden': 'true' }, h('div.film-art', h('div.poster.asking')),
  h('div.film-copy', nameOutline(), textOutline('o-facts', 2), textOutline('o-button'), textOutline('o-story', 3)));
export const filmOutline = () => h('div.page.film', headOutline(), restOutline());
/** For a page or a row of posters: their outlines, so what arrives takes its place instead of pushing things around. */
export function outline(kind = 'grid') {
  const art = Array.from({ length: kind === 'rail' ? 8 : 15 }, () => h('div.poster'));
  const box = kind === 'rail' ? h('section.shelf.rail', h('div.rail-body', h('div.rail-track', art))) : h('div.grid', art);
  return h('div.outline', { role: 'status' }, h('span.sr-only', 'Loading'), box);
}

/** Every page or list with nothing to show looks the same: one sentence, then what to do next. */
export function emptyState(text, ...actions) {
  const buttons = actions.flat().filter(Boolean);
  return h('div.empty-state', h('p', text), buttons.length ? h('div.row', buttons) : null);
}

/** A page that couldn't be shown: what happened, and the way on. Our own errors say it themselves; the browser's wouldn't mean a thing to anyone. */
export function errorBox(err) {
  const ours = err?.constructor === Error, text = ours ? err.message : 'Something went wrong on this page. Your library is safe.';
  return h('div.error-box', { role: 'alert' }, h('header.page-head', h('h1', 'Couldn’t load this')),
    emptyState(text,
      (err?.unreachable || !ours) && h('button.btn', { type: 'button', onclick: () => window.dispatchEvent(new Event('kinora:retry')) }, 'Try again'),
      /Settings/.test(text) ? h('a.btn-ghost', { href: '#/settings' }, 'Settings') : !err?.unreachable && h('a.btn-ghost', { href: '#/search' }, 'Search Kinora')));
}

/** Library and Stats before anything is saved: what the page will hold, and the ways to fill it. */
export const emptyLibrary = (text) => emptyState(text,
  h('a.btn', { href: '#/start' }, 'Add films you’ve seen'),
  h('a.btn-ghost', { href: '#/settings?at=import' }, 'Import from Letterboxd or IMDb'));

// ---------- toast ----------

export function toast(msg, { action, onAction, about = '', stay = action ? 6000 : 2600 } = {}) { // long enough to reach the button
  let host = document.querySelector('.toasts');
  if (!host) document.body.append((host = h('div.toasts', { role: 'status', 'aria-live': 'polite' })));
  if (about) [...host.children].find((x) => x.dataset.about === about)?.remove(); // one Undo per title: the latest
  const t = h('div.toast', { dataset: { about } }, msg, action && h('button.toast-action', { type: 'button', onclick: () => { t.remove(); onAction(); } }, action));
  host.append(t);
  while (host.children.length > 2) host.firstChild.remove();
  setTimeout(() => t.classList.add('out'), stay);
  setTimeout(() => t.remove(), stay + 400);
}

/** Every one-tap change to a title goes through here: make it, say what happened, and offer to take it back. */
export function change(media, make, message) {
  const undo = undoable(media.id, make);
  if (inApp) tick();
  justChanged(media.id);
  toast(message, { action: 'Undo', onAction: undo, about: media.id });
}

/** Which bar of the score chart a score belongs to, counted from 1 (tens on the 100-point scale). */
export function scoreBucket(score100) {
  const v = toDisplayScore(score100);
  return Math.max(1, Math.ceil(getSettings().scoreFormat === 'point100' ? v / 10 : v));
}

// ---------- dialogs ----------

/**
 * Every dialog: a heading (or `head`), a close button, and the same ways out: the button, a tap beside it, Escape, and
 * Back or a link, which would otherwise leave it lying over the next page. `onDismiss` hears of all of those, but not of
 * the returned function, which the dialog's own buttons call. Returns what closes it.
 */
export function openDialog({ label, head, cls = '', onDismiss }, ...body) {
  const dlg = h(`dialog.modal${cls}`, { 'aria-label': label });
  const close = () => { window.removeEventListener('hashchange', dismiss); dlg.close(); shade(); leave(dlg); };
  // Closed, a dialog no longer dims the page, so this does while it slides away.
  const shade = () => { if (calm()) return; const el = h('div.modal-shade'); document.body.append(el); leave(el); };
  const dismiss = () => { close(); onDismiss?.(); };
  dlg.append(h('header.modal-head', head || h('h2', label), h('button.icon-btn', { type: 'button', 'aria-label': 'Close', onclick: dismiss }, icon('x'))), ...body.flat().filter(Boolean));
  let pressed = null; // selecting text that ends outside the dialog isn't a tap beside it
  dlg.addEventListener('pointerdown', (e) => { pressed = e.target; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg && pressed === dlg) dismiss(); });
  dlg.addEventListener('cancel', (e) => { if (e.target === dlg) { e.preventDefault(); dismiss(); } }); // a file field inside has a cancel of its own
  window.addEventListener('hashchange', dismiss);
  pullToClose(dlg, dismiss);
  document.body.append(dlg);
  dlg.showModal();
  return close;
}

// ---------- entry editor ----------

// MyAnimeList-style score labels, shown in the user's score format.
const SCORE_WORDS = { 10: 'Masterpiece', 9: 'Great', 8: 'Very good', 7: 'Good', 6: 'Fine', 5: 'Average', 4: 'Bad', 3: 'Very bad', 2: 'Horrible', 1: 'Appalling' };

/**
 * The rating control, the same everywhere: every score is on screen and one tap sets it. Numbers for the 10-point
 * scales (with a ½ key when decimals are on), stars for 5 stars, a slider for 100 points. onChange gets 0–100.
 */
export function ratingScale(value100, onChange, { label = 'Your rating' } = {}) {
  const fmt = getSettings().scoreFormat;
  const f = SCORE_FORMATS[fmt];
  const stars = fmt === 'star5';
  let value = value100 ? toDisplayScore(value100, fmt) : 0;
  const set = (v) => { if (v === value) return; value = v; paint(); onChange(v ? fromDisplayScore(v, fmt) : 0); };

  const word = h('span.rate-word', { 'aria-live': 'polite' });
  const clear = h('button.rate-clear', { type: 'button', onclick: () => set(0) }, 'Clear');
  let cells = [], half = null, slider = null;
  if (fmt === 'point100') {
    slider = h('input.rate-slider', { type: 'range', min: 0, max: 100, step: 1, 'aria-label': label,
      oninput: () => { word.textContent = slider.value; }, onchange: () => set(Number(slider.value)) });
  } else {
    cells = Array.from({ length: f.max }, (_, i) => h(`button.rate-cell${stars ? '.star' : ''}`, {
      type: 'button', dataset: { focusKey: `rate-${i + 1}` }, 'aria-label': `${i + 1} out of ${f.max}`, onclick: () => set(i + 1),
    }, stars ? icon('star') : String(i + 1)));
    if (fmt === 'point10d') half = h('button.rate-half', { type: 'button', dataset: { focusKey: 'rate-half' }, 'aria-label': 'Add half a point', onclick: () => set(Number.isInteger(value) ? value + 0.5 : value - 0.5) }, '+½');
  }
  function paint() {
    const whole = Math.floor(value);
    cells.forEach((c, i) => { c.classList.toggle('on', i < whole); c.classList.toggle('current', i + 1 === whole); c.setAttribute('aria-pressed', String(i + 1 === whole)); });
    if (half) { half.disabled = !value || value >= f.max; half.classList.toggle('current', !Number.isInteger(value)); half.setAttribute('aria-pressed', String(!Number.isInteger(value))); }
    if (slider) slider.value = value;
    word.textContent = !value ? '' : stars ? `${value} of 5` : fmt === 'point100' ? String(value)
      : `${fmt === 'point10d' ? value.toFixed(1) : value}${SCORE_WORDS[value] ? ` · ${SCORE_WORDS[value]}` : ''}`;
    word.classList.toggle('set', value > 0);
    clear.hidden = !value;
  }
  paint();
  return h('div.rate', { role: 'group', 'aria-label': label },
    h('div.rate-head', h('span.rate-label', label), word, clear),
    slider || h(`div.rate-cells${stars ? '.stars' : ''}`, cells, half));
}

/** The full editor (status, score, progress, dates, rewatches, notes). Used inline and in a dialog. */
export function entryEditor(media, { onDone, draft: kept } = {}) {
  const existing = getEntry(media.id);
  const draft = kept || (existing
    ? { ...existing }
    : { status: media.type === 'tv' ? 'watching' : 'completed', score: 0, progress: 0, rewatches: 0, startedAt: '', finishedAt: '', notes: '', favorite: false });
  const total = media.type === 'tv' ? media.episodes : 0;

  const isTv = media.type === 'tv';
  const statusSel = h('select', { onchange: () => setStatus(statusSel.value) },
    STATUS_ORDER.filter((s) => isTv || s !== 'paused' || draft.status === s).map((s) => h('option', { value: s, selected: draft.status === s }, statusLabel(s, media.type))));

  const progressInput = h('input', { type: 'number', min: 0, max: total || undefined, value: draft.progress || 0, oninput: () => { draft.progress = Number(progressInput.value) || 0; } });
  const field = (label, control, cls = '') => h(`label.field${cls}`, h('span.field-label', label), control);
  const dateInput = (key) => h('input', { type: 'date', value: draft[key] || '', oninput: (e) => { draft[key] = e.target.value; } });
  const started = field(!isTv && draft.rewatches ? 'First watched' : 'Started', dateInput('startedAt'));
  const finished = field(isTv ? 'Finished' : 'Watched on', dateInput('finishedAt'));
  const again = field(isTv ? 'Rewatches' : 'Times rewatched', h('input', { type: 'number', min: 0, value: draft.rewatches || 0, oninput: (e) => { draft.rewatches = Number(e.target.value) || 0; } }));
  /** Only the fields this status needs, and any that already hold something: a planned film has no dates to fill in. */
  function setStatus(status) {
    draft.status = statusSel.value = status;
    const done = status === 'completed', date = finished.querySelector('input');
    if (done && !draft.finishedAt && existing?.status !== 'completed') date.value = draft.finishedAt = today();
    else if (!done && !existing?.finishedAt) date.value = draft.finishedAt = '';
    started.hidden = !(status === 'watching' || status === 'paused' || (isTv && status !== 'planning') || (draft.startedAt && draft.startedAt !== draft.finishedAt));
    finished.hidden = !(done || draft.finishedAt);
    again.hidden = !(done || draft.rewatches);
  }

  const fav = h(`button.fav${draft.favorite ? '.on' : ''}`, {
    type: 'button', 'aria-pressed': String(draft.favorite), title: 'Favorite',
    onclick: () => { draft.favorite = !draft.favorite; fav.classList.toggle('on', draft.favorite); fav.setAttribute('aria-pressed', String(draft.favorite)); },
  }, icon('heart'), 'Favorite');

  const form = h('form.editor', {
    onsubmit: (e) => {
      e.preventDefault();
      saveEntry(media, draft);
      toast(existing ? 'Saved' : `Added “${media.title}”`);
      onDone?.();
    },
  },
    // As on the title page: a rating for a film you'd only planned means you've seen it.
    ratingScale(draft.score, (v) => { draft.score = v; if (v && !isTv && draft.status === 'planning') setStatus('completed'); }),
    h('div.editor-grid',
      field('Status', statusSel),
      isTv && field('Episodes', h('div.progress-wrap', progressInput, h('span.score-max', total ? `/ ${total}` : ''),
        h('button.btn-ghost.small', { type: 'button', onclick: () => { progressInput.value = Math.min(total || Infinity, Number(progressInput.value || 0) + 1); draft.progress = Number(progressInput.value); } }, '+1'))),
      started, finished, again,
      field('Notes', h('textarea', { rows: 3, value: draft.notes || '', placeholder: 'Private notes', oninput: (e) => { draft.notes = e.target.value; } }), '.wide'),
    ),
    h('div.editor-actions',
      fav,
      h('span.spacer'),
      existing && h('button.btn-ghost.danger', { type: 'button', onclick: () => { onDone?.(); remove(media); } }, 'Remove'),
      h('button.btn', { type: 'submit' }, existing ? 'Save' : 'Add to library')));
  setStatus(draft.status);
  const untouched = JSON.stringify(draft);
  form.unsaved = () => (kept || JSON.stringify(draft) !== untouched ? draft : null);
  return form;
}

/** What a sheet about a film opens with, the same on all of them: its poster, name, year and length. The sheet wears its color. */
const about = (media) => [poster(media, 'xs'), h('div.about', h('h2', media.title), h('div.muted.small', metaLine(media)))];

export function openEditor(media, draft) {
  const editor = entryEditor(media, { draft, onDone: () => close() });
  const close = openDialog({ label: `Edit ${media.title}`, head: about(media), onDismiss: () => {
    // Closed with a note half written: nothing is saved unasked, and nothing is lost to a stray tap either.
    const unsaved = editor.unsaved();
    if (unsaved) toast('Your changes weren’t saved', { action: 'Keep editing', onAction: () => openEditor(media, unsaved), about: media.id, stay: 10000 });
  } }, editor);
}

/** For someone who's caught up: "S2 E8 is out Dec 27", when the catalog knows. */
const nextOut = (media) => {
  const day = nextEpisodeOn(media);
  if (!day) return '';
  const name = episodeName(media, episodesOut(media) + 1);
  return `${name[0].toUpperCase()}${name.slice(1)} is out ${new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: day.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric', timeZone: 'UTC' })}`;
};
/** How far into a show: "12 of 73 episodes". */
export const episodesSeen = (e) => (caughtUp(e) ? nextOut(e.media) || `Caught up, ${episodesOut(e.media)} episodes` : e.media.episodes ? `${e.progress} of ${episodesOut(e.media)} episodes` : `${e.progress} episodes watched`);

/** "S2 E4" for the 11th episode, as streaming services put it. Without the seasons' lengths, or with one season, "episode 11". */
export const episodeName = (media, n) => {
  const at = episodeAt(media, n);
  return at && media.seasons !== 1 ? `S${at.s} E${at.e}` : `episode ${n}`;
};
/** What the last episode there is makes of a show: finished, or caught up while more is coming. */
export const allSeen = (media) => (goesOn(media) ? 'caught up' : statusLabel('completed', 'tv'));
/** The same for a screen reader, which would spell the letters. */
const episodeSaid = (media, n) => episodeName(media, n).replace(/^S(\d+) E(\d+)$/, 'season $1 episode $2');

/** Marks the next episode watched, and says which one that is. */
export function plusOne(entry, cls = 'btn') {
  const next = Math.min(entry.progress + 1, episodesOut(entry.media) || Infinity);
  return h(`button.${cls}`, {
    type: 'button', title: `Mark ${episodeName(entry.media, next)} watched`, 'aria-label': `Mark ${episodeSaid(entry.media, next)} of ${entry.media.title} watched`,
    onclick: (e) => { e.preventDefault(); e.stopPropagation();
      const episodes = episodesOut(entry.media), n = entry.progress + 1;
      if (episodes && n > episodes) return;
      change(entry.media, () => bumpProgress(entry.id, 1), `${entry.media.title}: ${n === episodes ? allSeen(entry.media) : episodeName(entry.media, n)}`);
    },
  }, icon('check'), `Watched ${episodeName(entry.media, next)}`);
}

export { formatScore, statusLabel };

/** Removing a title also takes its rating, dates and notes, so it can always be undone. */
function remove(media) {
  change(media, () => removeEntry(media.id), `Removed “${media.title}”`);
}

// ---------- status picker & quick rating ----------

const STATUS_SYMBOLS = { watching: 'play', planning: 'bookmark', completed: 'checkmark.circle', paused: 'pause', dropped: 'xmark' };
let openPicker = null;
/** Small floating menu of list statuses, anchored to a button. Works for cards and title pages alike. */
export function statusPicker(media, anchor, { onDone, onShare } = {}) {
  openPicker?.remove();
  const entry = getEntry(media.id);
  const choose = (status) => {
    if (status === 'completed' && entry?.status !== 'completed') { markWatched(media); return; }
    if (status === entry?.status) return;
    change(media, () => saveEntry(media, { status }), `${media.title}: ${statusLabel(status, media.type)}`);
  };
  if (inApp) {
    systemMenu(media.title, [
      STATUS_ORDER.filter((s) => media.type === 'tv' || s !== 'paused').map((s) => ({ label: statusLabel(s, media.type), symbol: STATUS_SYMBOLS[s], on: entry?.status === s, act: () => choose(s) })),
      [
        { label: entry?.favorite ? 'Remove from favorites' : 'Add to favorites', symbol: entry?.favorite ? 'heart.slash' : 'heart', act: () => { const on = !entry?.favorite; change(media, () => saveEntry(media, { favorite: on }), on ? 'Added to favorites' : 'Removed from favorites'); } },
        entry?.status === 'completed' && media.type === 'movie' && { label: 'Watched it again', symbol: 'arrow.counterclockwise', act: () => watchedAgain(media) },
        { label: 'Rating, dates & notes…', symbol: 'square.and.pencil', act: () => openEditor(media) },
        onShare && { label: 'Share', symbol: 'square.and.arrow.up', act: onShare },
      ].filter(Boolean),
      entry ? [{ label: 'Remove from library', symbol: 'trash', danger: true, act: () => remove(media) }] : [],
    ].filter((group) => group.length), anchor).catch(() => {}).then(() => onDone?.());
    return;
  }
  const menu = h('div.picker', { role: 'menu', 'aria-label': `List status for ${media.title}` },
    h('div.picker-title', entry ? 'Move to' : 'Add to'),
    STATUS_ORDER.filter((s) => media.type === 'tv' || s !== 'paused').map((s) => h(`button.picker-item${entry?.status === s ? '.on' : ''}`, {
      type: 'button', role: 'menuitemradio', 'aria-checked': String(entry?.status === s),
      onclick: (e) => { e.preventDefault(); e.stopPropagation(); close(); choose(s); },
    }, statusLabel(s, media.type), entry?.status === s ? icon('check') : null)),
    h('hr'),
    h('button.picker-item.plain', { type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(Boolean(entry?.favorite)), onclick: (e) => { e.preventDefault(); e.stopPropagation(); close(); const on = !entry?.favorite; change(media, () => saveEntry(media, { favorite: on }), on ? 'Added to favorites' : 'Removed from favorites'); } }, icon('heart'), entry?.favorite ? 'Remove from favorites' : 'Add to favorites'),
    entry?.status === 'completed' && media.type === 'movie' && h('button.picker-item.plain', { type: 'button', role: 'menuitem', onclick: (e) => { e.preventDefault(); e.stopPropagation(); close(); watchedAgain(media); } }, icon('check'), 'Watched it again'),
    h('button.picker-item.plain', { type: 'button', role: 'menuitem', onclick: (e) => { e.preventDefault(); e.stopPropagation(); close(); openEditor(media); } }, icon('edit'), 'Rating, dates & notes…'),
    onShare && h('button.picker-item.plain', { type: 'button', role: 'menuitem', onclick: (e) => { e.preventDefault(); e.stopPropagation(); close(); onShare(); } }, icon('share'), 'Share'),
    entry && h('button.picker-item.plain.danger', { type: 'button', role: 'menuitem', onclick: (e) => { e.preventDefault(); e.stopPropagation(); close(); remove(media); } }, 'Remove from library'));
  // Phones get a bottom sheet with a backdrop; larger screens a small menu under the button.
  const sheet = matchMedia('(max-width: 720px)').matches;
  const backdrop = sheet ? h('div.sheet-backdrop', { onclick: () => close() }) : null;
  function close() {
    leave(menu); leave(backdrop); openPicker = null; document.body.classList.remove('picker-open');
    document.removeEventListener('click', outside, true); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', close, true); window.removeEventListener('hashchange', close);
    onDone?.();
  }
  const outside = (e) => { if (!menu.contains(e.target) && !anchor.contains(e.target)) close(); };
  // The keys of any menu: arrows, Home and End move along it, Escape and Tab leave it for the button it came from.
  const esc = (e) => {
    const items = [...menu.querySelectorAll('.picker-item')], at = items.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); items.at(to % items.length).focus(); }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); anchor.focus({ preventScroll: true }); }
  };
  if (sheet) {
    menu.classList.add('sheet');
    document.querySelector('.toasts')?.replaceChildren(); // they'd cover its buttons
    menu.prepend(h('div.modal-head', { 'aria-hidden': 'true' }, about(media))); // the menu's own label says it
    document.body.append(backdrop, menu);
    pullToClose(menu, close);
  } else {
    // Fixed to the viewport, measured off-screen first, so opening it never scrolls or shifts the page.
    Object.assign(menu.style, { position: 'fixed', left: '-9999px', top: '0px' });
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth, hgt = menu.offsetHeight;
    const left = Math.min(window.innerWidth - w - 8, Math.max(8, r.right - w));
    const top = r.bottom + 6 + hgt > window.innerHeight ? Math.max(8, r.top - hgt - 6) : r.bottom + 6;
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px`, transformOrigin: `${r.right - left}px ${top < r.top ? '100%' : '0'}` }); // it opens out of its button
  }
  document.body.classList.add('picker-open');
  window.addEventListener('hashchange', close); // Back, or a link elsewhere, leaves the menu's page
  setTimeout(() => { document.addEventListener('click', outside, true); document.addEventListener('keydown', esc); if (!sheet) window.addEventListener('scroll', close, true); });
  menu.querySelector('.picker-item')?.focus({ preventScroll: true });
  openPicker = menu;
}

/** On a search result: add the film to a list, or change the one it's on. A tick means seen, as on posters; a bookmark, on another list. Everywhere else a film is just its poster. */
export function addButton(media, { onAdd } = {}) {
  const entry = getEntry(media.id);
  return h(`button.icon-btn.add${entry ? '.added' : ''}${isFresh(media.id) ? '.fresh' : ''}`, { type: 'button', 'aria-haspopup': 'menu', 'aria-label': entry ? `${media.title}: ${statusLabel(entry.status, media.type)}. Change it` : `Add ${media.title}`,
    onclick: (e) => { onAdd?.(); statusPicker(media, e.currentTarget); } }, icon(!entry ? 'plus' : entry.status === 'completed' ? 'check' : 'bookmark'));
}

// ---------- one-tap watched & rating ----------

/** Rating a film you hadn't logged, or had only planned, means you've seen it. */
export function rate(media, score) {
  const status = getEntry(media.id)?.status;
  const nowWatched = score && media.type === 'movie' && (!status || status === 'planning');
  change(media, () => saveEntry(media, { score, ...(nowWatched ? { status: 'completed' } : {}) }),
    score ? `Rated ${formatScore(score)}${nowWatched ? ' and marked as watched' : ''}` : 'Rating cleared');
}

/** Mark as watched, then offer the rating while it's fresh. */
export function markWatched(media) {
  const restore = undoable(media.id, () => saveEntry(media, { status: 'completed' }));
  if (inApp) tick();
  justChanged(media.id);
  const entry = getEntry(media.id);
  const undo = () => { restore(); toast('Undone'); };
  const done = `${media.title}: ${statusLabel('completed', media.type)}`;
  if (entry.score) toast(done, { action: 'Undo', onAction: undo, about: media.id });
  else ratePrompt(media, { undo });
}

/** Another viewing: count it and move the date to today. */
function watchedAgain(media) {
  const rewatches = (getEntry(media.id).rewatches || 0) + 1;
  change(media, () => saveEntry(media, { rewatches, finishedAt: today() }), `Seen ${rewatches + 1} times`);
}

let closePrompt = null;
/** A small card at the bottom of the screen: when you watched it and how it was, or carry on. It never blocks the page. */
export function ratePrompt(media, { undo } = {}) {
  closePrompt?.();
  document.querySelector('.toasts')?.replaceChildren(); // they'd sit on top of the card
  const isTv = media.type === 'tv';
  const first = getEntry(media.id)?.status === 'completed' ? getEntry(media.id).finishedAt : '';
  const setDate = (finishedAt) => { if (getEntry(media.id) && getEntry(media.id).finishedAt !== finishedAt) saveEntry(media, { finishedAt }); };
  const el = h('section.rate-prompt', { 'aria-label': `Rate ${media.title}` },
    h('header.rp-head', poster(media, 'xs'),
      h('div.rp-copy', undo && h('div.rp-done', icon('check'), 'Marked as ', statusLabel('completed', media.type).toLowerCase()), h('div.rp-title', media.title)),
      h('button.icon-btn', { type: 'button', 'aria-label': 'Close', onclick: () => close() }, icon('x'))),
    first && h('label.rp-date', isTv ? 'Finished on' : 'Watched on', h('input', { type: 'date', value: first, max: today(), onchange: (e) => {
      if (!e.target.value) e.target.value = first; // cleared: back to the day it had
      setDate(e.target.value);
    } })),
    ratingScale(getEntry(media.id)?.score || 0, (v) => { close(); rate(media, v); }, { label: 'How was it?' }),
    undo && h('div.rp-actions',
      h('button.rp-undo', { type: 'button', onclick: () => { close(); openEditor(media); } }, 'Add a note'),
      h('button.rp-undo', { type: 'button', onclick: () => { close(); setDate(first); undo(); } }, 'Undo')));
  const esc = (e) => { if (e.key === 'Escape') close(); };
  // Opened from the keyboard, it takes the focus, and gives it back to the page when it's done.
  const byKey = document.activeElement?.matches(':focus-visible');
  function close() {
    if (el.contains(document.activeElement)) document.getElementById('main')?.querySelector('.entry-bar button')?.focus({ preventScroll: true });
    leave(el); closePrompt = null; document.removeEventListener('keydown', esc); window.removeEventListener('hashchange', close);
  }
  document.addEventListener('keydown', esc);
  window.addEventListener('hashchange', close);
  document.body.append(el);
  if (byKey) el.querySelector('.rate-cell.current, .rate-cell, .rate-slider')?.focus({ preventScroll: true });
  closePrompt = close;
}

// ---------- people ----------

const drawnPeople = new Map();
export const personBefore = (id) => drawnPeople.get(id);

const JOB = { Acting: 'Actor', Voice: 'Voice actor', Directing: 'Director', Creating: 'Creator', Writing: 'Writer', Production: 'Producer', Music: 'Composer', Camera: 'Cinematographer', Editing: 'Editor' };
/** What someone of a department is called: a director, not "Directing". */
export const jobName = (department) => JOB[department] || department || '';

/** A picture's page at Wikimedia, which has its author and license. The same as picture_credit() in web/api/open.php. */
export function picturePage(url) {
  const [, wiki, file] = /^https:\/\/upload\.wikimedia\.org\/wikipedia\/(\w+)\/(?:thumb\/)?\w\/\w\w\/([^/?]+)/.exec(url || '') || [];
  return file ? `https://${wiki === 'commons' ? 'commons.wikimedia' : `${wiki}.wikipedia`}.org/wiki/File:${file}` : '';
}
/** Where a picture comes from, for a page's Details. Empty without a picture. */
export function pictureCredit(url, credit) {
  const text = url ? credit || (/^https:\/\/static\.tvmaze\.com\//.test(url) ? 'Via TVmaze' : '') : '', page = picturePage(url);
  return page ? h('a', { href: page, target: '_blank', rel: 'noopener' }, text || 'Via Wikimedia') : text;
}

/** Person tile: portrait photo (or initials), name, and what they're known for. */
export function personCard(p, sub) {
  if (p.id) drawnPeople.set(p.id, p);
  const initials = p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
  const face = h('div.person-face', h('span', initials));
  if (p.photo) {
    const img = h('img.loading', { alt: '', decoding: 'async' });
    img.addEventListener('load', () => { img.classList.remove('loading'); face.classList.remove('asking'); });
    face.append(img);
    loadNearby(img, p.photo);
    if (img.src && img.complete) img.classList.remove('loading');
    onImageFail(img, () => { face.classList.remove('asking'); img.remove(); });
  }
  return h(p.id ? 'a.person-card' : 'div.person-card', p.id ? { href: `#/person/${p.id}` } : null, face,
    h('div.person-name', p.name),
    h('div.person-sub', sub ?? [jobName(p.department), p.credits ? `${p.credits} ${p.credits === 1 ? 'credit' : 'credits'}` : ''].filter(Boolean).join(' ⋅ ')));
}
