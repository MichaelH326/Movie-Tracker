// Your year in film: a few cards to swipe through, and one picture of it to share. Everything comes from the library on
// this device; nothing is sent anywhere.
import { inApp, shareFile } from '../native.js';
import { calm } from '../motion.js';
import { getEntries, statusLabel } from '../store.js';
import { h, icon, poster, titleHref, runtime, toast, emptyState } from '../ui.js';
import { minutesWatched } from './stats.js';

const LEAST = 3; // fewer films don't make a year
const inYear = (year) => getEntries({ type: 'movie' }).filter((e) => e.status === 'completed' && e.finishedAt?.startsWith(`${year}-`));
/** The years with enough in them, the latest first. */
export function yearsWatched() {
  const n = {};
  for (const e of getEntries({ type: 'movie' })) if (e.status === 'completed' && e.finishedAt) n[e.finishedAt.slice(0, 4)] = (n[e.finishedAt.slice(0, 4)] || 0) + 1;
  return Object.keys(n).filter((y) => n[y] >= LEAST).sort().reverse();
}
/** The year to look back on from Search: this one in December, the last one in January. */
export function yearToLookBack(now = new Date()) {
  const year = String(now.getMonth() === 11 ? now.getFullYear() : now.getMonth() === 0 ? now.getFullYear() - 1 : '');
  return yearsWatched().includes(year) ? year : '';
}

const films = (n) => `${n} ${n === 1 ? 'film' : 'films'}`;
/** The most frequent of some keys: [key, entries], or null. */
function most(entries, keysOf) {
  const by = new Map();
  for (const e of entries) for (const k of keysOf(e)) by.set(k, [...(by.get(k) || []), e]);
  return [...by].sort((a, b) => b[1].length - a[1].length || score(b[1]) - score(a[1]) || (a[0] < b[0] ? -1 : 1))[0] || null;
}
const score = (list) => list.reduce((n, e) => n + (e.score || 0), 0);

export function summary(year) {
  const all = inYear(year).sort((a, b) => a.finishedAt.localeCompare(b.finishedAt) || a.updatedAt - b.updatedAt);
  const favorites = all.filter((e) => e.score || e.favorite).sort((a, b) => b.score - a.score || b.favorite - a.favorite).slice(0, 3);
  const withPoster = [...favorites, ...all.filter((e) => !favorites.includes(e))].filter((e) => e.media.poster);
  const timed = all.filter((e) => e.media.runtime), dated = all.filter((e) => e.media.year);
  const director = most(all, (e) => (e.media.director || '').split(', ').filter(Boolean));
  return {
    year, all, favorites, wall: withPoster,
    hours: Math.round(all.reduce((n, e) => n + minutesWatched({ ...e, rewatches: 0 }), 0) / 60),
    genre: most(all, (e) => e.media.genres || []),
    director: director?.[1].length > 1 ? director : null,
    month: most(all, (e) => [e.finishedAt.slice(5, 7)]),
    longest: timed.reduce((a, e) => (!a || e.media.runtime > a.media.runtime ? e : a), null),
    oldest: dated.reduce((a, e) => (!a || e.media.year < a.media.year ? e : a), null),
  };
}
const monthName = (year, mm) => new Date(Date.UTC(year, mm - 1, 1)).toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' });

export default async function yearView({ params: [year] }) {
  const years = yearsWatched();
  const s = summary(year);
  const pick = years.length > 1 && h('select.quiet', { 'aria-label': 'Year', onchange: (e) => { location.replace(`#/year/${e.target.value}`); } }, [...new Set([year, ...years])].sort().reverse().map((y) => h('option', { value: y, selected: y === year }, y)));
  const head = h('header.page-head', h('h1', `Your ${year}`), pick);
  if (s.all.length < LEAST) return h('div.page', head, emptyState(`Mark at least ${LEAST} films as ${statusLabel('completed', 'movie').toLowerCase()} in ${year}, and your year appears here.`, h('a.btn-ghost', { href: '#/list?status=completed' }, 'Your watched films')));

  const row = (list) => h('div.y-row', list.slice(0, 3).map((e) => h('a', { href: titleHref(e.media), 'aria-label': e.media.title }, poster(e.media))));
  const slide = (label, big, small, ...rest) => h('section.y-card', h('p.y-label', label), h('h2.y-big', big), small && h('p.y-small', small), ...rest);
  const [genre, inGenre] = s.genre || [], [mm, inMonth] = s.month;
  const cards = [
    slide(`In ${year} you watched`, films(s.all.length), `That’s about ${s.hours} ${s.hours === 1 ? 'hour' : 'hours'}.`, h('div.y-wall', s.wall.slice(0, 6).map((e) => poster(e.media)))),
    s.favorites.length > 0 && slide('Your favorite', s.favorites[0].media.title, s.favorites.length > 1 && `Then ${s.favorites.slice(1).map((e) => e.media.title).join(' and ')}.`, row(s.favorites)),
    genre && slide('You kept coming back to', genre, `${inGenre.length} of your ${films(s.all.length)}.`, row(inGenre.filter((e) => e.media.poster))),
    s.director && slide('Your director', s.director[0], `You watched ${films(s.director[1].length)} of theirs.`, row(s.director[1])),
    slide('Your busiest month', monthName(year, mm), `${inMonth.length} of your ${films(s.all.length)}.`, row(inMonth.filter((e) => e.media.poster))),
    s.longest && s.oldest && s.longest !== s.oldest && slide('The longest', s.longest.media.title, `${runtime(s.longest.media.runtime)}. The oldest was ${s.oldest.media.title}, from ${s.oldest.media.year}.`, row([s.longest, s.oldest])),
  ].filter(Boolean);

  const track = h('div.y-track.rail-track', { tabIndex: 0, 'aria-label': `Your ${year} in film` }, cards);
  const dots = h('div.y-dots', { 'aria-hidden': 'true' }, cards.map(() => h('span')));
  const at = () => Math.round(track.scrollLeft / (track.scrollWidth / cards.length));
  const go = (d) => cards[Math.max(0, Math.min(cards.length - 1, at() + d))].scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
  const back = h('button.icon-btn.ring.next-arrow.back', { type: 'button', 'aria-label': 'Previous', onclick: () => go(-1) }, icon('chevron'));
  const ahead = h('button.icon-btn.ring.next-arrow.ahead', { type: 'button', 'aria-label': 'Next', onclick: () => go(1) }, icon('chevron'));
  const sync = () => { const i = at(); [...dots.children].forEach((d, n) => d.classList.toggle('on', n === i)); back.disabled = i <= 0; ahead.disabled = i >= cards.length - 1; };
  track.addEventListener('scroll', sync, { passive: true });
  requestAnimationFrame(sync);

  // The picture is made ahead of the tap: phones only open the share sheet right after one.
  let ready = null;
  const button = h('button.btn', { type: 'button', onclick: async () => {
    button.disabled = true;
    try { await sharePicture(await (ready ||= picture(s)), year); } catch { toast('The picture couldn’t be made. Try again in a moment.'); ready = null; }
    button.disabled = false;
  } }, 'Share my year');
  setTimeout(() => { if (button.isConnected) { ready ||= picture(s); ready.catch(() => { ready = null; }); } }, 600);

  return h('div.page.year', head, h('div.y-stage', back, track, ahead), dots, h('div.actions.y-actions', button));
}

async function sharePicture(blob, year) {
  if (inApp) { await shareFile(blob, `my-${year}-in-film.png`); return; }
  const file = new File([blob], `my-${year}-in-film.png`, { type: 'image/png' });
  if (matchMedia('(hover: none)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast('Picture saved to your downloads');
}

// ---------- the picture ----------

/** A poster the canvas may draw. The extra ?share keeps it apart from the copies pages show, which a canvas can't use. */
const load = (src) => new Promise((done) => {
  const img = new Image();
  const limit = setTimeout(() => done(null), 8000);
  img.crossOrigin = 'anonymous';
  img.onload = () => { clearTimeout(limit); done(img); };
  img.onerror = () => { clearTimeout(limit); done(null); };
  img.src = `${src}${src.includes('?') ? '&' : '?'}share`;
});

/** The year on one tall picture, the shape of a phone screen. */
export async function picture(s) {
  const W = 1080, H = 1920, M = 84, GAP = 24;
  const font = (px, weight = 600) => `${weight} ${px}px Archivo, "Helvetica Neue", Arial, sans-serif`;
  const [images] = await Promise.all([Promise.all(s.wall.slice(0, 9).map((e) => load(e.media.poster))), document.fonts?.load(font(80, 700)).catch(() => {})]);
  const found = images.filter(Boolean);
  const canvas = h('canvas', { width: W, height: H }), c = canvas.getContext('2d');
  c.fillStyle = '#0e0e10';
  c.fillRect(0, 0, W, H);
  c.textBaseline = 'alphabetic';
  const say = (text, x, y, px, { weight = 600, color = '#fff', width = W - 2 * M, align = 'left' } = {}) => {
    c.font = font(px, weight); c.fillStyle = color; c.textAlign = align;
    let t = text;
    while (c.measureText(t).width > width && t.length > 1) t = `${t.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    c.fillText(t, x, y);
  };
  say(`My ${s.year} in film`, M, 190, 46, { color: '#96969e' });
  say(films(s.all.length), M, 330, 136, { weight: 700 });
  say(`about ${s.hours} ${s.hours === 1 ? 'hour' : 'hours'}`, M, 400, 46, { color: '#c9c9ce' });
  // Six posters need two rows and nine need three; fewer than three leave their row short.
  const count = found.length >= 9 ? 9 : found.length >= 6 ? 6 : Math.min(3, found.length);
  const rows = Math.ceil(count / 3), tall = rows === 3 ? 330 : 420, wide = (tall * 2) / 3;
  const left = rows === 3 ? (W - (3 * wide + 2 * GAP)) / 2 : M;
  found.slice(0, count).forEach((img, i) => {
    const x = left + (i % 3) * (wide + GAP), y = 470 + Math.floor(i / 3) * (tall + GAP);
    const k = Math.max(wide / img.naturalWidth, tall / img.naturalHeight), sw = wide / k, sh = tall / k;
    c.save();
    c.beginPath(); c.roundRect(x, y, wide, tall, 16); c.clip();
    c.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, wide, tall);
    c.restore();
  });
  const facts = [
    s.favorites[0] && ['Favorite', s.favorites[0].media.title],
    s.genre && ['Genre', s.genre[0]],
    s.director && ['Director', s.director[0]],
    ['Busiest month', monthName(s.year, s.month[0])],
  ].filter(Boolean).slice(0, 4);
  let y = 1530;
  facts.forEach(([k, v], i) => {
    const x = i % 2 ? W / 2 + 12 : M, width = W / 2 - M - 12;
    if (i === 2) y += 150;
    say(k, x, y + 50, 34, { color: '#96969e', weight: 500, width });
    say(v, x, y + 104, 46, { width });
  });
  say('Kinora', M, H - 64, 38, { weight: 700, color: '#96969e' });
  return new Promise((done, fail) => { canvas.toBlob((b) => (b ? done(b) : fail(new Error('No picture'))), 'image/png'); });
}
