// Static site for any plain web host (InfinityFree, GitHub Pages, Netlify...): the web app plus the bundled
// catalog, no server needed. Writes dist/site/ (upload its contents into the host's public folder, e.g. htdocs)
// and dist/kinora-site.zip.
//   npm run build:site
import { cp, rm, mkdir, readdir, stat, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('web', 'dist/site', { recursive: true });

// Cache busting. Some hosts (InfinityFree among them) tell browsers to keep .js and .css for 30 days whatever the
// site asks, so an update can leave a visitor with a mix of old and new modules and a blank page. Every reference to
// a script, the stylesheet and the catalog gets ?v=<build id>, so each deploy is fetched fresh as a whole.
const sources = [];
async function collect(dir) {
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) await collect(p);
    else sources.push(p);
  }
}
await collect('dist/site');
const hash = createHash('sha1');
for (const p of sources.sort()) hash.update(p).update(await readFile(p));
const v = hash.digest('hex').slice(0, 10);
for (const p of sources.filter((f) => f.endsWith('.js') && !f.endsWith('sw.js'))) {
  const code = await readFile(p, 'utf8');
  // static imports, re-exports and dynamic import() of relative modules
  await writeFile(p, code.replace(/((?:from|import)\s*\(?\s*)(['"])(\.{1,2}\/[^'"?]+\.js)\2/g, `$1$2$3?v=${v}$2`));
}
// Stamp every script and stylesheet with the build id, so each deploy re-sends them all (a file that once arrived
// broken on the host can't linger because its content looked unchanged).
for (const p of sources.filter((f) => /\.(js|css)$/.test(f))) {
  const code = await readFile(p, 'utf8');
  await writeFile(p, `/* Kinora build ${v} */\n${code}`);
}
// Each build's scripts and stylesheet live in their own folder, assets/<build id>/, so a deploy only ever writes new
// file names. Free hosts can keep a file broken after a failed transfer, and some caches ignore query strings; neither
// can touch a file name that didn't exist before. Old build folders are removed by the deploy workflow.
const A = `assets/${v}`;
await mkdir(`dist/site/${A}`, { recursive: true });
for (const d of ['js', 'css']) { await cp(`dist/site/${d}`, `dist/site/${A}/${d}`, { recursive: true }); await rm(`dist/site/${d}`, { recursive: true }); }
// The bundled catalog stays at the site root: three folders further up from assets/<id>/js/.
const apiJs = `dist/site/${A}/js/api.js`;
const apiCode = await readFile(apiJs, 'utf8');
if (!apiCode.includes("'../data/snapshot.json'")) throw new Error('snapshot path in api.js not found');
await writeFile(apiJs, apiCode.replaceAll("'../data/", "'../../../data/")); // snapshot.json, trending.json
// The offline cache lists the app files by path.
const sw = await readFile('dist/site/sw.js', 'utf8');
await writeFile('dist/site/sw.js', sw.replace(/'(js|css)\//g, `'${A}/$1/`).replace(/const CACHE = '([^']+)'/, `const CACHE = '$1-${v}'`));
const html = await readFile('dist/site/index.html', 'utf8');
await writeFile('dist/site/index.html', html
  .replace(/(href|src)="((?:css|js)\/[^"?]+\.(?:css|js))"/g, `$1="${A}/$2"`)
  // Without the PHP catalog API (KINORA_API=1 when the deploy has database credentials), tell the app there's no
  // server beside it, so it goes straight to the bundled catalog.
  .replace('</title>', process.env.KINORA_API === '1' ? '</title>' : '</title>\n  <meta name="kinora-static" content="1">'));
// Never ship a local database config, or catalog data meant for the separate upload step.
await rm('dist/site/api/config.php', { force: true });
for (const f of await readdir('dist/site/api/data').catch(() => [])) if (f !== '.htaccess') await rm(`dist/site/api/data/${f}`, { force: true });
console.log(`build id ${v} (assets in ${A}/)`);

let files = 0, bytes = 0, biggest = ['', 0];
async function walk(dir) {
  for (const name of await readdir(dir)) {
    const p = join(dir, name); const s = await stat(p);
    if (s.isDirectory()) await walk(p);
    else { files++; bytes += s.size; if (s.size > biggest[1]) biggest = [p, s.size]; }
  }
}
await walk('dist/site');
// Shared hosts often cap single files (InfinityFree: 10 MB).
if (biggest[1] > 10 * 1024 * 1024) console.warn(`warning: ${biggest[0]} is over 10 MB; some free hosts will refuse it`);
try {
  execFileSync('zip', ['-qr', '../kinora-site.zip', '.'], { cwd: 'dist/site' });
  console.log(`dist/site: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB (largest: ${biggest[0].replace('dist/site/', '')}, ${(biggest[1] / 1024 / 1024).toFixed(1)} MB)`);
  console.log('dist/kinora-site.zip: upload and extract into your host\'s public folder (htdocs on InfinityFree).');
} catch {
  console.log(`dist/site: ${files} files; zip not available, upload the folder's contents directly.`);
}
