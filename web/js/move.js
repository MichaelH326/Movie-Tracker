// From http:// to https://. Browsers keep the two addresses' data apart, so a library saved under http would seem to
// have vanished on https. When a visitor opens the http address and https works, the app goes there and takes the library
// along, in the part of the address after #, which is never sent to the server. The copy under http is left as it was.
import { syncedLibrary, applySynced, getSync, getSettings, updateSettings, getDevice, updateDevice, librarySize } from './store.js';
import { toast } from './ui.js';
import { merge, baseOf, matches } from './merge.js';
import { cleanLibrary } from './sync.js';

const DAMAGED = 'kinora:v1:damaged'; // see load() in store.js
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
  if (query.has('stay')) { // sent back, or opened on purpose to get at what's saved here
    if (query.get('stay') === 'failed') toast('Your library couldn’t be moved to the secure address. It’s still here.');
    return;
  }
  query.delete('i'); // the host's visitor check adds this
  try {
    if (localStorage.getItem(DAMAGED)) return; // what can be recovered is under this address
    // Fails unless the certificate is good. What it answers doesn't matter (and can't be read).
    await fetch(`https://${host}/api/meta`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(4000) });
    const to = `https://${host}${pathname}${query.size ? `?${query}` : ''}`;
    if (!librarySize() && !getSync()) { location.replace(to + location.hash); return; }
    const settings = Object.fromEntries(KEEP.map((k) => [k, getSettings()[k]]));
    const data = await packMove({ ...syncedLibrary(), settings, code: getSync()?.code });
    if (data.length > MAX) return;
    location.replace(`${to}#move=${data}&to=${encodeURIComponent(location.hash)}`);
  } catch { /* no https here */ }
}

/**
 * On https: take over a library that came along. Returns the sync code if sync was on under http: joining again takes the
 * person's yes in Settings, because a code from an address could be someone else's.
 */
export async function arriveOnHttps() {
  const m = location.hash.match(/^#move=([\w-]+)(?:&to=(.*))?$/);
  if (!m || location.protocol !== 'https:') return '';
  let to = '';
  try { to = decodeURIComponent(m[2] || ''); } catch { /* start at Home */ }
  history.replaceState(null, '', location.pathname + location.search + (to.startsWith('#/') ? to : ''));
  const ours = document.referrer === `http://${location.host}/`;
  let data, there;
  try {
    data = await unpackMove(m[1]);
    there = cleanLibrary(data);
    const { httpCopy } = getDevice();
    if (!matches(there, httpCopy)) { // otherwise it came along before, and what was changed or removed here since stays that way
      // Some browsers don't say where a visit came from. Then it could be anyone's link, so ask.
      const n = Object.keys(there.entries).length;
      if (!ours && !confirm(`Add ${n} ${n === 1 ? 'title' : 'titles'} saved at this site’s old address to your library? Choose Cancel if you followed a link from someone else.`)) return '';
      const fresh = !librarySize();
      // Someone already using https keeps their preferences there; only shows are turned on if the library brings any.
      const prefs = fresh ? there.prefs : { showsEnabled: there.prefs.showsEnabled };
      applySynced(merge(syncedLibrary(), { ...there, prefs }, httpCopy), getSync());
      // Saved in the same place as the library, so an old tab that writes over one writes over both.
      updateDevice({ httpCopy: baseOf(there) });
      if (fresh) updateSettings(Object.fromEntries(KEEP.filter((k) => typeof data.settings?.[k] === 'string').map((k) => [k, data.settings[k]])));
    }
  } catch (err) {
    console.warn('Kinora: could not bring the library over from the http address', err);
    if (ours) { location.replace(`http://${location.host}/?stay=failed`); await new Promise(() => {}); } // back to where it still is
    return '';
  }
  return getSync() || typeof data.code !== 'string' ? '' : data.code;
}
