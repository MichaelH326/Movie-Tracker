import { getSettings, updateSettings, SCORE_FORMATS, importData, clearAll, librarySize, getDevice, getSync, backupDue } from '../store.js';
import { h, icon, fold, toast } from '../ui.js';
import { testKey, provider, catalogMeta, snapshotInfo, hasServer } from '../api.js';
import { importHistory } from '../importer.js';
import { inApp, HERE } from '../native.js';
import { remindersOn, setReminders } from '../phone.js';
import { downloadBackup } from '../backup.js';
import { syncSection } from './sync.js';
import { accountPanel, driveBackup } from './account.js';
import { turnOff } from '../sync.js';
import { accountsHere } from '../account.js';
import { canInstall, install, fromShareMenu, forgetsAfterAWeek } from '../install.js';

const redrawPage = () => window.dispatchEvent(new Event('kinora:redraw'));

function toggle(label, desc, checked, onChange) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked, onchange: (e) => onChange(e.target.checked) });
  return h('label.setting.toggle', h('div', h('div.setting-label', label), h('div.muted.small', desc)), h('span.switch', input, h('span.knob')));
}

// Kept outside the view: saving the imported titles redraws the page, and the result has to survive that.
const importStatus = h('div.import-status', { 'aria-live': 'polite' });

export default async function settings({ query }) {
  const s = getSettings();

  const keyInput = h('input', { type: 'password', value: s.tmdbKey, placeholder: 'TMDB API key or read access token', 'aria-label': 'TMDB API key or read access token', autocomplete: 'off', spellcheck: false });
  const keyStatus = h('span.muted.small', s.tmdbKey ? 'Key saved.' : 'No key saved.');

  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const n = importData(await file.text());
      toast(`Restored ${n} ${n === 1 ? 'title' : 'titles'}`);
    } catch (err) {
      toast(err instanceof SyntaxError ? 'That file isn’t a Kinora backup' : `Couldn’t restore: ${err.message}`);
    }
  } });

  // Letterboxd / IMDb import: files are read in the browser and matched against the catalog.
  const historyInput = h('input', { type: 'file', id: 'history-files', accept: '.csv,.zip,text/csv,application/zip', multiple: true, hidden: true, onchange: (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) runImport(files);
  } });
  async function runImport(files) {
    importStatus.replaceChildren(h('p.muted', 'Reading your files…'));
    try {
      const res = await importHistory(files, (done, total) => importStatus.replaceChildren(h('p.muted', `Matching titles: ${done} of ${total}`, total > 100 ? '. You can keep using Kinora meanwhile.' : '')));
      const lines = [
        h('p.import-summary', h('strong', `${res.added} added`), res.updated ? `, ${res.updated} updated` : '',
          ` from ${res.total} titles.`, res.unmatched.length ? ` ${res.unmatched.length} ${res.unmatched.length === 1 ? 'isn’t' : 'aren’t'} in this catalog.` : ''),
        res.added + res.updated ? h('p', h('a.inline-link', { href: '#/list' }, 'See your library')) : null,
        res.missed ? h('div.row', h('span.muted.small', `${res.missed} couldn’t be looked up, because the catalog didn’t answer.`),
          h('button.btn-ghost.small', { type: 'button', onclick: () => runImport(files) }, 'Try those again')) : null,
        res.skippedShows ? h('div.row', h('span.muted.small', `${res.skippedShows} TV ${res.skippedShows === 1 ? 'show was' : 'shows were'} left out, because shows are turned off.`),
          h('button.btn-ghost.small', { type: 'button', onclick: () => { updateSettings({ showsEnabled: true }); runImport(files); } }, 'Turn on and import')) : null,
        res.unmatched.length ? h('details.import-missing', h('summary', 'Show titles that weren’t found'),
          h('ul', res.unmatched.slice(0, 200).map((m) => h('li', m.title, m.year ? ` (${m.year})` : '')))) : null,
      ];
      importStatus.replaceChildren(...lines.filter(Boolean));
      toast(`Imported ${res.added + res.updated} ${res.added + res.updated === 1 ? 'title' : 'titles'}`);
    } catch (err) {
      importStatus.replaceChildren(h('p.danger', `Import failed: ${err.message}`));
    }
  }

  // Signing in or out changes what both of these say.
  const about = () => [accountsHere() ? accountPanel(redraw) : h('span', { hidden: true }), backupPanel(fileInput, redraw)];
  let panels = about();
  function redraw() {
    // The page was drawn again meanwhile (a sign-in can take a minute): have it drawn once more, with what's true now.
    if (!panels[1].isConnected) { window.dispatchEvent(new Event('kinora:redraw')); return; }
    const next = about();
    panels.forEach((el, i) => el.replaceWith(next[i]));
    panels = next;
  }

  const root = h('div.page.settings',
    h('header.page-head', h('h1', 'Settings')),
    panels[0],

    h('section.prefs',
      h('h2.sr-only', 'Preferences'),
      toggle('TV shows', 'Track shows as well as movies', s.showsEnabled, (v) => { updateSettings({ showsEnabled: v }); toast(v ? 'Shows turned on' : 'Shows turned off. Your show entries are kept.'); }),
      inApp && toggle('Reminders', 'On the day something you plan to watch comes out', remindersOn(), async (v) => { if (await setReminders(v) !== v) redrawPage(); }),
      h('label.setting', h('span.setting-label', 'Rating scale'),
        h('select.quiet', { onchange: (e) => updateSettings({ scoreFormat: e.target.value }) },
          Object.entries(SCORE_FORMATS).map(([k, f]) => h('option', { value: k, selected: k === s.scoreFormat }, f.label)))),
      h('label.setting', h('span.setting-label', 'Theme'),
        h('select.quiet', { onchange: (e) => updateSettings({ theme: e.target.value }) },
          [['auto', 'Same as device'], ['dark', 'Dark'], ['light', 'Light']].map(([v, l]) => h('option', { value: v, selected: v === s.theme }, l))))),

    h('a.fold-link', { href: '#/start' }, 'Add films you’ve seen', icon('chevron')),
    fold('import', 'Import from Letterboxd or IMDb',
      h('p.muted', 'Bring in what you’ve watched, your ratings, reviews and watchlist. Your files are read here, on your device.'),
      h('dl.import-steps',
        h('div', h('dt', 'From Letterboxd'), h('dd', 'On letterboxd.com, open Settings, then Data, and export your data. Choose the .zip file here as it is.')),
        h('div', h('dt', 'From IMDb'), h('dd', 'On imdb.com, open your ratings and press Export, then do the same for your watchlist. The files appear at imdb.com/exports. Choose both here.'))),
      h('div.row', h('button.btn-ghost', { type: 'button', onclick: () => historyInput.click() }, 'Choose files'), historyInput),
      importStatus),
    panels[1],
    installPart(),

    catalogPanel(s, h('div.advanced-group', h('h3', 'Cover art from TMDB'),
      h('p.muted', 'Real posters and backdrops come from the catalog: the Kinora server stores each title’s cover link (looked up once through TMDB’s API), so browsing needs no third-party API. Without a server, you can add a free TMDB key here (themoviedb.org → Settings → API) and this browser will look covers up as you browse. The key is stored only in this browser.'),
      h('form.key-row', {
        onsubmit: async (e) => {
          e.preventDefault();
          const key = keyInput.value.trim();
          if (!key) { updateSettings({ tmdbKey: '' }); keyStatus.textContent = 'Key removed.'; return; }
          keyStatus.textContent = 'Checking…';
          try {
            await testKey(key);
            updateSettings({ tmdbKey: key });
            toast('TMDB connected');
          } catch (err) {
            keyStatus.textContent = `That key didn’t work: ${err.message}`;
          }
        },
      }, keyInput, h('button.btn-ghost', { type: 'submit' }, 'Save')),
      keyStatus,
      h('p.attribution.small.muted', 'This product uses the TMDB API but is not endorsed or certified by TMDB.'))),
    h('a.fold-link', { href: '#/privacy' }, 'Privacy', icon('chevron')));
  // A link to one part of the page opens it.
  const asked = root.querySelector(`#${['import', 'backup', 'sync'].includes(query.at) ? query.at : 'none'}`)?.closest('details');
  if (asked) asked.open = true;
  return root;
}

/** Kinora as an app, where it isn't one yet and can be. */
function installPart() {
  if (fromShareMenu()) {
    return fold('install', 'Put Kinora on your home screen',
      h('p.muted', 'It then opens like any other app. In your browser, open the Share menu and choose Add to Home Screen.'),
      librarySize() > 0 && h('p.muted', getSync()?.account ? 'The app starts empty. Sign in there and your library appears.'
        : 'The app starts empty, with a library of its own. To bring this one along, sign in here first and then in the app, or restore a backup there.'));
  }
  if (!canInstall()) return h('span', { hidden: true });
  const row = h('div.setting.install-row', h('div', h('div.setting-label', 'Install Kinora'), h('div.muted.small', 'It then opens like any other app, with your library in it.')),
    h('button.btn-ghost', { type: 'button', onclick: async () => { if (await install().catch(() => false)) toast('Kinora is installed'); row.remove(); } }, 'Install'));
  return row;
}

/** Where the library lives, and how to share it between devices, keep a copy or clear it. */
function backupPanel(fileInput, redraw) {
  const n = librarySize();
  const { backupAt } = getDevice();
  const last = backupAt ? `Last backup: ${new Date(backupAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}.` : 'Not backed up yet.';
  const canSync = hasServer() || Boolean(getSync()) || accountsHere();
  return fold('backup', backupDue() ? 'Backup (due)' : 'Backup',
    n > 0 && h('p', `${n.toLocaleString()} ${n === 1 ? 'title' : 'titles'} saved ${HERE}.`),
    h('p.muted', !n && h('strong', `Nothing saved ${HERE} yet.`),
      getSync()?.account ? ' They’re also in your account, and the same wherever you sign in.' : getSync() ? ' They’re kept the same on every device you connect.' : ` ${forgetsAfterAWeek() ? 'Safari deletes your library if you don’t open Kinora for a week' : inApp ? 'Deleting the app deletes your library' : 'Clearing its site data deletes your library'}, so ${accountsHere() ? 'sign in or ' : canSync ? 'turn on sync or ' : ''}keep a backup.`),
    canSync && !accountsHere() && syncSection(redraw),
    h('div.library-part',
      h('h3', 'Backup file'),
      h('p.muted', 'Your whole library in one file, to keep or to open on another device. Restoring adds to what’s already there. If a title is in both, the one you changed last is kept.', n ? ` ${last}` : ''),
      h('div.row',
        h('button.btn-ghost', { type: 'button', disabled: !n, onclick: downloadBackup }, inApp ? 'Save backup' : 'Download backup'),
        h('button.btn-ghost', { type: 'button', onclick: () => fileInput.click() }, 'Restore from backup'),
        fileInput),
      driveBackup()),
    n ? h('div.setting.clear-row',
      h('div', h('div.setting-label', 'Clear library'), h('div.muted.small', getSync()
        ? getSync().account ? `Signs out here, then deletes every title and all activity from this ${inApp ? 'device' : 'browser'}. Your account keeps its library.` : `Turns off sync here, then deletes every title and all activity from this ${inApp ? 'device' : 'browser'}. Your other devices keep theirs.`
        : `Deletes every title and all activity from this ${inApp ? 'device' : 'browser'}.`)),
      h('button.btn-ghost.danger', { type: 'button', onclick: () => {
        if (confirm(getSync()?.account ? `Sign out here and delete every title and all activity from this ${inApp ? 'device' : 'browser'}? Your account keeps its library.` : getSync() ? `Turn off sync here and delete every title and all activity from this ${inApp ? 'device' : 'browser'}? Your other devices keep theirs.` : 'Delete every title and all activity? This can’t be undone.')) { turnOff(); clearAll(); toast('Library cleared'); }
      } }, 'Clear')) : null);
}

const PROVIDER_LABEL = {
  kinora: ['Kinora catalog', 'var(--st-completed)'],
  tmdb: ['TMDB (your key)', 'var(--st-watching)'],
  snapshot: ['Bundled catalog snapshot (offline)', 'var(--st-watching)'],
  demo: ['Demo catalog (offline)', 'var(--st-paused)'],
};

/** Where the movie data comes from. The controls are for people running their own server, so they start folded. */
function catalogPanel(s, covers) {
  const meta = catalogMeta() || snapshotInfo();
  const [label, color] = PROVIDER_LABEL[provider()];
  const urlInput = h('input', { type: 'url', value: s.serverUrl, 'aria-label': 'Catalog server address', placeholder: 'Same site (default), e.g. https://kinora.example.com', spellcheck: false });
  const counts = meta?.counts ? [meta.counts.movie && `${meta.counts.movie.toLocaleString()} movies`, meta.counts.tv && `${meta.counts.tv.toLocaleString()} shows`].filter(Boolean).join(' ⋅ ') : '';

  return fold('data', 'About the movie data',
    h('p.muted', 'Built from open sources: Wikidata for movies, Wikipedia for summaries, and TVmaze for shows. Most posters belong to the studios and networks. ', h('a.link', { href: '#/privacy' }, 'About the pictures')),
    h('div.catalog-status', { style: { '--c': color } }, h('span', `Using: ${label}`, counts && h('span.muted', ` ⋅ ${counts}`))),
    h('details.more-details', h('summary', 'Sources and licenses'),
      meta?.sources && h('ul.source-list.small', meta.sources.map((src) =>
        h('li', h('a', { href: src.url, target: '_blank', rel: 'noopener' }, src.name), h('span.muted', ` ⋅ ${src.license}`)))),
      meta?.builtAt && h('p.small.muted', `Catalog built ${new Date(meta.builtAt).toLocaleDateString()}.`)),
    h('details.more-details', { open: s.catalog !== 'auto' || Boolean(s.serverUrl) || Boolean(s.tmdbKey) }, h('summary', 'Advanced'),
      h('p.muted.small', 'For using your own catalog server or a TMDB key.'),
      h('label.setting', h('div', h('div.setting-label', 'Source')),
        h('select', { onchange: (e) => updateSettings({ catalog: e.target.value }) },
          [['auto', 'Automatic'], ['kinora', 'Kinora server'], ['tmdb', 'TMDB'], ['demo', 'Demo set']]
            .map(([v, l]) => h('option', { value: v, selected: v === s.catalog }, l)))),
      h('form.key-row', { onsubmit: (e) => { e.preventDefault(); updateSettings({ serverUrl: urlInput.value.trim() }); toast('Catalog server saved'); } },
        urlInput, h('button.btn-ghost', { type: 'submit' }, 'Save')),
      covers));
}
