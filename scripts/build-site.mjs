// Static site for any plain web host (InfinityFree, GitHub Pages, Netlify...): the web app plus the bundled
// catalog, no server needed. Writes dist/site/ (upload its contents into the host's public folder, e.g. htdocs)
// and dist/kinora-site.zip.
//   npm run build:site
import { cp, rm, mkdir, readdir, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('web', 'dist/site', { recursive: true });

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
