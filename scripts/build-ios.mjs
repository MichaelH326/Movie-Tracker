// The pages that go inside the iPhone app: the built site without what only a web server or browser needs. Writes ios/www/,
// which Xcode copies into the app.
//   npm run build:ios
import { cp, rm, readFile, writeFile } from 'node:fs/promises';

process.env.KINORA_API = '1'; // the app passes /api on to Kinora's server (ios/Kinora/Site.swift)
delete process.env.KINORA_URL; // the site's own address in the page is for search engines
await import('./build-site.mjs');

const WEB_ONLY = /^(api|sw\.js|robots\.txt|manifest\.webmanifest|icons\/(share|app-192|icon-512|apple-touch-icon)\.png|google[0-9a-f]+\.html|(.*\/)?\.htaccess)$/;
await rm('ios/www', { recursive: true, force: true });
await cp('dist/site', 'ios/www', { recursive: true, filter: (from) => !WEB_ONLY.test(from.replaceAll('\\', '/').replace(/^dist\/site\/?/, '')) });
const html = await readFile('ios/www/index.html', 'utf8');
await writeFile('ios/www/index.html', html.replace(/\s*<link rel="(manifest|apple-touch-icon)"[^>]*>/g, ''));
console.log('ios/www: the pages for the app. Now open ios/Kinora.xcodeproj in Xcode.');
