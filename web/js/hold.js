// Holding a finger on a film's poster opens its menu without leaving the page. A shortcut: the film's own page has the
// same menu behind its … button.
import { getEntry } from './store.js';
import { drawnBefore, statusPicker } from './ui.js';
import { shareLink, filmLink, shareable } from './share.js';

const HOLD = 450;    // ms, as phones do
const MOVED = 10;    // px: from here on it's a scroll

/** The film a link with a poster leads to, if it's one this device can show a menu for. */
function filmOf(link) {
  const id = link.hash.match(/^#\/title\/((?:movie|tv):[\w-]+)$/)?.[1];
  return id && link.querySelector('.poster') ? getEntry(id)?.media || drawnBefore(id) : null;
}

let timer = 0, from = null, held = false;
const letGo = () => { clearTimeout(timer); from = null; };

document.addEventListener('touchstart', (e) => {
  letGo();
  held = false;
  const link = e.touches.length === 1 && e.target.closest?.('#main a[href^="#/title/"]'), media = link && filmOf(link);
  if (!media) return;
  from = e.touches[0];
  timer = setTimeout(() => {
    held = true;
    navigator.vibrate?.(10); // a small tick, on phones that have it
    statusPicker(media, link, { onShare: shareable(media.id) && (() => shareLink(media.title, filmLink(media.id))) });
  }, HOLD);
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  const t = e.touches[0];
  if (from && Math.hypot(t.clientX - from.clientX, t.clientY - from.clientY) > MOVED) letGo();
}, { passive: true });
document.addEventListener('touchcancel', letGo);
document.addEventListener('scroll', letGo, { passive: true, capture: true });
// Lifting the finger isn't a tap on the film, or on the menu that came up under it.
document.addEventListener('touchend', (e) => { letGo(); if (held && e.cancelable) e.preventDefault(); held = false; }, { passive: false });
// Android's own menu for links, only when a finger asked for it: with a mouse it has "Open in new tab".
document.addEventListener('contextmenu', (e) => { if (held || from) e.preventDefault(); });
