// Static site for any plain web host (InfinityFree, GitHub Pages, Netlify...): the web app plus the bundled
// catalog, no server needed. Writes dist/site/ (upload its contents into the host's public folder, e.g. htdocs)
// and dist/kinora-site.zip.
//   npm run build:site
import { cp, rm, mkdir, readdir, stat, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { build, transform } from 'esbuild';
import { bundleFirebase } from './build-firebase.mjs';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('web', 'dist/site', { recursive: true });

// The app's modules become one minified script. As separate files, a phone waited on some 25 requests in four waves
// before anything showed, and every file was one more that the host could deliver empty.
await build({
  entryPoints: ['web/js/main.js'], outfile: 'dist/bundle/main.js', bundle: true, format: 'esm', minify: true,
  target: ['safari16.4', 'chrome111', 'firefox113'], legalComments: 'none', logLevel: 'warning',
});
const modules = (await readdir('web/js', { recursive: true })).filter((f) => f.endsWith('.js')).map((f) => `js/${f.replaceAll('\\', '/')}`);
const boot = (await readFile('web/js/boot.js', 'utf8')).trim();
let main = await readFile('dist/bundle/main.js', 'utf8');
// Firebase stays a file of its own, beside the script: only people who sign in download it.
await bundleFirebase('dist/bundle/firebase.js');
const firebase = await readFile('dist/bundle/firebase.js', 'utf8');
let { code: css } = await transform(await readFile('web/css/app.css', 'utf8'), { loader: 'css', minify: true, target: ['safari16.4', 'chrome111', 'firefox113'] });
await rm('dist/bundle', { recursive: true });

// The scripts live in a folder named after their contents, assets/<build id>/. A deploy only ever writes
// new file names, so nobody gets a mix of old and new files, a file the host once stored broken can't linger, and
// browsers may keep them for good. Old build folders are removed by the deploy workflow.
const v = createHash('sha1').update(main).update(css).update(firebase).digest('hex').slice(0, 10);
const A = `assets/${v}`;
const swap = (text, from, to, what) => {
  if (!text.includes(from)) throw new Error(`build-site: ${what} not found`);
  return text.replaceAll(from, to);
};
// Data and fonts stay at the site root: up from assets/<id>/js/ and assets/<id>/css/.
main = swap(main, '../data/', '../../../data/', 'the data path in api.js');
main = swap(main, '../vendor/firebase.js', './firebase.js', 'the Firebase path in account.js');
// The styles go inside index.html: a phone then shows the page without waiting for a second file. They name the fonts from
// the site root, and api/open.php puts a / in front for pages a level down.
css = swap(css, '../fonts/', 'fonts/', 'the font path in app.css');
css = swap(css, '../icons/', 'icons/', 'the poster wall in app.css').trim();
if (/<\/style|<!--/i.test(css)) throw new Error('build-site: app.css would end its place in index.html early');
await rm('dist/site/vendor', { recursive: true, force: true }); // a local copy for running from web/
for (const d of ['js', 'css']) await rm(`dist/site/${d}`, { recursive: true });
await mkdir(`dist/site/${A}/js`, { recursive: true });
await writeFile(`dist/site/${A}/js/main.js`, `/* Kinora build ${v} */\n${main}`);
await writeFile(`dist/site/${A}/js/firebase.js`, firebase);
await writeFile('dist/site/assets/.htaccess', `# These names change with their contents, so browsers can keep the files.
<IfModule mod_headers.c>
  <FilesMatch "\\.(js|css)$">
    Header set Cache-Control "public, max-age=31536000, immutable"
  </FilesMatch>
</IfModule>
`);

// The offline cache lists the app's files: one script now instead of its modules.
let sw = await readFile('dist/site/sw.js', 'utf8');
for (const m of modules) sw = swap(sw, `'${m}'`, m === 'js/main.js' ? `'${A}/js/main.js'` : '', `${m} in sw.js`);
sw = swap(sw, `'css/app.css'`, '', 'the stylesheet in sw.js').replace(/const SHELL = \[([^\]]*)\]/, (_, list) => `const SHELL = [${list.split(',').map((x) => x.trim()).filter(Boolean).join(', ')}]`);
await writeFile('dist/site/sw.js', sw.replace(/const CACHE = '([^']+)'/, `const CACHE = '$1-${v}'`));

let html = await readFile('dist/site/index.html', 'utf8');
html = swap(html, '<link rel="stylesheet" href="css/app.css">', '<!--styles-->', 'the stylesheet in index.html').replace('<!--styles-->', () => `<style>${css}</style>`);
html = swap(html, 'src="js/main.js"', `src="${A}/js/main.js"`, 'the script in index.html');
html = swap(html, '<script src="js/boot.js"></script>', '<!--boot-->', 'boot.js in index.html').replace('<!--boot-->', () => `<script>\n${boot}\n</script>`);
// Only the site's own scripts run, whatever text ends up on a page: the two files, the one above by its fingerprint, and
// Google's, which signing in needs. It's in the page because the host may not send headers.
const allowed = `'self' 'sha256-${createHash('sha256').update(`\n${boot}\n`).digest('base64')}' https://apis.google.com https://www.google.com https://www.gstatic.com`;
html = swap(html, '<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="script-src ${allowed}; object-src 'none'; base-uri 'self'">`, 'the charset in index.html');
// The site's own address (KINORA_URL, like https://kinora.xo.je), for search engines and link previews. Every page names it,
// so http and https count as one site. robots.txt points to the list of pages, which needs the PHP API (web/api/open.php).
const home = (process.env.KINORA_URL || '').replace(/\/+$/, '');
if (home) {
  const app = { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Kinora', url: `${home}/`, applicationCategory: 'EntertainmentApplication', operatingSystem: 'Any', offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' } };
  html = swap(html, '<!--/about-->', `<link rel="canonical" href="${home}/">
  <meta property="og:url" content="${home}/"><meta property="og:image" content="${home}/icons/share.png"><meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">${JSON.stringify(app)}</script>
  <!--/about-->`, 'the page description in index.html');
}
await writeFile('dist/site/robots.txt', `# Search engines run the app to read a page, so the catalog API stays open to them.
User-agent: *
Disallow: /api/sync
Disallow: /api/poll
Disallow: /api/watched
Disallow: /api/calendar/
Disallow: /api/install.php
Disallow: /api/backup.php
${home && process.env.KINORA_API === '1' ? `\nSitemap: ${home}/sitemap.xml\n` : ''}`);
// Without the PHP catalog API (KINORA_API=1 when the deploy has database credentials), tell the app there's no
// server beside it, so it goes straight to the bundled catalog.
if (process.env.KINORA_API !== '1') html = html.replace('</title>', '</title>\n  <meta name="kinora-static" content="1">');
await writeFile('dist/site/index.html', html);
// Never ship a local database config, or catalog data meant for the separate upload step.
await rm('dist/site/api/config.php', { force: true });
for (const f of await readdir('dist/site/api/cache').catch(() => [])) if (f !== '.htaccess') await rm(`dist/site/api/cache/${f}`, { force: true });
for (const f of await readdir('dist/site/api/data').catch(() => [])) if (f !== '.htaccess') await rm(`dist/site/api/data/${f}`, { recursive: true, force: true });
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
