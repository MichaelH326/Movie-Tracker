// Asks the live site's catalog API for its totals and fails unless they match the catalog in this repository.
// Without this, a broken API goes unnoticed: the app quietly falls back to its small bundled catalog. A real
// (headless) browser is used because InfinityFree answers scripted clients with a JavaScript check first.
//   SITE=http://kinora.xo.je node scripts/check-live.cjs
const { chromium } = require('playwright');
const { counts } = require('../catalog/mysql/manifest.json');

(async () => {
  const site = process.env.SITE;
  if (!site) throw new Error('SITE is required');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  let problem = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    // Loading the page passes the host's check; same-origin requests then go straight through.
    await page.goto(site + '/', { waitUntil: 'load', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(3000 * attempt);
    const res = await page.evaluate(async () => {
      const r = await fetch('/api/meta', { cache: 'no-store' });
      return { status: r.status, text: await r.text() };
    }).catch((e) => ({ status: 0, text: '', error: e.message }));
    let meta = null;
    try { meta = JSON.parse(res.text); } catch { /* reported below */ }
    if (res.status === 200 && meta?.counts) {
      const total = Object.values(meta.counts).reduce((a, b) => a + b, 0);
      if (total === counts.titles) {
        console.log(`The full catalog is live: ${total} titles.`);
        await browser.close();
        return;
      }
      problem = `it has ${total} titles, expected ${counts.titles}`;
    } else if (res.error) problem = res.error;
    else problem = `status ${res.status}, ${res.text ? `"${res.text.slice(0, 160)}"` : 'an empty page'}`;
    console.log(`  /api/meta, attempt ${attempt}: ${problem}`);
  }
  await browser.close();
  throw new Error(`The catalog API isn't working, so the site is showing only its small bundled catalog. /api/meta: ${problem}`);
})().catch((e) => { console.error(`::error::${e.message.replace(/\s+/g, ' ')}`); process.exit(1); });
