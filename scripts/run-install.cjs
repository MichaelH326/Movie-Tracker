// Drives web/api/install.php on the live site from the deploy workflow. A real (headless) browser is used because
// InfinityFree answers scripted clients with a JavaScript check first; once the page has passed it, same-origin
// fetch() calls go straight through. ?stay keeps the app from moving to https meanwhile. Runs only when the uploaded data version differs from the live one.
//   SITE=http://kinora.xo.je TOKEN=… node scripts/run-install.cjs
const { chromium } = require('playwright');

(async () => {
  const site = process.env.SITE, token = process.env.TOKEN;
  if (!site || !token) throw new Error('SITE and TOKEN are required');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(site + '/?stay', { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(3000);
  const call = (step) => page.evaluate(async ([t, s]) => {
    const r = await fetch(`api/install.php?token=${encodeURIComponent(t)}&step=${s}`, { cache: 'no-store' });
    const text = await r.text();
    try { return { status: r.status, body: JSON.parse(text) }; } catch { return { status: r.status, body: { error: text.slice(0, 200) } }; }
  }, [token, String(step)]);
  const step = async (s) => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const res = await call(s).catch((e) => ({ status: 0, body: { error: e.message } }));
      if (res.status === 200 && res.body.ok) return res.body;
      console.log(`  step ${s}, attempt ${attempt}: ${res.status} ${String(res.body.error || '').slice(0, 160)}`);
      await page.goto(site + '/?stay', { waitUntil: 'load', timeout: 60000 }).catch(() => {}); // pass the host's check again
      await page.waitForTimeout(3000 * attempt);
    }
    throw new Error(`Install step ${s} failed three times; the live catalog is unchanged.`);
  };

  // The status answer must be the installer's JSON. Anything else (often the host's JavaScript check, served again
  // when its cookie lapses) means: pass the check again and ask once more. Never guess "up to date".
  let status;
  for (let attempt = 1; attempt <= 3; attempt++) {
    status = await call('status').catch((e) => ({ status: 0, body: { error: e.message } }));
    if (status.status === 200 && typeof status.body.uploaded === 'string') break;
    console.log(`  status, attempt ${attempt}: ${status.status} ${String(status.body.error || JSON.stringify(status.body)).slice(0, 160)}`);
    await page.goto(site + '/?stay', { waitUntil: 'load', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(4000 * attempt);
  }
  if (status.status !== 200 || typeof status.body.uploaded !== 'string') throw new Error('install.php never gave a usable status; the live catalog is unchanged.');
  const { live, uploaded, chunks } = status.body;
  console.log(`Live catalog: ${live || 'none'}; uploaded: ${uploaded} (${chunks} chunks)`);
  if (live === uploaded) console.log('Already up to date.');
  else {
    const t0 = Date.now();
    await step(0);
    for (let i = 1; i <= chunks; i++) {
      const r = await step(i);
      console.log(`  chunk ${i}/${chunks}: ${r.statements} statements`);
    }
    const done = await step('finish');
    console.log(`Catalog ${done.version} is live (${Math.round((Date.now() - t0) / 1000)}s).`);
  }
  // The day's new films (scripts/fresh.mjs), when this run made them. Without them the catalog is a day older, no more.
  if (process.env.FRESH === 'true') {
    const r = await step('fresh').catch((e) => { console.log(`::warning::New films weren't added: ${e.message}`); return null; });
    if (r) console.log(r.same ? 'No news about films since the last run.' : `New films added: ${r.added}.`);
  }
  await browser.close();
})().catch((e) => { console.error(`::error::${e.message}`); process.exit(1); });
