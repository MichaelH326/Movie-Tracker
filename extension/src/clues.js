// What a page says about the video on it, turned into names to look up. Pure functions: watch.js reads the page, this
// file makes sense of it, and pick.js finds the title in the catalog.
import { norm } from '../../web/js/match.js';

const NOISE = /\b(watch(ing)? (online|free|now|full)|full (movie|film|episode)s?|(free )?online( free)?|(stream(ing)?|free) (online|now)|official (movie|film|video|site)|(1080|720|480|2160)p|4k|u?hd|bluray|blu-ray|web-?(rip|dl)|x26[45]|hevc|(eng(lish)?|multi) sub(title)?s?|subtitles|subbed|dubbed)\b/gi;
const EPISODE = [
  /\bS(?:eason)?\s*(\d{1,2})\s*[:.,\-–·|]?\s*E(?:p(?:isode)?)?\.?\s*(\d{1,3})\b/i, // S1E2, S1:E2, Season 1 Episode 2
  /\bSeason\s+(\d{1,2})\W{1,4}(?:Episode|Ep\.?)\s*(\d{1,3})\b/i,
  /\b(\d{1,2})x(\d{2,3})\b/, // 1x02
];
const ONLY_EPISODE = /\b(?:Episode|Ep\.?)\s*(\d{1,3})\b/i;

/** "Watch The Office (US) S02E03 HD - SiteName" → { title: 'The Office (US)', s: 2, e: 3, year: 0 } */
export function parseTitle(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!/\s/.test(t) && /[._]/.test(t)) t = t.replace(/[._]+/g, ' ').replace(/ (mp4|mkv|avi|mov|webm|m4v)$/i, ''); // a file name
  let s = 0, e = 0;
  for (const re of EPISODE) {
    const m = t.match(re);
    if (m) { [s, e] = [Number(m[1]), Number(m[2])]; t = t.slice(0, m.index); break; } // what follows is the episode's own name
  }
  if (!e) {
    const m = t.match(ONLY_EPISODE);
    if (m) { s = Number(t.match(/\bSeason\s+(\d{1,2})\b/i)?.[1]) || 1; e = Number(m[1]); t = t.slice(0, m.index); }
  }
  t = t.replace(/\bSeason\s+\d{1,2}\s*$/i, '');
  let year = 0;
  const y = t.match(/[([]((?:19|20)\d\d)[)\]]/);
  if (y) { year = Number(y[1]); t = t.slice(0, y.index).trim() || t.replace(y[0], ' '); }
  t = t.replace(/\[[^\]]*\]/g, ' ').replace(NOISE, ' ').replace(/^\s*(?:you(?:'|’)re )?watch(?:ing)?\s+(?=\S)/i, '')
    .replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–—|:•·,]+|[\s\-–—|:•·,]+$/g, '');
  return { title: t, year, s, e };
}

/** "Dune | Netflix" → ['Dune', 'Netflix'], but "Spider-Man: Homecoming" stays whole. */
const segments = (text) => String(text || '').split(/\s+[|–—•·-]\s+|\s*\|\s*/).map((x) => x.trim()).filter(Boolean);

/** The names a site goes by, so that they're never taken for a title: "www.primevideo.com" → primevideo. */
const siteNames = (host, siteName) => new Set([...host.split('.').slice(0, -1).filter((x) => x !== 'www'), siteName].map((x) => norm(x).replaceAll(' ', '')).filter(Boolean));
const EMPTY = new Set(['home', 'video', 'videos', 'player', 'videoplayer', 'watch', 'movie', 'movies', 'film', 'tv', 'untitled', 'index', 'embed', 'stream', 'live', 'browse', 'play', 'loading', 'primevideo', 'disney', 'hbomax', 'max', 'hulu', 'netflix', 'youtube', 'trailer']);

/** Films, shows and episodes described in a page's structured data (schema.org). */
function described(blocks) {
  const all = [];
  const walk = (x, deep = 0) => {
    if (Array.isArray(x)) { x.forEach((y) => walk(y, deep)); return; }
    if (!x || typeof x !== 'object' || deep > 3) return;
    const type = [x['@type']].flat().join();
    if (/\b(Movie|TVEpisode|TVSeries|TVSeason)\b/.test(type)) { all.push([type, x]); return; }
    walk(x['@graph'], deep + 1); walk(x.mainEntity, deep + 1); walk(x.about, deep + 1);
  };
  for (const b of blocks || []) { try { walk(JSON.parse(b)); } catch { /* a page's own mistake */ } }
  const name = (x) => (typeof x === 'string' ? x : [x].flat()[0]?.name) || '';
  const found = all.map(([type, x]) => {
    const year = Number(String(x.datePublished || x.dateCreated || x.releasedEvent?.startDate || '').match(/(19|20)\d\d/)?.[0]) || 0;
    if (/Movie/.test(type)) return { title: name(x), year, type: 'movie', s: 0, e: 0 };
    if (/TVEpisode/.test(type)) return { title: name(x.partOfSeries) || name(x.partOfTVSeries), year: 0, type: 'tv', s: Number(x.partOfSeason?.seasonNumber) || 0, e: Number(x.episodeNumber) || 0 };
    if (/TVSeason/.test(type)) return { title: name(x.partOfSeries), year: 0, type: 'tv', s: Number(x.seasonNumber) || 0, e: 0 };
    return { title: name(x), year, type: 'tv', s: 0, e: 0 };
  }).filter((x) => x.title);
  // A page that describes several different titles is a list, and says nothing about the one that's playing.
  return new Set(found.map((x) => norm(x.title))).size === 1 ? found.sort((a, b) => b.e - a.e)[0] : null;
}

/**
 * raw: { host, path, title, siteName, ogTitle, ogType, h1, ld: [json], player: [text], media: { title, artist, album } }
 * Returns { names: [{ text, year, sure }], type, s, e }, best name first. sure: 2 the page says so outright, 1 likely,
 * 0 only worth believing if the length fits too.
 */
export function readClues(raw) {
  const own = siteNames(raw.host || '', raw.siteName || '');
  const names = [], seen = new Set();
  let type = /episode|tv_show/.test(raw.ogType || '') ? 'tv' : /movie/.test(raw.ogType || '') ? 'movie' : '', s = 0, e = 0;
  const add = (p, sure) => {
    if (p.e && !e) { s = p.s; e = p.e; type = 'tv'; }
    const key = norm(p.title), run = key.replaceAll(' ', '');
    if (!run || run.length > 90 || own.has(run) || EMPTY.has(run) || seen.has(key)) return;
    seen.add(key);
    names.push({ text: p.title, year: p.year, sure });
  };
  const ld = described(raw.ld);
  if (ld) { type = ld.type; if (ld.e) { s = ld.s || 1; e = ld.e; } add({ ...parseTitle(ld.title), title: parseTitle(ld.title).title || ld.title, year: ld.year }, 2); }
  // The player's own labels: first the name, then often "S1:E2 Pilot".
  (raw.player || []).forEach((t) => add(parseTitle(t), names.length ? 0 : 2));
  const m = raw.media || {};
  if (m.title) {
    const p = parseTitle(m.title);
    // Many players give the episode as the title and the show as the artist or album.
    if (type === 'tv' || p.e) for (const x of [m.artist, m.album]) if (x) add(parseTitle(x), 1);
    add(p, 2);
    for (const x of [m.artist, m.album]) if (x) add(parseTitle(x), 0);
  }
  for (const t of [raw.ogTitle, raw.title, raw.h1]) {
    if (!t) continue;
    const parts = segments(t);
    const kept = parts.filter((x) => !own.has(norm(x).replaceAll(' ', '')));
    const whole = kept.join(' - ');
    add(parseTitle(whole), 1);
    if (kept.length > 1) kept.forEach((x, i) => add(parseTitle(x), i ? 0 : 1));
  }
  // The address, last: /watch/the-third-man-1949
  const slug = (raw.path || '').split('/').filter((x) => /[a-z]{3}/i.test(x) && /[-_]/.test(x)).at(-1);
  if (slug && !/^[\da-f-]{20,}$/i.test(slug)) add(parseTitle(decodeURIComponentSafe(slug).replace(/\.\w{2,5}$/, '').replace(/[-_]+/g, ' ')), 0);
  if (!e) for (const t of [raw.title, raw.ogTitle, raw.h1]) { const p = parseTitle(t); if (p.e) { ({ s, e } = p); type = 'tv'; break; } }
  return { names: names.slice(0, 8), type, s, e };
}
function decodeURIComponentSafe(x) { try { return decodeURIComponent(x); } catch { return x; } }

/** What tells one video from another on the same site: the address, without what changes from visit to visit. */
export function videoKey(href) {
  const u = new URL(href);
  const keep = ['v', 'id', 'vid', 'video', 'video_id', 'ep', 'episode', 'e', 's', 'season', 'movie', 'key', 'gti'].filter((k) => u.searchParams.has(k)).map((k) => `${k}=${u.searchParams.get(k)}`);
  // Apps such as Plex and Jellyfin keep the address of a page after the #.
  const hash = /^#!?\//.test(u.hash) ? u.hash.replace(/&?(X-Plex-Token|token|api_key)=[^&]*/gi, '') : '';
  return `${u.host}${u.pathname}${keep.length ? `?${keep.join('&')}` : ''}${hash}`.slice(0, 400);
}
