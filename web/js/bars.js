// In the iPhone app the bar with the tabs, the way back and the menus are Apple's own (ios/Kinora/Tabs.swift), drawn over
// the pages. The pages say which of them belong on the screen right now; a tap comes back as a click on the link or
// button that has the same job on the website (hidden here by html[data-bars] in app.css).
import { inApp, call } from './native.js';

const wide = globalThis.matchMedia?.('(min-width: 900px)'); // an iPad with the website's own bar at the top
let told = '';

/** Tells the app what's on the screen, when that has changed. */
export function showBars() {
  if (!inApp) return;
  const body = document.body.classList;
  const covered = body.contains('signing-in') || Boolean(document.querySelector('dialog[open], .sheet-backdrop'));
  const state = {
    tab: document.querySelector('.tabbar a.active')?.dataset.key || '',
    tabs: !covered && !wide.matches,
    back: !covered && !wide.matches && body.contains('deep') && !body.contains('searching'),
    dot: Boolean(document.querySelector('.tabbar .trouble')),
  };
  if (told === (told = JSON.stringify(state))) return;
  call('bars', state).catch(() => {});
}

if (inApp) {
  document.documentElement.dataset.bars = '';
  new MutationObserver(showBars).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'open'] });
  wide.addEventListener('change', showBars);
}

/**
 * Opens a menu of the system's at `anchor`. `groups` are lists of { label, symbol (Apple's name for it), on, danger, act };
 * a line goes between two groups. Resolves when it's closed, after the chosen one has acted.
 */
export async function systemMenu(title, groups, anchor) {
  const { left: x, top: y, width, height } = anchor.getBoundingClientRect();
  const items = groups.flat();
  const chosen = await call('menu', { title, x, y, width, height, groups: groups.map((group) => group.map(({ label, symbol = '', on = false, danger = false }) => ({ label, symbol, on, danger, id: items.findIndex((i) => i.label === label) }))) });
  items[chosen]?.act();
}
