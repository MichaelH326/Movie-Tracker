// Builds the browser extension into dist/extension/ (load it with chrome://extensions → Load unpacked) and
// dist/kinora-extension.zip.
//   npm run build:ext
//   KINORA_SITE=http://localhost:8787 npm run build:ext    for a Kinora on this computer
import { cp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const LIVE = 'https://kinora.xo.je';
const site = (process.env.KINORA_SITE || LIVE).replace(/\/+$/, '');
const out = 'dist/extension';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const options = { bundle: true, outdir: out, target: ['chrome116'], legalComments: 'none', logLevel: 'warning', define: { __SITE__: JSON.stringify(site) } };
await build({ ...options, format: 'esm', entryPoints: ['background', 'card', 'popup', 'options'].map((x) => `extension/src/${x}.js`) });
// Scripts that run in pages, and before a page is ready, can't be modules.
await build({ ...options, format: 'iife', entryPoints: ['watch', 'bridge', 'imdb', 'frame'].map((x) => `extension/src/${x}.js`), logOverride: { 'empty-import-meta': 'silent' } });

for (const f of ['card.html', 'popup.html', 'options.html', 'frame.html', 'ask.css', 'popup.css', 'options.css', 'imdb.css', 'icons']) await cp(`extension/${f}`, `${out}/${f}`, { recursive: true });
await cp('web/css', `${out}/css`, { recursive: true });
await cp('web/fonts', `${out}/fonts`, { recursive: true });
const manifest = await readFile('extension/manifest.json', 'utf8');
// Match patterns leave out the port.
await writeFile(`${out}/manifest.json`, manifest.replaceAll(LIVE, site.replace(/:\d+$/, '')));

await rm('dist/kinora-extension.zip', { force: true });
execFileSync('zip', ['-qr', '../kinora-extension.zip', '.'], { cwd: out });
console.log(`${out} for ${site}, and dist/kinora-extension.zip. Load the folder via chrome://extensions → Load unpacked.`);
