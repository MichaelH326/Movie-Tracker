// Kinora's side of the extension. It runs on kinora.xo.je, in the hidden frame that background.js opens, where the
// person's own library is: the one they see on the site, synced with their account or code if they have one. So the
// extension never sees a password or a sign-in, and the site's own sync carries what's saved here to other devices.
import * as store from '../../web/js/store.js';
import { init, search, details, titles, provider, serverBase } from '../../web/js/api.js';
import { timeLeft, episodesSeen } from '../../web/js/ui.js';
import { hostFetch } from '../../web/js/host.js';
import { pick, lengthFit } from './pick.js';
import { applyWatch, putBack, episodeNumber, nextEpisode } from './rules.js';

const KEY = 'kinora:v1';
const ours = window !== window.top && location.ancestorOrigins?.[0] === new URL(chrome.runtime.getURL('')).origin;
/** The host's visitor check has a page of its own, without the app on it. */
const isKinora = () => Boolean(document.getElementById('app'));

const slim = ({ id, tmdbId, type, title, originalTitle, year, poster, genres, runtime, episodes, seasons, director, popularity }) =>
  ({ id, tmdbId, type, title, originalTitle, year, poster, genres, runtime, episodes, seasons, director, popularity });
const find = async (q) => (await search(q, { types: ['movie', 'tv'] })).items;

let full = false;
window.addEventListener('kinora:unsaved', () => { full = true; }); // store.js, when the browser refuses to save
/** Changes the library, then tells the page around us, which redraws and syncs. Browsers tell only the other tabs. */
function change(fn) {
  store.reload();
  full = false;
  const out = fn();
  if (full) throw new Error('There’s no room left in this browser to save it');
  window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
  return out;
}
const around = () => ({ theme: store.themeNow(), synced: Boolean(store.getSync()), shows: store.getSettings().showsEnabled });

const does = {
  async search({ q }) { return (await find(q)).slice(0, 8).map(slim); },
  /** video: a hash of its address, to ask what others said it is; '' not to. */
  async identify({ clues, minutes, video }) {
    const [own, others] = await Promise.all([pick(clues, find, minutes), video ? saidByOthers(video, minutes).catch(() => null) : null]);
    const agree = !others || !own.media || own.media.id === others.media.id;
    const media = own.media || others?.media || null;
    // The page's own words go first. What others say is then one of the options.
    const options = [...(agree ? [] : [others.media]), ...own.options.filter((m) => m.id !== others?.media.id)];
    return { media: media && slim(media), options: options.map(slim), sure: own.sure && agree, others: Boolean(others && agree), at: agree && others?.e ? { s: others.s, e: others.e } : null, next: media && await does.next({ media }) };
  },
  /** action: confirm or withdraw. See web/api/watched.php. */
  watched(message) { return watched(message); },
  /** Which episode someone would be on, to fill in when the page doesn't say. */
  async next({ media }) {
    if (media.type !== 'tv') return null;
    store.reload();
    const full = await details(media.id).catch(() => media);
    return nextEpisode(full, store.getEntry(media.id)?.progress || 0);
  },
  async after({ media, s, e }) {
    const full = await details(media.id).catch(() => media);
    return nextEpisode(full, episodeNumber(full, s, e));
  },
  async track({ media, s, e, ...where }) {
    const full = media.type === 'tv' ? await details(media.id).catch(() => media) : media;
    store.reload();
    const before = structuredClone(store.getEntry(media.id));
    const turnedOn = media.type === 'tv' && !store.getSettings().showsEnabled;
    const entry = change(() => store.batch(() => {
      if (turnedOn) store.updateSettings({ showsEnabled: true }); // or what they just added would be nowhere to be seen
      return applyWatch(store, { ...where, media: full, s, e, n: episodeNumber(full, s, e) });
    }));
    return { before, entry, turnedOn, scores: store.getSettings().scoreFormat };
  },
  resume({ id }) { store.reload(); return store.getEntry(id)?.resume; },
  undo({ id, before }) { change(() => putBack(store, id, before)); },
  rate({ id, score }) { change(() => { const e = store.getEntry(id); if (e) store.saveEntry(e.media, { score }); }); },
  set({ media, status }) {
    return change(() => store.batch(() => {
      if (media.type === 'tv' && !store.getSettings().showsEnabled) store.updateSettings({ showsEnabled: true });
      return store.saveEntry(media, { status });
    }));
  },
  bump({ id }) { change(() => store.bumpProgress(id, 1)); return store.getEntry(id); },
  /** The shows they're in the middle of. refresh: ask the catalog first, as the site does once a day when it's open. */
  async news({ refresh }) {
    store.reload();
    const shows = () => store.getEntries().filter((e) => e.media.type === 'tv' && e.status === 'watching');
    if (refresh && shows().length && store.getDevice().caughtUp !== store.today()) {
      await (ready ||= init());
      const news = provider() === 'kinora' && await titles(shows().slice(0, 120).map((e) => e.id)).catch(() => null);
      if (news) change(() => store.refreshMedia(news));
    }
    return shows().map((e) => ({ id: e.id, out: store.episodesOut(e.media), seen: e.progress }));
  },
  /** Pages the extension knew before they were kept in the library: { [id]: address }. Oldest first, so their order stays. */
  links({ links }) {
    change(() => store.batch(() => store.getEntries().filter((e) => links[e.id] && !e.link && (e.status === 'watching' || e.status === 'paused')).sort((a, b) => a.updatedAt - b.updatedAt)
      .forEach((e) => store.saveEntry(e.media, { link: links[e.id] }, { quiet: true }))));
  },
  /** What they started and haven't touched for some days, latest first. */
  unfinished({ days }) {
    store.reload();
    return store.getEntries().filter((e) => e.status === 'watching' && !store.caughtUp(e))
      .map((e) => ({ id: e.id, type: e.media.type, title: e.media.title, since: Math.max(e.updatedAt || 0, e.resume?.when || 0), left: timeLeft(e) || (e.media.type === 'tv' ? episodesSeen(e) : ''), link: store.isLink(e.link) ? e.link : '' }))
      .filter((x) => Date.now() - x.since >= days * 864e5).sort((a, b) => b.since - a.since).slice(0, 50);
  },
  /** first: ids to start with. */
  library({ first = [] }) {
    store.reload();
    const all = store.getEntries();
    const by = (status, key) => all.filter((e) => e.status === status).sort((a, b) => b[key] - a[key]);
    return { ...around(), watching: by('watching', 'updatedAt').sort((a, b) => first.includes(b.id) - first.includes(a.id)).slice(0, 20), planning: by('planning', 'createdAt').slice(0, 5), status: Object.fromEntries(all.map((e) => [e.id, e.status])) };
  },
};

async function watched(message) {
  const res = await hostFetch(`${serverBase()}/api/watched`, { method: 'POST', body: JSON.stringify(message), cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}
async function saidByOthers(video, minutes) {
  const { title, s, e } = await watched({ action: 'look', video, of: Math.round(minutes * 60) });
  const media = title && await details(title);
  return media && lengthFit(media, minutes) >= 0 ? { media, s, e } : null; // a film of another length is a mistake, or a joke
}

let ready = null;
async function start() {
  const port = chrome.runtime.connect({ name: 'kinora' });
  port.onMessage.addListener(async ({ n, does: name, args }) => {
    try {
      if (name === 'search' || name === 'identify') await (ready ||= init());
      port.postMessage({ n, out: (await does[name](args || {})) ?? null });
    } catch (err) { port.postMessage({ n, error: err.message || String(err) }); }
  });
  // Once a visit is over six hours old, the host answers the catalog's address with its check instead of the catalog.
  const stale = await fetch('/api/meta', { cache: 'no-store', signal: AbortSignal.timeout(8000) })
    .then((r) => (r.headers.get('content-type') || '').includes('text/html'), () => false);
  port.postMessage({ hello: true, stale, ...around() });
}

if (isKinora()) {
  if (ours) start();
  else if (window === window.top) chrome.runtime.sendMessage({ type: 'kinora-open' }).catch(() => {});
}
