// From http:// to https://. Browsers keep the two addresses' data apart, so a library saved under http would seem to
// have vanished on https. When a visitor opens the http address and https works, the app goes there and takes the library
// along, in the part of the address after #, which is never sent to the server. The copy under http is left as it was.
import { syncedLibrary, applySynced, getSync, getSettings, updateSettings, librarySize } from './store.js';
import { merge, baseOf, matches } from './merge.js';
import { cleanLibrary } from './sync.js';

const KEY = 'kinora:moved'; // under https: what the http library looked like when it was last taken over
const MAX = 1_500_000;      // Chrome refuses addresses over 2 MB
const KEEP = ['theme', 'defaultListView', 'tmdbKey'];

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
export async function packMove(data) {
  let s = '';
  for (const b of await pipe(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('gzip'))) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function unpackMove(text) {
  const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip'))));
}

/** On http: go to https with the library, if https answers. Otherwise, or if anything fails, stay here. */
export async function leaveHttp() {
  const { protocol, hostname, host, pathname, port } = location;
  if (protocol !== 'http:' || port || hostname === 'localhost' || /^[\d.]+$|:/.test(hostname)) return;
  // An app on the home screen would open the other address in a browser sheet every time; it stays where it is.
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) return;
  const query = new URLSearchParams(location.search); // read now: main.js takes a sync code out of the address next
  query.delete('i'); // the host's visitor check adds this
  try {
    // Fails unless the certificate is good. What it answers doesn't matter (and can't be read).
    await fetch(`https://${host}/api/meta`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(4000) });
    const to = `https://${host}${pathname}${query.size ? `?${query}` : ''}`;
    if (!librarySize()) { location.replace(to + location.hash); return; }
    const settings = Object.fromEntries(KEEP.map((k) => [k, getSettings()[k]]));
    const data = await packMove({ ...syncedLibrary(), settings });
    if (data.length > MAX) return;
    location.replace(`${to}#move=${data}&to=${encodeURIComponent(location.hash)}`);
  } catch { /* no https here */ }
}

/** On https: take over a library that came along. Only from this site's own http address, never from a link elsewhere. */
export async function arriveOnHttps() {
  const m = location.hash.match(/^#move=([\w-]+)(?:&to=(.*))?$/);
  if (!m) return;
  let to = '';
  try { to = decodeURIComponent(m[2] || ''); } catch { /* start at Home */ }
  history.replaceState(null, '', location.pathname + location.search + (to.startsWith('#/') ? to : ''));
  if (location.protocol !== 'https:' || document.referrer !== `http://${location.host}/`) return;
  try {
    const data = await unpackMove(m[1]);
    const there = cleanLibrary(data);
    const base = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (matches(there, base)) return; // came along before; what was changed or removed here since stays that way
    const fresh = !librarySize();
    // Someone already using https keeps their preferences there; only shows are turned on if the library brings any.
    const prefs = fresh ? there.prefs : { showsEnabled: there.prefs.showsEnabled };
    applySynced(merge(syncedLibrary(), { ...there, prefs }, base), getSync());
    localStorage.setItem(KEY, JSON.stringify(baseOf(there)));
    if (fresh) updateSettings(Object.fromEntries(KEEP.filter((k) => typeof data.settings?.[k] === 'string').map((k) => [k, data.settings[k]])));
  } catch (err) {
    console.warn('Kinora: could not bring the library over from the http address', err); // it's still there, and tried again next time
  }
}
