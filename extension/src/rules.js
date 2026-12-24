// How watching changes the library. These only use what store.js offers, so a title tracked here is the same as one
// changed by hand: dates, the activity feed and finishing a show at its last episode all work as they do in Kinora.

export const LONG = 18 * 60;      // seconds: shorter videos are clips, trailers and ads
const ASK_AFTER = 30;             // shorter ones: seconds of real playing before asking
const ASK_BLIND_AFTER = 75;       // and without a guess: many players show the name only now and then
/** Where most videos are people's own, and a video called "Paris" is hardly ever the film. */
export const CLIP_SITES = /(^|\.)(youtube|vimeo|dailymotion|twitch|facebook|instagram|tiktok|x|twitter|reddit)\.com$/;
const SEEN_ENOUGH = 0.2;          // how much has to have really played before the end counts as finishing

/** Time to find out what this is? From limit on (minutes, in Settings) as soon as it has loaded. */
export const timeToLook = ({ of, played }, { limit, shorter }) => of >= limit * 60 || (shorter && played >= ASK_AFTER);
/** And to ask without a guess? heard: how often the page has told about it; the name can come a little after the video. */
export const timeToAskBlind = ({ host, of, played, heard }, { limit }) => (of >= limit * 60 ? heard > 1 : played >= ASK_BLIND_AFTER && of >= LONG && !CLIP_SITES.test(host));

/** Whether this is the end: into the credits when they stop or leave, or nearly at the last second while it plays. */
export function atTheEnd({ at, of, state }) {
  if (!of) return false;
  return state === 'ended' || at / of >= (state === 'left' ? 0.9 : 0.96);
}
/** Jumping to the last scene isn't watching the film. played: seconds that really played, over every sitting. */
export const reallyWatched = ({ played, of }) => played >= of * SEEN_ENOUGH;

/** Which episode of the whole show this is, counting from 1; 0 if the catalog can't say. */
export function episodeNumber(media, s, e) {
  if (!e) return 0;
  const list = media.episodeList || [];
  const i = list.findIndex((x) => x.s === s && x.e === e);
  if (i >= 0) return i + 1;
  const seasons = media.seasonList || [];
  if (seasons.some((x) => x.n === s)) return seasons.filter((x) => x.n < s).reduce((n, x) => n + x.episodes, 0) + e;
  return s <= 1 ? e : 0;
}
/** The episode after the ones already watched: { s, e }, or null. */
export function nextEpisode(media, progress) {
  const next = media.episodeList?.[progress];
  if (next) return { s: next.s, e: next.e };
  let left = progress;
  for (const x of media.seasonList || []) { if (left < x.episodes) return { s: x.n, e: left + 1 }; left -= x.episodes; }
  return null;
}

/**
 * Writes down where someone is, or that they finished. store: store.js. n: episodeNumber().
 * Status only ever moves forward: a film you've seen stays Watched while you see it again, and counts once more at the end.
 */
export function applyWatch(store, { media, n = 0, s = 0, e = 0, at = 0, of = 0, finished = false, link = '', now = Date.now() }) {
  const prev = store.getEntry(media.id);
  const resume = { at: Math.round(at), of: Math.round(of), when: now, ...(e ? { s, e } : {}) };
  const seen = prev?.status === 'completed', on = link ? { link } : {};
  if (media.type === 'movie') {
    if (!finished) { if (!seen) store.saveEntry(media, { status: 'watching', resume, ...on }); }
    else if (!seen) store.saveEntry(media, { status: 'completed', resume: undefined });
    else if (prev.finishedAt !== store.today()) store.saveEntry(media, { rewatches: (prev.rewatches || 0) + 1, finishedAt: store.today() });
  } else {
    const done = prev?.progress || 0, total = media.episodes || prev?.media.episodes || 0;
    if (n && n <= done) return prev; // an episode they've already seen
    if (seen && total && done >= total && !(n > total)) return prev;
    const patch = { status: 'watching', ...on, ...(seen ? { finishedAt: '' } : {}) };
    // Episodes are watched in order, as on a show's own page: being in the ninth means eight are behind them.
    store.saveEntry(media, finished ? { ...patch, progress: n || done + 1, resume: undefined } : { ...patch, progress: Math.max(done, n - 1), resume });
  }
  return store.getEntry(media.id);
}

/**
 * Where they stopped before, when the video now starts well before that: the site forgot, or it's another site.
 * resume: from the library. w: { s, e, at, of }. Only between copies of about the same length.
 */
export function stoppedAt(resume, w) {
  if (!resume || (w.e && (resume.e !== w.e || resume.s !== w.s))) return 0;
  return Math.abs(resume.of - w.of) < w.of * 0.05 && resume.at > w.at + 2 * 60 && resume.at < w.of * 0.95 ? resume.at : 0;
}

/**
 * Which shows have an episode they haven't seen that wasn't there when they had seen everything. before: what this gave
 * last time. shows: [{ id, out, seen }], episodes that are out and episodes watched. told: they've looked since.
 */
export function newEpisodes(before, shows) {
  return Object.fromEntries(shows.map(({ id, out, seen }) => {
    const was = before[id], caught = out > 0 && seen >= out;
    const isNew = !caught && Boolean(was && ((was.caught && out > was.out) || was.isNew));
    return [id, { out, caught, isNew, told: isNew && Boolean(was.told) && out <= was.out }];
  }));
}

const DAY = 864e5, REMIND_AGAIN = 7 * DAY, REMIND_MOST = 3;
/**
 * What to remind someone to finish, or null. list: [{ id, since }], what they started, latest first, with when they last
 * watched. before: { [id]: { since, at, n } }, what they were reminded of. Three times at most, a week apart, and from the
 * start again once they've gone on with it.
 */
export function toRemind(list, before, days, now = Date.now()) {
  return list.find(({ id, since }) => {
    const was = before[id]?.since === since ? before[id] : null;
    return now - since >= days * DAY && now - since < 120 * DAY && (!was || (was.n < REMIND_MOST && now - was.at >= REMIND_AGAIN));
  }) || null;
}

/** Puts a title back exactly as it was before(), or takes it out if it wasn't there. */
export function putBack(store, id, before) {
  const now = store.getEntry(id);
  if (!now) return;
  if (!before) { store.removeEntry(id); return; }
  store.saveEntry(before.media, { ...Object.fromEntries(Object.keys(now).map((k) => [k, undefined])), ...before }, { quiet: true });
}
