// The card over a page. It lives in a frame of its own, so the page can't read it or restyle it, and what's typed here
// doesn't press the player's shortcuts.
import { askView } from './ask.js';

const host = document.getElementById('card');
const size = () => parent.postMessage({ kinoraCard: host.offsetHeight }, '*');
new ResizeObserver(size).observe(host);

const STAY = { tracking: 5000, done: 9000, ask: 30000, finish: 30000, resume: 20000 };
let leave = null;
/** It goes away by itself; a question stays on the toolbar button. Not while someone is using it. */
function countDown(w) {
  clearTimeout(leave);
  if (w?.card) leave = setTimeout(() => { if (document.hasFocus() || host.matches(':hover') || view.busy()) countDown(w); else view.answer('shut'); }, w.rate ? 20000 : STAY[w.card]);
}
const view = askView(host, { onChange(w) {
  document.documentElement.dataset.theme = w?.theme === 'light' ? 'light' : 'dark';
  countDown(w);
} });
addEventListener('keydown', (e) => { if (e.key === 'Escape') view.answer('shut'); });
view.load();
