// Bundles the parts of Firebase that Kinora uses into one file.
//   npm run build:firebase   writes web/vendor/firebase.js, for running the app from web/ (not in git)
// The site build calls bundleFirebase() itself.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const bundleFirebase = (outfile) => build({
  entryPoints: [fileURLToPath(new URL('firebase-parts.js', import.meta.url))], outfile, bundle: true, format: 'esm', minify: true,
  target: ['safari16.4', 'chrome111', 'firefox113'], legalComments: 'none', logLevel: 'warning',
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await bundleFirebase('web/vendor/firebase.js');
  console.log('Built web/vendor/firebase.js');
}
