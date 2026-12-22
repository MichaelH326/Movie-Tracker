#!/usr/bin/env node
// Reads the color of the best-known posters and portraits ahead of time, into web/js/tints.js, so their pages have
// it at once and don't depend on the image host. Everything else is read in the browser (web/js/tint.js).
// Run by hand after the catalog changes; it needs Playwright and takes up to an hour, to stay gentle on the host.
//   python3 -m http.server 5002 -d web &   node scripts/build-tints.mjs [http://localhost:5002] [how many]
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const base = process.argv[2] || 'http://localhost:5002';
const most = Number(process.argv[3] || 700);
const root = new URL('../web/', import.meta.url);
const out = new URL('js/tints.js', root);
const snap = JSON.parse(readFileSync(new URL('data/snapshot.json', root), 'utf8'));
const popular = (list) => list.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
const films = popular(snap.titles.filter((t) => t.poster && t.type === 'movie'));
const shows = popular(snap.titles.filter((t) => t.poster && t.type === 'tv')).slice(0, 80);
const rated = snap.titles.filter((t) => t.poster && t.rating && t.type === 'movie').sort((a, b) => b.rating - a.rating).slice(0, 100);
const people = snap.people.filter((p) => p.photo).slice(0, 60);
// The likeliest to be seen come first, so stopping early still helps.
const wanted = [...new Set([...films.slice(0, 100).map((t) => t.poster), ...people.map((p) => p.photo), ...[...rated, ...shows, ...films].map((t) => t.poster)])].slice(0, most);

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(base);
const found = new Map(existsSync(out) ? await page.evaluate(async () => [...(await import('./js/tints.js')).default]) : []);
const save = () => writeFileSync(out, `// Made by scripts/build-tints.mjs: a poster's short key (tint.js), its hue and its chroma in thousandths.\nexport default new Map('${
  [...found].map(([k, [h, c]]) => `${k}.${h.toString(36)}.${Math.round(c * 1000).toString(36)}`).join(' ')
}'.split(' ').map((x) => { const [k, h, c] = x.split('.'); return [k, [parseInt(h, 36), parseInt(c, 36) / 1000]]; }));\n`);
let wait = 500, misses = 0;
for (const url of wanted) {
  if (found.has(await page.evaluate(async (u) => (await import('./js/tint.js')).keyOf(u), url))) continue;
  const res = await page.evaluate(async (u) => { const t = await import('./js/tint.js'); return { key: t.keyOf(u), tint: await t.read(u) }; }, url).catch(() => null);
  if (!res) continue;
  if (res.tint) { found.set(res.key, res.tint); wait = Math.max(400, wait - 50); } else { misses++; wait = Math.min(8000, wait * 2); }
  if (found.size % 25 === 0) { save(); console.log(found.size, 'read,', misses, 'refused'); }
  await new Promise((r) => setTimeout(r, wait));
}
save();
console.log(`${found.size} colors, ${misses} refused`);
await browser.close();
