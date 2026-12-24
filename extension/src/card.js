// The card over a page. It lives in a frame of its own, so the page can't read it or restyle it, and what's typed here
// doesn't press the player's shortcuts.
import { askView } from './ask.js';

const host = document.getElementById('card');
const size = () => parent.postMessage({ kinoraCard: host.offsetHeight }, '*');
new ResizeObserver(size).observe(host);

const STAY = { tracking: 5000, done: 9000, ask: 30000, finish: 30000, resume: 20000 };
const IN_USE = 3000; // after the last move of the mouse on it, or the last key
let leave = null, used = 0;
for (const what of ['pointermove', 'keydown', 'wheel']) addEventListener(what, () => { used = Date.now(); }, { passive: true });
/**
 * It goes away by itself; a question stays on the toolbar button. Not while someone is using it, but a click leaves the
 * focus and the mouse on it, so those alone say nothing.
 */
function countDown(w, after = w?.rate ? 20000 : w?.auto && w.card === 'tracking' ? 10000 : STAY[w?.card]) {
  clearTimeout(leave);
  if (!w?.card) return;
  leave = setTimeout(() => {
    if (view.busy() || Date.now() - used < IN_USE) { countDown(w, IN_USE); return; }
    view.answer('shut', { card: w.card });
    parent.postMessage({ kinoraClose: true }, '*'); // at once, even if background.js is busy or the extension was just updated
  }, after);
}
const view = askView(host, { onChange(w) {
  document.documentElement.dataset.theme = w?.theme === 'light' ? 'light' : 'dark';
  countDown(w);
} });
addEventListener('keydown', (e) => { if (e.key === 'Escape') view.answer('shut'); });
view.load();
