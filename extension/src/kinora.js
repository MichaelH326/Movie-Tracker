// The line from background.js to bridge.js: opens Kinora in a hidden frame when it's needed, asks, and closes it again.
export const SITE = __SITE__; // set by scripts/build-extension.mjs

const IDLE = 30 * 1000;       // long enough for the site's own sync to send what was just saved
const VISIT_AGAIN = 30 * 60 * 1000; // a tab that opens by itself is odd enough once, if the site turns out to be down

let port = null, hello = null, opening = null, count = 0, idle = null, visited = 0;
const waiting = new Map();
let onHello = () => {}, onVisit = () => {};
const remember = (h) => chrome.storage.local.set({ theme: h.theme, synced: h.synced });

export function listen() {
  chrome.runtime.onConnect.addListener((p) => {
    if (p.name !== 'kinora' || p.sender?.id !== chrome.runtime.id || !p.sender.url?.startsWith(`${SITE}/`)) return;
    p.onMessage.addListener((m) => {
      if (m.hello) { port = p; hello = m; remember(m); onHello(); return; }
      const w = waiting.get(m.n);
      waiting.delete(m.n);
      if (m.error) w?.reject(new Error(m.error)); else w?.resolve(m.out);
    });
    p.onDisconnect.addListener(() => {
      if (port !== p) return;
      port = null;
      for (const w of waiting.values()) w.reject(new Error('Kinora closed'));
      waiting.clear();
    });
  });
}
export const kinoraOpened = (tabId) => onVisit(tabId);

const within = (ms, start) => new Promise((resolve) => { const t = setTimeout(resolve, ms, false); start(() => { clearTimeout(t); resolve(true); }); });
async function shut() {
  port = null;
  if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument().catch(() => {});
}
async function frame() {
  await shut(); // one left from before this script was last asleep has lost its line to us
  const answered = within(10000, (done) => { onHello = done; });
  await chrome.offscreen.createDocument({ url: 'frame.html', reasons: ['IFRAME_SCRIPTING'], justification: 'Saves what you watch to your Kinora library' });
  return answered;
}
/**
 * The host lets a browser in for six hours after it has opened the site as a page of its own. When that has run out,
 * open it as a tab in the background, the way a person would, and close it once Kinora is there.
 */
async function visit() {
  if (!navigator.onLine || Date.now() - visited < VISIT_AGAIN) return false;
  visited = Date.now();
  let tab = null;
  await within(20000, (done) => {
    onVisit = (id) => { if (id === tab?.id) done(); };
    chrome.tabs.create({ url: `${SITE}/#/settings`, active: false }).then((t) => { tab = t; });
  });
  await new Promise((r) => setTimeout(r, 1000));
  if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
}
/** quiet: not worth a tab opening. It then does with the library as it was last loaded, or fails. */
async function open(quiet) {
  if (await frame() && (quiet || !hello.stale)) return;
  if (quiet) throw new Error('Kinora didn’t open');
  if (await visit() === false || !await frame()) throw new Error('Kinora didn’t open');
}

export async function kinora(does, args, { quiet = false } = {}) {
  if (opening?.quiet && !quiet) await opening.catch(() => {});
  if (!port || (hello.stale && !quiet && !(Date.now() - visited < VISIT_AGAIN))) {
    if (!opening) {
      opening = open(quiet).finally(() => { opening = null; });
      opening.quiet = quiet;
    }
    await opening;
  }
  chrome.runtime.sendMessage({ type: 'stay' }).catch(() => {}); // to frame.js
  clearTimeout(idle);
  idle = setTimeout(() => { if (!waiting.size) shut(); }, IDLE);
  return new Promise((resolve, reject) => {
    const n = ++count;
    const t = setTimeout(() => { waiting.delete(n); reject(new Error('Kinora is taking too long to answer')); }, 25000);
    const settle = (fn) => (x) => { clearTimeout(t); fn(x); };
    waiting.set(n, { resolve: settle(resolve), reject: settle(reject) });
    if (!port) { waiting.get(n).reject(new Error('Kinora closed')); waiting.delete(n); return; }
    port.postMessage({ n, does, args });
  });
}
