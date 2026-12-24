// Backs up the libraries people keep on the live site, and puts them back. Run by .github/workflows/backup.yml.
//   node scripts/backup.mjs             save a new backup, check it, and remove those older than 30 days
//   RESTORE=latest (or a file name)     put back the libraries that are missing from the site (web/api/backup.php)
//   LOST=true                           with RESTORE, after losing the whole database: also replace libraries started since
// Needs SITE, MYSQL_PASSWORD, GITHUB_REPOSITORY and GITHUB_TOKEN, and playwright when it talks to the real site.
//
// Backups are files on a draft release of this repository, "Library backups", which only people who can write to the
// repository can see. These are people's private libraries, so each file is also encrypted, with BACKUP_PASSWORD, or with
// MYSQL_PASSWORD if that isn't set. Nothing about anyone is ever printed: the logs only have counts.
import { createHash, createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const KEEP_DAYS = 30; // as the privacy page says (web/js/views/privacy.js)
const RELEASE = 'library-backups';
const MAGIC = Buffer.from('KINORA1\n');
const SEND_BYTES = 2 * 1024 * 1024;

// ---------- the file: MAGIC, salt (16), iv (12), tag (16), then gzipped JSON under AES-256-GCM ----------

export function lock(backup, password) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32), iv);
  const body = Buffer.concat([c.update(gzipSync(JSON.stringify(backup))), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

/** Opens a backup with whichever of the passwords fits. */
export function unlock(file, passwords) {
  if (file.length < 52 || !file.subarray(0, 8).equals(MAGIC)) throw new Error("This file isn't a Kinora backup.");
  for (const password of passwords.filter(Boolean)) {
    const d = createDecipheriv('aes-256-gcm', scryptSync(password, file.subarray(8, 24), 32), file.subarray(24, 36));
    d.setAuthTag(file.subarray(36, 52));
    let plain;
    try { plain = Buffer.concat([d.update(file.subarray(52)), d.final()]); } catch { continue; }
    return JSON.parse(gunzipSync(plain));
  }
  throw new Error('None of the passwords opens this backup, or the file is damaged. Set BACKUP_PASSWORD to the one it was made with.');
}

// ---------- the site: call(body) posts to api/backup.php and gives its answer ----------

export async function readLibraries(call) {
  const taken = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const rows = [];
  let total = 0;
  for (let after = ''; after !== null;) {
    const r = await call({ after });
    if (!Array.isArray(r.rows) || (r.next !== null && !(r.next > after))) throw new Error("The site's answer isn't a list of libraries.");
    if (after === '') total = r.total;
    rows.push(...r.rows);
    after = r.next;
  }
  // Rows are never removed from the table, only emptied, so there can't be fewer than at the start.
  if (rows.length < total) throw new Error(`Only ${rows.length} of ${total} libraries arrived.`);
  return { v: 1, taken, rows };
}

/** How many libraries there are, and how many aren't whole. What's in them doesn't count: anyone can save nonsense under a sync code. */
export function count({ rows }) {
  const saved = rows.filter((r) => r.data !== null);
  const damaged = saved.filter((r) => {
    try { gunzipSync(Buffer.from(r.data, 'base64')); return false; } catch { return true; }
  });
  return { saved: saved.length, damaged: damaged.length };
}

export async function putBack(call, { rows, taken }, lost) {
  const sum = { put: 0, kept: 0 };
  for (let i = 0; i < rows.length;) {
    const batch = [];
    for (let bytes = 0; i < rows.length && batch.length < 200 && (!batch.length || bytes + (rows[i].data?.length || 0) <= SEND_BYTES); i++) {
      batch.push(rows[i]);
      bytes += rows[i].data?.length || 0;
    }
    const r = await call({ restore: batch, taken, lost });
    sum.put += r.put;
    sum.kept += r.kept;
  }
  return sum;
}

/** A real (headless) browser, because the host answers scripted clients with a JavaScript check first (see run-install.cjs). */
async function openSite(site, password) {
  const { chromium } = (await import('playwright')).default;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const visit = (wait) => page.goto(site, { waitUntil: 'load', timeout: 60000 }).catch(() => {}).then(() => page.waitForTimeout(wait));
  const token = createHash('sha256').update(`kinora-backup:${password}`).digest('hex');
  await visit(3000);
  const call = async (body) => {
    for (let attempt = 1; ; attempt++) {
      const res = await page.evaluate(async (text) => {
        const r = await fetch('/api/backup.php', { method: 'POST', body: text, cache: 'no-store' });
        return { status: r.status, text: await r.text() };
      }, JSON.stringify({ ...body, token })).catch((e) => ({ status: 0, text: e.message }));
      let out = null;
      try { out = JSON.parse(res.text); } catch { /* the host's check, or a cut-off answer */ }
      if (res.status === 200 && out) return out;
      const why = out?.error || (res.status ? 'not an answer from Kinora' : 'no answer');
      console.log(`  attempt ${attempt}: ${res.status} ${String(why).slice(0, 160)}`);
      if (attempt === 4) throw new Error(`The site didn't answer: ${res.status} ${String(why).slice(0, 160)}`);
      await visit(4000 * attempt);
    }
  };
  return { call, close: () => browser.close() };
}

// ---------- where backups are kept ----------

export function openShelf({ repo, token, api = 'https://api.github.com' }) {
  const ask = async (url, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(url.startsWith('http') ? url : `${api}/repos/${repo}${url}`,
      { method, body, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', ...headers }, signal: AbortSignal.timeout(300000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} to ${method} for the backups.`);
    return res;
  };
  const find = async () => {
    for (let page = 1; ; page++) {
      const list = await (await ask(`/releases?per_page=100&page=${page}`)).json();
      const it = list.find((r) => r.tag_name === RELEASE);
      if (it) {
        // Published by mistake, it would be there for everyone who can read the repository.
        if (!it.draft) throw new Error('The release "Library backups" is no longer a draft. Turn it back into one, or delete it.');
        return it;
      }
      if (list.length < 100) return null;
    }
  };
  return {
    /** Newest first. Names carry the time they were made. */
    async list() {
      const release = await find();
      if (!release) return [];
      const all = [];
      for (let page = 1; all.length === (page - 1) * 100; page++) all.push(...await (await ask(`/releases/${release.id}/assets?per_page=100&page=${page}`)).json());
      return all.filter((a) => a.state === 'uploaded' && /^libraries-.*\.kinora$/.test(a.name)).sort((a, b) => (a.name < b.name ? 1 : -1));
    },
    async add(name, label, file) {
      const release = await find() || await (await ask('/releases', { method: 'POST', body: JSON.stringify({ tag_name: RELEASE, name: 'Library backups', draft: true,
        body: 'Encrypted daily copies of the libraries people keep on Kinora. Made by the "Back up libraries" workflow. Keep this a draft, and do not delete it. README, "Backups", says how to restore one.' }) })).json();
      const url = `${release.upload_url.replace(/\{.*$/, '')}?name=${encodeURIComponent(name)}&label=${encodeURIComponent(label)}`;
      return (await ask(url, { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' } })).json();
    },
    get: async (asset) => Buffer.from(await (await ask(asset.url, { headers: { accept: 'application/octet-stream' } })).arrayBuffer()),
    remove: (asset) => ask(asset.url, { method: 'DELETE' }),
  };
}

// ---------- the two jobs ----------

export async function save({ call, shelf, passwords, log = console.log }) {
  const backup = await readLibraries(call);
  const { saved, damaged } = count(backup);
  const before = await shelf.list();
  const nameAt = (taken) => `libraries-${taken.replace(' ', '-').replaceAll(':', '')}.kinora`;
  const name = nameAt(backup.taken);
  const asset = await shelf.add(name, `${saved} libraries`, lock(backup, passwords.find(Boolean)));

  // A backup counts once it has been fetched again and opened.
  try {
    if (JSON.stringify(unlock(await shelf.get(asset), passwords)) !== JSON.stringify(backup)) throw new Error("it isn't the same as what was sent");
  } catch (e) {
    await shelf.remove(asset);
    throw new Error(`The new backup couldn't be used, so it was removed: ${e.message}`);
  }
  log(`Saved and checked ${name}: ${saved} libraries.`);

  // Something may be wrong with the site. Then the older backups are the ones that matter, so none is removed.
  if (damaged) throw new Error(`${damaged} of ${saved} libraries on the site can't be read. Older backups were kept.`);
  const most = Math.max(0, ...before.map((a) => parseInt(a.label, 10) || 0));
  if (most && (saved === 0 || (saved < most / 2 && most - saved >= 5))) {
    throw new Error(`The site has ${saved} libraries, and an earlier backup has ${most}. Older backups were kept. If nothing is wrong, delete the ones with more.`);
  }
  const limit = nameAt(new Date(Date.parse(`${backup.taken.replace(' ', 'T')}Z`) - KEEP_DAYS * 86400000).toISOString().slice(0, 19).replace('T', ' '));
  const old = before.filter((a) => a.name < limit);
  for (const a of old) await shelf.remove(a);
  log(`Backups kept: ${before.length + 1 - old.length}.`);
}

export async function restore({ call, shelf, passwords, name, lost = false, log = console.log }) {
  const all = await shelf.list();
  const asset = name === 'latest' ? all[0] : all.find((a) => a.name === name);
  if (!asset) throw new Error(`There is no backup "${name}". There are: ${all.map((a) => a.name).join(', ') || 'none'}`);
  const backup = unlock(await shelf.get(asset), passwords);
  const { put, kept } = await putBack(call, backup, lost);
  log(`From ${asset.name}: put back ${put} libraries, left ${kept} as they are on the site.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const env = process.env;
  let site;
  try {
    for (const k of ['SITE', 'MYSQL_PASSWORD', 'GITHUB_REPOSITORY', 'GITHUB_TOKEN']) if (!env[k]) throw new Error(`${k} is required`);
    const shelf = openShelf({ repo: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN, api: env.GITHUB_API_URL });
    const passwords = [env.BACKUP_PASSWORD, env.MYSQL_PASSWORD];
    site = await openSite(env.SITE, env.MYSQL_PASSWORD);
    if (env.RESTORE) await restore({ call: site.call, shelf, passwords, name: env.RESTORE, lost: env.LOST === 'true' });
    else await save({ call: site.call, shelf, passwords });
  } catch (e) {
    console.error(`::error::${e.message.replace(/\s+/g, ' ')}`);
    process.exitCode = 1;
  }
  await site?.close();
}
