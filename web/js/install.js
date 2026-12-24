// Kinora as an app of its own on a phone or computer, and keeping the browser from throwing the library away.
import { inApp } from './native.js';
import { getSync, librarySize, subscribe } from './store.js';

/** Opened as an app already, not in a browser tab. */
export const isApp = () => inApp || navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** iPhones and iPads have no install button for a page to press: people do it from the Share menu. */
export const fromShareMenu = () => isIos && !isApp();
/** Safari deletes what a site saved when it hasn't been opened for seven days of use. Apps on the home screen are spared. */
export const forgetsAfterAWeek = () => 'GestureEvent' in window && !isApp();

let offer = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; }); // no banner of the browser's own: it's in Settings
window.addEventListener('appinstalled', () => { offer = null; });
export const canInstall = () => Boolean(offer);
/** Shows the browser's own question. True once it's installed. */
export async function install() {
  const asked = offer;
  offer = null; // it can be used once
  await asked.prompt();
  return (await asked.userChoice).outcome === 'accepted';
}

// Browsers short of space delete sites that haven't asked to be kept. Most decide by themselves; Firefox would ask the
// person, which isn't worth interrupting them for. With an account or sync there's a second copy anyway.
let asked = false;
function keepSafe() {
  if (asked || !librarySize() || getSync() || !navigator.storage?.persist || /Firefox/.test(navigator.userAgent)) return;
  asked = true;
  navigator.storage.persisted().then((kept) => kept || navigator.storage.persist()).catch(() => {});
}
subscribe(keepSafe);
keepSafe();
