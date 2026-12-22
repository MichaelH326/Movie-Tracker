#!/usr/bin/env node
// Reads the color of the best-known posters and portraits ahead of time, into web/js/tints.js, so their pages have
// it at once and don't depend on the image host. Everything else is read in the browser (web/js/tint.js).
// Run by hand after the catalog changes; it needs Playwright and takes about 15 minutes, to stay gentle on the host.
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
const queue = wanted.map((url) => ({ url, tries: 0 }));
let missed = 0;
for (const item of queue) { // a refused one goes to the back of the queue
  const res = await page.evaluate(async ({ url, have }) => {
    const { keyOf, tintOf } = await import('./js/tint.js');
    const key = keyOf(url);
    if (have.includes(key)) return { key, known: true };
    const answer = await fetch(url).catch(() => null);
    if (!answer?.ok) return { key };
    const ctx = Object.assign(document.createElement('canvas'), { width: 30, height: 45 }).getContext('2d');
    ctx.drawImage(await createImageBitmap(await answer.blob()), 0, 0, 30, 45);
    return { key, tint: tintOf(ctx.getImageData(0, 0, 30, 45).data) };
  }, { url: item.url, have: [...found.keys()] }).catch(() => ({}));
  if (res.known) continue;
  if (res.tint) {
    found.set(res.key, res.tint);
    if (found.size % 25 === 0) { save(); console.log(found.size, 'read'); }
  } else if (++item.tries < 4) queue.push(item); else missed++;
  await new Promise((done) => setTimeout(done, res.tint ? 700 : 3000));
}
save();
console.log(`${found.size} colors, ${missed} missed`);
await browser.close();
