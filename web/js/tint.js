// The color of a film: the one that stands out most on its poster, set as --hue and --chroma on the part of the page
// about it. The stylesheet decides how dark or light it's shown (.film), so text on it is always easy to read.
import ready from './tints.js';

const KEY = 'kinora:tints';
const LIMIT = 400;
let known;
const tints = () => { try { known ||= new Map(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { known ||= new Map(); } return known; };
function remember(url, tint) {
  const all = tints();
  all.set(url, tint);
  while (all.size > LIMIT) all.delete(all.keys().next().value);
  try { localStorage.setItem(KEY, JSON.stringify([...all])); } catch { /* storage full: it's worked out again next time */ }
}

/** A small copy of a poster to read, about 6 KB, at an address of its own: the offline cache holds the poster itself in a form a page can't read. */
function tiny(url) {
  if (/^https:\/\/static\.tvmaze\.com\//.test(url)) return `${url}?tint`;
  const m = /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/[a-z]+)\/(?:thumb\/)?(\w\/\w\w\/([^/]+))(?:\/.*)?$/.exec(url || '');
  return m && !/\.(svg|tiff?)$/i.test(m[3]) ? `${m[1]}/thumb/${m[2]}/120px-${m[3]}` : '';
}

/** A poster's short key in tints.js: a hash of its file name, the same for every size of it. */
export function keyOf(url) {
  const m = /\/wikipedia\/[a-z]+\/(?:thumb\/)?\w\/\w\w\/([^/]+)/.exec(url || '');
  let n = 2166136261;
  for (const c of m ? m[1] : url || '') n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return (n >>> 0).toString(36);
}
const knownTint = (url) => url && (ready.get(keyOf(url)) || tints().get(url));

/** sRGB (0–255) to OKLCH, the color space where equal steps look equal. */
export function oklch(r, g, b) {
  const [lr, lg, lb] = [r, g, b].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(x, y), h: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 };
}

/** [hue, chroma] of the strongest color in RGBA pixels; chroma is near 0 for a black and white poster. */
export function tintOf(px) {
  const bins = Array.from({ length: 24 }, () => ({ w: 0, c: 0, x: 0, y: 0 }));
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const { l, c, h } = oklch(px[i], px[i + 1], px[i + 2]);
    n++;
    if (c < 0.035 || l < 0.18 || l > 0.95) continue;
    const bin = bins[Math.floor(h / 15) % 24], a = (h * Math.PI) / 180;
    bin.w += c; bin.c += c * c; bin.x += c * Math.cos(a); bin.y += c * Math.sin(a);
  }
  // Neighboring bins count together, so a color on the border between two isn't split.
  const near = (i) => [bins[(i + 23) % 24], bins[i], bins[(i + 1) % 24]];
  const weight = (i) => near(i).reduce((s, b) => s + b.w, 0);
  const best = near(bins.reduce((top, _, i) => (weight(i) > weight(top) ? i : top), 0));
  const sum = (k) => best.reduce((s, b) => s + b[k], 0);
  if (sum('w') / Math.max(1, n) < 0.004) return [0, 0];
  return [Math.round((Math.atan2(sum('y'), sum('x')) * 180 / Math.PI + 360) % 360), Math.round((sum('c') / sum('w')) * 1000) / 1000];
}

const wanted = new WeakMap(); // element -> the poster it should match now
const wear = (el, url, [hue, chroma]) => {
  if (wanted.get(el) !== url) return; // it has moved on to another film
  el.style.setProperty('--hue', hue);
  el.style.setProperty('--chroma', Math.min(0.075, chroma * 0.6).toFixed(3));
};

/** For a page with many at once: colored only if the color is already known, so nothing is fetched for it. */
export function tintIfKnown(el, urls) {
  const url = urls.find((u) => knownTint(u));
  return url ? tint(el, url) : el;
}

/** The color of a poster, or null when the image host turns the request down. */
export async function read(url) {
  const src = tiny(url);
  if (!src) return [0, 0];
  const load = (from) => new Promise((done, fail) => { const img = new Image(); img.crossOrigin = 'anonymous'; img.onload = () => done(img); img.onerror = fail; img.src = from; });
  // It turns down small copies when asked for several at once; the poster itself then does as well.
  const img = await load(src).catch(() => load(`${url}?tint`)).catch(() => null);
  if (!img) return null;
  try {
    const canvas = Object.assign(document.createElement('canvas'), { width: 30, height: 45 });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 30, 45);
    return tintOf(ctx.getImageData(0, 0, 30, 45).data);
  } catch { return null; /* this browser won't let a page read pixels */ }
}

/** Color an element after a poster. Until the poster is read, and if it can't be, the element stays neutral. */
export function tint(el, url) {
  wanted.set(el, url);
  const seen = knownTint(url);
  if (seen) { wear(el, url, seen); return el; }
  wear(el, url, [0, 0]);
  if (url) read(url).then((found) => { if (found) { remember(url, found); wear(el, url, found); } });
  return el;
}
