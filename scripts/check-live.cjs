// Opens the live site and fails unless the app starts and its catalog API has at least the titles of the catalog in
// this repository (the daily update adds more, see fresh.mjs). An empty script leaves a blank page that still answers 200, and with a broken API the app quietly
// falls back to its small bundled catalog, so neither shows up otherwise. A real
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
    // Loading the page passes the host's check; same-origin requests then go straight through. ?stay keeps the app from
    // moving to https in between (js/move.js).
    await page.goto(site + '/?stay', { waitUntil: 'load', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(3000 * attempt);
    const started = await page.evaluate(() => document.body.innerText.trim().length > 0 && !!document.getElementById('app')?.children.length).catch(() => false);
    if (!started) {
      problem = 'the page is blank, the app did not start';
      console.log(`  attempt ${attempt}: ${problem}`);
      continue;
    }
    const res = await page.evaluate(async () => {
      const r = await fetch('/api/meta', { cache: 'no-store' });
      return { status: r.status, text: await r.text() };
    }).catch((e) => ({ status: 0, text: '', error: e.message }));
    let meta = null;
    try { meta = JSON.parse(res.text); } catch { /* reported below */ }
    if (res.status === 200 && meta?.counts) {
      const total = Object.values(meta.counts).reduce((a, b) => a + b, 0);
      if (total >= counts.titles) {
        console.log(`The full catalog is live: ${total} titles.`);
        await browser.close();
        return;
      }
      problem = `/api/meta has ${total} titles, expected at least ${counts.titles}`;
    } else if (res.error) problem = `/api/meta: ${res.error}`;
    else problem = `/api/meta: status ${res.status}, ${res.text ? `"${res.text.slice(0, 160)}"` : 'an empty page'}`;
    console.log(`  attempt ${attempt}: ${problem}`);
  }
  await browser.close();
  throw new Error(`The live site isn't working properly: ${problem}`);
})().catch((e) => { console.error(`::error::${e.message.replace(/\s+/g, ' ')}`); process.exit(1); });
