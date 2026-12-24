// What a page says about the video on it, turned into names to look up. Pure functions: watch.js reads the page, this
// file makes sense of it, and pick.js finds the title in the catalog.
import { norm } from '../../web/js/match.js';
import { CLIP_SITES } from './rules.js';

const NOISE = /\b(watch(ing)? (online|now)|full (movie|film|episode)s?|(free )?online( free)?|(stream(ing)?|free) (online|now)|official (movie|film|video|site)|(1080|720|480|2160)p|4k|u?hd|bluray|blu-ray|web-?(rip|dl)|x26[45]|hevc|(eng(lish)?|multi) sub(title)?s?|subtitles|subbed|dubbed)\b/gi;
const EPISODE = [
  /\bS(?:eason)?\s*(\d{1,2})\s*[:.,\-–·|]?\s*E(?:p(?:isode)?)?\.?\s*(\d{1,3})\b/i, // S1E2, S1:E2, Season 1 Episode 2
  /\bSeason\s+(\d{1,2})\W{1,4}(?:Episode|Ep\.?)\s*(\d{1,3})\b/i,
  /\b(\d{1,2})x(\d{2,3})\b/, // 1x02
];
const ONLY_EPISODE = /\b(?:Episode|Ep\.?)\s*(\d{1,3})\b/i;
const LIMITED = /(?:^|\s)E(\d{1,3})\b/; // how players label a show of one season: "Stranger Things E3 Chapter Three"
const STUDIO = /^(?:Marvel Studios|Marvel|Walt Disney|Disney|Pixar|DreamWorks|Tyler Perry)['’]s?\s+(?=\S)/i;

/** "Watch The Office (US) S02E03 HD - SiteName" → { title: 'The Office (US)', s: 2, e: 3, year: 0 } */
export function parseTitle(text) {
  let t = String(text || '').replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim().replace(/^(\(\d+\)|▶|►|⏸)\s*/, ''); // YouTube's count of notifications, Plex's play sign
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
const segments = (text) => String(text || '').split(/\s+[|–—•·:-]\s+|\s*\|\s*/).map((x) => x.trim()).filter(Boolean);
/** "Prime Video: Fargo" → "Fargo", when it's the site's name in front. */
const withoutSite = (text, isSite) => { const m = text.match(/^([^:]{2,30}):\s+(.+)$/); return m && isSite(m[1]) ? m[2] : text; };

/** The names a site goes by, so that they're never taken for a title: "www.primevideo.com" → primevideo. */
const siteNames = (host, siteName) => new Set([...host.split('.').slice(0, -1).filter((x) => x !== 'www'), host.replace(/^www\./, ''), siteName].map((x) => norm(x).replaceAll(' ', '')).filter(Boolean));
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
 * raw: { host, path, title, siteName, ogTitle, ogType, h1, ld: [json], player: [text], labels: [text], media: { title, artist, album } }
 * Returns { names: [{ text, year, sure }], type, s, e }, best name first. sure: 2 the page says so outright, 1 likely,
 * 0 only worth believing if the length fits too.
 */
export function readClues(raw) {
  const own = siteNames(raw.host || '', raw.siteName || '');
  const names = [], seen = new Set();
  let type = /episode|tv_show/.test(raw.ogType || '') ? 'tv' : /movie/.test(raw.ogType || '') ? 'movie' : '', s = 0, e = 0;
  const run = (x) => norm(x).replaceAll(' ', '');
  const isSite = (x) => own.has(run(x)) || EMPTY.has(run(x)) || run(x) === 'bbciplayer';
  const add = (p, sure) => {
    if (p.e && !e) { s = p.s; e = p.e; type = 'tv'; }
    // As written, then without "Marvel Studios'" in front or "(Director's Cut)" behind: some titles do have those.
    for (const title of new Set([p.title, p.title.replace(STUDIO, ''), p.title.replace(/\s*\([^)]*\)\s*$/, '')])) {
      const key = norm(title);
      if (!key || key.length > 90 || isSite(title) || seen.has(key)) continue;
      seen.add(key);
      names.push({ text: title, year: p.year, sure });
    }
  };
  const ld = described(raw.ld);
  if (ld) { type = ld.type; if (ld.e) { s = ld.s || 1; e = ld.e; } add({ ...parseTitle(ld.title), title: parseTitle(ld.title).title || ld.title, year: ld.year }, 2); }
  // The player's own labels: first the name, then often "S1:E2 Pilot".
  const named = names.length;
  (raw.player || []).forEach((t) => {
    const p = parseTitle(t), m = p.e ? null : p.title.match(LIMITED);
    add(m ? { ...p, title: p.title.slice(0, m.index).trim(), s: 1, e: Number(m[1]) } : p, names.length > named ? 0 : 2);
  });
  // Words found on the player by looking for anything called a title.
  (raw.labels || []).forEach((t) => add(parseTitle(t), 1));
  const m = raw.media || {};
  if (m.title) {
    const p = parseTitle(m.title);
    // Many players give the episode as the title and the show as the artist or album.
    if (type === 'tv' || p.e) for (const x of [m.artist, m.album]) if (x) add(parseTitle(x), 1);
    const parts = m.title.split('|').map((x) => x.trim()).filter((x) => x && !isSite(x));
    if (parts.length > 1) add(parseTitle(parts[0]), 1); // "Dune | Full Movie | Free"
    add(p, CLIP_SITES.test(raw.host) ? 1 : 2);
    for (const x of [m.artist, m.album]) if (x) add(parseTitle(x), 0);
  }
  for (const t of [raw.ogTitle, raw.title, raw.h1]) {
    if (!t) continue;
    const kept = segments(withoutSite(t, isSite)).filter((x) => !isSite(x));
    const whole = kept.join(' - ');
    add(parseTitle(whole), 1);
    if (kept.length > 1) kept.forEach((x, i) => add(parseTitle(x), i ? 0 : 1));
  }
  // The address, last: /watch/the-third-man-1949
  const slug = (raw.path || '').split('/').filter((x) => /[a-z]{3}/i.test(x) && /[-_]/.test(x)).at(-1);
  if (slug && !/^[\da-f-]{20,}$/i.test(slug)) add(parseTitle(decodeURIComponentSafe(slug).replace(/\.\w{2,5}$/, '').replace(/[-_]+/g, ' ')), 0);
  if (!e) for (const t of [raw.title, raw.ogTitle, raw.h1]) { const p = parseTitle(t); if (p.e) { ({ s, e } = p); type = 'tv'; break; } }
  return { names: names.slice(0, 10), type, s, e };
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
/** Whether others may know the video by this key: not one on a home network, and not a site's front page. */
export function isPublic(key) {
  const [, host, rest] = key.match(/^([^/]*)\/(.*)$/s) || [];
  return Boolean(rest) && /^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/i.test(host) && !/\.(local|localhost|lan|home|internal|intranet|corp|test|arpa|ts\.net)$/i.test(host); // so no addresses in numbers and no ports either
}

const SECRET = /token|auth|session|sig(nature)?$|passw|secret|api_?key|jwt|credential|^sid$/i;
/** The address to come back to, without what might let someone else in: it's saved in the library, which syncs. '' for none. */
export function cleanLink(href) {
  let u;
  try { u = new URL(href); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol)) return '';
  u.username = u.password = '';
  for (const k of [...u.searchParams.keys()]) if (SECRET.test(k)) u.searchParams.delete(k);
  if (/[?&]/.test(u.hash)) u.hash = u.hash.replace(/([?&])([^=&]*)=[^&]*/g, (all, mark, k) => (SECRET.test(k) ? mark : all)).replace(/([?&])&+/g, '$1').replace(/[?&]$/, '');
  return u.href.length <= 1000 ? u.href : '';
}
