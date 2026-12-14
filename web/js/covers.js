// Lazy, batched cover requests for titles that don't have an image yet. Cards render generated art at once;
// when one scrolls into view its cover link is requested (60 ms batches, 50 titles per request) and the image
// fades in over the art. With a Reeltrack server the links come from the catalog (the server looks a title up
// once and stores it); without one, a TMDB key in Settings lets the browser look them up.
import { coverSource, fetchCovers } from './api.js';

const known = new Map();   // id -> { poster, backdrop } | null
const waiters = new Map(); // id -> [callback]
let queue = new Map();     // id -> media
let timer = null;

function flush() {
  timer = null;
  const batch = [...queue.values()];
  queue = new Map();
  for (let i = 0; i < batch.length; i += 50) {
    const part = batch.slice(i, i + 50);
    fetchCovers(part.map(({ id, type, tmdbId, imdbId }) => ({ id, type, tmdbId, imdbId })))
      .catch(() => ({}))
      .then((res) => {
        for (const m of part) {
          const value = res[m.id] ?? null;
          known.set(m.id, value);
          for (const cb of waiters.get(m.id) || []) cb(value);
          waiters.delete(m.id);
        }
      });
  }
}

/** Calls back with { poster, backdrop } (or null) for a title that has no image of its own. */
export function requestCover(media, cb) {
  if (!coverSource() || !media?.id || (!media.tmdbId && !media.imdbId && !/^(movie:Q|tv:tvm)/.test(media.id))) return;
  if (known.has(media.id)) { cb(known.get(media.id)); return; }
  if (!waiters.has(media.id)) waiters.set(media.id, []);
  waiters.get(media.id).push(cb);
  queue.set(media.id, media);
  timer ||= setTimeout(flush, 60);
}

const observer = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    observer.unobserve(e.target);
    e.target._coverLoad?.();
  }
}, { rootMargin: '300px' }) : null;

/** Put the real cover over a generated poster once it's on screen. */
export function attachCover(wrap, media) {
  if (!coverSource()) return;
  wrap._coverLoad = () => requestCover(media, (c) => {
    if (!c?.poster) return;
    const img = new Image();
    img.className = 'live-cover';
    img.alt = '';
    img.decoding = 'async';
    img.onload = () => wrap.classList.add('cover-loaded');
    img.onerror = () => img.remove();
    img.src = c.poster;
    wrap.append(img);
  });
  if (observer) observer.observe(wrap);
  else wrap._coverLoad();
}
