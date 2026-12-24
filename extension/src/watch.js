// Runs on every page (and in the frames players live in): notices a long video, and tells
// background.js what the page says about it and how far in it is. Nothing leaves the page until a video of feature length
// has loaded or a shorter one has played for a while; background.js decides what to do then. It also shows Kinora's card.
import { LONG } from './rules.js';
import { DEFAULTS, prefs } from './prefs.js';
import { videoKey } from './clues.js';

const LOOK = 2000;     // how often to look for a playing video and follow it
const DIG = 10000;     // how often, at most, to look inside closed-off parts of a page without a video
const REPORT = 10000;  // how often to say how far in it is
const RETELL = 6;      // how often to tell about a video that hasn't started: its name may come after it
const top = window === window.top;

let set = DEFAULTS;
const readSettings = () => prefs().then((p) => { set = p; }).catch(() => {});
readSettings();
chrome.storage.onChanged.addListener((changes) => {
  if (Object.keys(changes).some((k) => k in DEFAULTS)) readSettings();
  if (changes.held?.newValue && !document.hidden) askForCard();
});

// The name as players show it. These change when a site is redesigned; the page's title and data are read as well.
const PLAYER = {
  'netflix.com': ['[data-uia="video-title"] h4', '[data-uia="video-title"]', '[data-uia="video-title"] span'],
  'primevideo.com': ['.atvwebplayersdk-title-text', '.atvwebplayersdk-subtitle-text'],
  'amazon.': ['.atvwebplayersdk-title-text', '.atvwebplayersdk-subtitle-text'],
  'disneyplus.com': ['.title-field', '.subtitle-field', '[data-testid="title-field"]'],
  'hulu.com': ['[data-testid="metadata-title"]', '.PlayerMetadata__title', '.PlayerMetadata__subTitle'],
  'max.com': ['[data-testid="player-ux-asset-title"]', '[data-testid="player-ux-season-episode"]'],
  'hbomax.com': ['[data-testid="player-ux-asset-title"]', '[data-testid="player-ux-season-episode"]'],
  'tv.apple.com': ['.video-metadata__title', '.video-metadata__subtitle'],
  'peacocktv.com': ['.playback-metadata__container-title', '.playback-metadata__container-episode-metadata-info'],
  'paramountplus.com': ['.controls-manager .top-menu .title', '.player-title', '.subTitle'],
  'crunchyroll.com': ['.show-title-link', '.erc-current-media-info h1'],
  'tubitv.com': ['[data-id="videoPlayer-title"]'],
  'plex.tv': ['[data-testid="metadataTitleLink"]', '[data-testid="metadataYearLink"]'],
};

/** An element's words, with a space between its parts: "Dark" and "S1:E2" side by side aren't "DarkS1:E2". */
function text(el) {
  if (!el) return '';
  const words = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walk.nextNode() && words.length < 20) if (walk.currentNode.data.trim()) words.push(walk.currentNode.data.trim());
  return words.join(' ').replace(/\s+/g, ' ').slice(0, 200);
}
/** For any other player, and for those above once they've changed: short words near the video in something called a title. */
function labelsNear(v) {
  let box = v;
  for (let i = 0; i < 8 && box.parentElement && box.parentElement !== document.body; i++) box = box.parentElement;
  if (box === v) return [];
  const names = ['class', 'id', 'data-testid', 'data-uia', 'data-automation-id'].map((a) => `[${a}*="title" i]`).join();
  return [...new Set([...box.querySelectorAll(names)].slice(0, 40).filter((el) => !el.closest('button, a[href*="/title/"], [role="menu"], [role="dialog"], li')).map(text).filter((t) => t.length > 1 && t.length < 90))].slice(0, 4);
}
const meta = (name) => document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.content?.slice(0, 200) || '';
function playerNames() {
  const site = Object.keys(PLAYER).find((k) => location.hostname.includes(k));
  // Jellyfin and Emby run at any address.
  return (PLAYER[site] || ['.osdTitle', '.videoOsdTitle', '.vjs-title-bar-title', '.jw-title-primary']).map((q) => text(document.querySelector(q))).filter(Boolean);
}
// Most players show the name for a moment, at the start or when the mouse moves, so what they showed is kept with the video.
let shown = { player: [], labels: [] };
function keepNames() {
  const player = playerNames(), labels = labelsNear(video);
  if (player.length) shown.player = [...new Set(player)];
  if (labels.length) shown.labels = labels;
}
function readPage() {
  const host = location.hostname;
  const player = playerNames();
  const m = navigator.mediaSession?.metadata;
  return {
    host, path: location.pathname, href: location.href.slice(0, 2000), key: videoKey(location.href), title: document.title.slice(0, 200), siteName: meta('og:site_name'), ogTitle: meta('og:title'), ogType: meta('og:type'),
    h1: text(document.querySelector('h1')), player: player.length ? [...new Set(player)] : shown.player, labels: shown.labels, media: m ? { title: m.title, artist: m.artist, album: m.album } : {},
    ld: [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 10).map((x) => x.textContent).filter((x) => x.length < 200000),
  };
}

// ---------- finding the video ----------

let dug = 0;
/** Videos on the page, and inside the closed-off parts that some players are built in. */
function videos() {
  const found = [...document.querySelectorAll('video')];
  // Going through a whole page takes a while on a big one, so only now and then, and not in a tab nobody sees.
  if (found.length || document.hidden || Date.now() < dug) return found;
  const inside = (root, deep) => {
    for (const el of root.querySelectorAll('*')) {
      if (!el.localName.includes('-')) continue;
      const shadow = chrome.dom?.openOrClosedShadowRoot?.(el);
      if (!shadow) continue;
      found.push(...shadow.querySelectorAll('video'));
      if (deep < 4) inside(shadow, deep + 1);
    }
  };
  const began = performance.now();
  inside(document, 0);
  dug = Date.now() + Math.max(DIG, (performance.now() - began) * 1000); // never more than a thousandth of the time
  return found;
}
const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };

/**
 * Disney+ streams in a way that makes the video's own clock and length wrong; the right ones are on its progress bar.
 * How far apart they are is kept, for when the bar is taken away. of: the length on the bar, or 0.
 */
let bar = { off: 0, of: 0 };
function readBar(v) {
  if (!location.hostname.includes('disneyplus.com')) return;
  const el = document.querySelector('progress-bar');
  const slider = (el && chrome.dom?.openOrClosedShadowRoot?.(el) || el)?.querySelector('[aria-valuenow][aria-valuemax]');
  let now = Number(slider?.getAttribute('aria-valuenow')), max = Number(slider?.getAttribute('aria-valuemax'));
  if (max > 24 * 3600) { now /= 1000; max /= 1000; }
  if (max >= LONG && now >= 0) bar = { off: Math.abs(now - v.currentTime - bar.off) > 2 ? now - v.currentTime : bar.off, of: max };
}
const timeOf = (v) => (v === video ? v.currentTime + bar.off : v.currentTime);
const lengthOf = (v) => (v === video && bar.of) || v.duration;
const long = (v) => Number.isFinite(lengthOf(v)) && lengthOf(v) >= LONG; // a live stream has no end
const watchable = (v) => long(v) && !(v.muted && v.loop) && area(v) > 200 * 110;
/** Long enough to ask about before it plays. Not the previews that play under the mouse on YouTube's own lists. */
const loaded = (v) => long(v) && lengthOf(v) >= set.limit * 60 && (!/(^|\.)youtube\.com$/.test(location.hostname) || /^\/(watch|embed|live)/.test(location.pathname));
const barred = (v) => location.hostname.includes('disneyplus.com') && Boolean(document.querySelector('progress-bar')) && area(v) > 200 * 110; // its length is on the bar
const playing = (v) => !v.paused && !v.ended && v.readyState > 2;

let video = null, last = 0, length = 0, played = 0, told = 0, retold = 0, was = '', about = '';
function look() {
  if (!chrome.runtime?.id) { clearInterval(timer); return; } // the extension was updated or removed
  if (!video?.isConnected || !long(video) || !playing(video)) {
    const all = videos().sort((a, b) => area(b) - area(a));
    const next = all.find((v) => playing(v) && (watchable(v) || barred(v))) || (video?.isConnected && long(video) ? null : all.find(loaded));
    if (next && next !== video) { video = next; bar = { off: 0, of: 0 }; readBar(video); last = timeOf(next); played = 0; was = ''; }
  }
  if (video && !video.isConnected) { // they went to another page of an app that never really leaves its page
    if (was) tell('left');
    video = null;
  }
  if (video) readBar(video);
  if (!video || !long(video)) return;
  length = lengthOf(video);
  const page = videoKey(location.href) + video.currentSrc;
  if (page !== about) { about = page; played = 0; retold = 0; last = timeOf(video); was = ''; shown = { player: [], labels: [] }; }
  keepNames();
  const step = timeOf(video) - last;
  if (step > 0 && step < (LOOK / 1000) * 2.5 * Math.max(1, video.playbackRate)) played += step; // more than that is a jump
  last = timeOf(video);
  const state = video.ended ? 'ended' : playing(video) ? 'playing' : was && was !== 'loaded' ? 'paused' : 'loaded';
  if (state === 'loaded') { // in a tab nobody sees, the card would come and go unseen
    if (loaded(video) && !document.hidden && retold < RETELL && Date.now() - told >= (was ? REPORT : 0)) { retold++; tell(state); }
  } else if (state === 'playing' ? Date.now() - told >= REPORT || was !== state : was && was !== state) tell(state);
}
function tell(state) {
  told = Date.now();
  was = state;
  const message = { type: 'watch', state, at: state === 'left' ? last : timeOf(video), of: length, played, page: readPage() };
  played = 0;
  chrome.runtime.sendMessage(message).catch(() => {});
}
const timer = setInterval(look, LOOK);
addEventListener('pagehide', () => { if (video && was) { last = video.currentTime ? timeOf(video) : last; tell('left'); } });

// ---------- the card ----------

const url = chrome.runtime.getURL('card.html');
let frame = null;
/**
 * While something fills the screen, only what's inside it can be clicked. So the card goes inside a player that does,
 * in whichever frame that is; a bare video or a frame can't hold it, and then it waits until the screen is back.
 */
function place() {
  const full = document.fullscreenElement;
  if (full) return full.matches('video, iframe, object, embed') ? null : full;
  return top ? document.documentElement : null;
}
function close() { frame?.remove(); frame = null; }
/**
 * Returns whether the card is on screen from here, or 'later'. The page can't read what's in it.
 * calm: one that isn't worth covering a film for, so it waits until they leave full screen.
 */
function open(calm) {
  if (calm && document.fullscreenElement) { close(); return 'later'; }
  const into = place();
  if (!into) { close(); return false; }
  if (frame?.isConnected && frame.parentNode === into) return true;
  close();
  frame = document.createElement('iframe');
  frame.src = url;
  frame.title = 'Kinora';
  frame.popover = 'manual'; // above everything the page has, whatever its layers
  const [down, across] = set.corner.split(' ');
  frame.style.cssText = ['all:initial', 'display:block', 'position:fixed', `inset:${down === 'top' ? '16px' : 'auto'} ${across === 'right' ? '16px' : 'auto'} ${down === 'top' ? 'auto' : '16px'} ${across === 'right' ? 'auto' : '16px'}`, 'width:360px', 'max-width:calc(100vw - 32px)', 'height:0', 'border:0', 'border-radius:14px',
    'box-shadow:0 12px 40px rgb(0 0 0 / .5)', 'z-index:2147483647', 'color-scheme:normal', 'background:transparent', 'overflow:hidden'].map((x) => `${x}!important`).join(';');
  into.append(frame);
  try { frame.showPopover(); } catch { /* it still shows, in the page's own layers */ }
  return true;
}
addEventListener('message', (e) => {
  if (!frame || e.source !== frame.contentWindow) return;
  if (e.data?.kinoraClose) { close(); return; }
  if (!(e.data?.kinoraCard >= 0)) return;
  frame.style.setProperty('height', `${Math.min(e.data.kinoraCard, innerHeight - 32)}px`, 'important');
});
const askForCard = () => { if (top) chrome.runtime.sendMessage({ type: 'screen' }).catch(() => {}); }; // background.js knows whether there's a card to put back
document.addEventListener('fullscreenchange', () => {
  if (!place()) close();
  askForCard();
});
// Leaving the player often means leaving its page as well: the card that was waiting then comes on the next one.
if (top) chrome.storage.local.get('held').then(({ held }) => { if (held) askForCard(); }).catch(() => {});
chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m.type === 'read-page') reply(readPage());
  else if (m.type === 'open-card') reply(open(m.calm));
  else if (m.type === 'close-card') close();
  else if (m.type === 'seek' && video && Math.abs(lengthOf(video) - m.of) < 5) { video.currentTime = m.to - bar.off; video.play().catch(() => {}); } // not in an ad
});
