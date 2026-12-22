// Copies the web app into extension/app so the popup and full-page app share one codebase.
// Load the `extension/` folder as an unpacked extension after running `npm run build:ext`.
import { cp, rm } from 'node:fs/promises';

await rm('extension/app', { recursive: true, force: true });
await cp('web', 'extension/app', { recursive: true, filter: (src) => !src.endsWith('sw.js') && !/[\/\\]vendor($|[\/\\])/.test(src) });
console.log('Built extension/app from web/. Load the extension/ folder via chrome://extensions → Load unpacked.');
