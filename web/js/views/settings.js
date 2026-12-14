import { getSettings, updateSettings, SCORE_FORMATS, exportData, importData, clearAll, getEntries } from '../store.js';
import { h, toast } from '../ui.js';
import { testKey, provider, catalogMeta, snapshotInfo } from '../api.js';

function toggle(label, desc, checked, onChange) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked, onchange: (e) => onChange(e.target.checked) });
  return h('label.setting.toggle', h('div', h('div.setting-label', label), h('div.muted.small', desc)), h('span.switch', input, h('span.knob')));
}

export default async function settings() {
  const s = getSettings();

  const keyInput = h('input', { type: 'password', value: s.tmdbKey, placeholder: 'TMDB API key or read access token', autocomplete: 'off', spellcheck: false });
  const keyStatus = h('span.muted.small', s.tmdbKey ? 'Key saved.' : 'No key saved.');

  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const n = importData(await file.text());
      toast(`Imported ${n} entries`);
    } catch (err) {
      toast(`Import failed: ${err.message}`);
    }
  } });

  return h('div.page.settings',
    h('header.page-head', h('h1', 'Settings')),

    h('section.panel',
      h('h2', 'Library'),
      toggle('Track TV shows', 'Off by default. When on, shows appear in browse, search, your library and stats, with episode progress.',
        s.showsEnabled, (v) => { updateSettings({ showsEnabled: v }); toast(v ? 'Shows turned on' : 'Shows turned off. Your show entries are kept.'); }),
      h('label.setting', h('div', h('div.setting-label', 'Score format'), h('div.muted.small', 'Scores are stored precisely, so you can switch any time.')),
        h('select', { onchange: (e) => updateSettings({ scoreFormat: e.target.value }) },
          Object.entries(SCORE_FORMATS).map(([k, f]) => h('option', { value: k, selected: k === s.scoreFormat }, f.label)))),
      h('label.setting', h('div', h('div.setting-label', 'Theme')),
        h('select', { onchange: (e) => updateSettings({ theme: e.target.value }) },
          [['dark', 'Dark'], ['light', 'Light']].map(([v, l]) => h('option', { value: v, selected: v === s.theme }, l))))),

    catalogPanel(s),

    h('section.panel',
      h('h2', 'Real cover art (TMDB)'),
      h('p.muted', 'Add a free TMDB key (themoviedb.org → Settings → API) to show real posters and backdrops. Cover links are looked up live while you browse and are never saved; the images come straight from TMDB. Paste the API key or the read access token; it is stored only in this browser. A Reeltrack server started with TMDB_API_KEY provides covers to everyone, with no key needed here.'),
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
      }, keyInput, h('button.btn', { type: 'submit' }, 'Save')),
      keyStatus,
      h('p.attribution.small.muted', 'This product uses the TMDB API but is not endorsed or certified by TMDB.')),

    h('section.panel',
      h('h2', 'Your data'),
      h('p.muted', `${getEntries().length} entries saved in this browser. Export a backup, or move your library to another browser.`),
      h('div.row',
        h('button.btn-ghost', { type: 'button', onclick: () => {
          const blob = new Blob([exportData()], { type: 'application/json' });
          const a = h('a', { href: URL.createObjectURL(blob), download: `reeltrack-${new Date().toISOString().slice(0, 10)}.json` });
          a.click();
          URL.revokeObjectURL(a.href);
        } }, 'Export JSON'),
        h('button.btn-ghost', { type: 'button', onclick: () => fileInput.click() }, 'Import JSON'),
        fileInput,
        h('span.spacer'),
        h('button.btn-ghost.danger', { type: 'button', onclick: () => {
          if (confirm('Delete every entry and all activity? This can’t be undone.')) { clearAll(); toast('Library cleared'); }
        } }, 'Clear library'))));
}

const PROVIDER_LABEL = {
  reeltrack: ['Reeltrack catalog', 'var(--st-completed)'],
  tmdb: ['TMDB (your key)', 'var(--st-watching)'],
  snapshot: ['Bundled catalog snapshot (offline)', 'var(--st-watching)'],
  demo: ['Demo catalog (offline)', 'var(--st-paused)'],
};

function catalogPanel(s) {
  const meta = catalogMeta() || snapshotInfo();
  const [label, color] = PROVIDER_LABEL[provider()];
  const urlInput = h('input', { type: 'url', value: s.serverUrl, placeholder: 'Same site (default), e.g. https://reeltrack.example.com', spellcheck: false });
  const counts = meta?.counts ? [meta.counts.movie && `${meta.counts.movie.toLocaleString()} movies`, meta.counts.tv && `${meta.counts.tv.toLocaleString()} shows`].filter(Boolean).join(' ⋅ ') : '';

  return h('section.panel',
    h('h2', 'Catalog'),
    h('p.muted', 'Reeltrack’s own catalog is built from open sources whose licenses allow reuse: Wikidata for movies, Wikipedia for summaries and free-licensed images, and TVmaze for shows. Run the catalog server (npm run serve) or point to one below.'),
    h('div.catalog-status', { style: { '--c': color } }, 'Using: ', label, counts && h('span.muted', ` ⋅ ${counts}`)),
    h('label.setting', h('div', h('div.setting-label', 'Source')),
      h('select', { onchange: (e) => updateSettings({ catalog: e.target.value }) },
        [['auto', 'Automatic'], ['reeltrack', 'Reeltrack server'], ['tmdb', 'TMDB'], ['demo', 'Demo set']]
          .map(([v, l]) => h('option', { value: v, selected: v === s.catalog }, l)))),
    h('form.key-row', { onsubmit: (e) => { e.preventDefault(); updateSettings({ serverUrl: urlInput.value.trim() }); toast('Catalog server saved'); } },
      urlInput, h('button.btn', { type: 'submit' }, 'Save')),
    meta?.sources && h('ul.source-list.small', meta.sources.map((src) =>
      h('li', h('a', { href: src.url, target: '_blank', rel: 'noopener' }, src.name), h('span.muted', ` ⋅ ${src.license}`)))),
    meta?.builtAt && h('p.small.muted', `Catalog built ${new Date(meta.builtAt).toLocaleDateString()}.`));
}
