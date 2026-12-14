import { getSettings, updateSettings, SCORE_FORMATS, exportData, importData, clearAll, getEntries } from '../store.js';
import { h, toast } from '../ui.js';
import { testKey } from '../api.js';

function toggle(label, desc, checked, onChange) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked, onchange: (e) => onChange(e.target.checked) });
  return h('label.setting.toggle', h('div', h('div.setting-label', label), h('div.muted.small', desc)), h('span.switch', input, h('span.knob')));
}

export default async function settings() {
  const s = getSettings();

  const keyInput = h('input', { type: 'password', value: s.tmdbKey, placeholder: 'TMDB API key or read access token', autocomplete: 'off', spellcheck: false });
  const keyStatus = h('span.muted.small', s.tmdbKey ? 'Key saved.' : 'No key: using the demo catalog.');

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

    h('section.panel',
      h('h2', 'Movie database'),
      h('p.muted', 'Reeltrack uses The Movie Database (TMDB) for search, posters and details. Get a free key at themoviedb.org → Settings → API, then paste either the API key or the API read access token. It is stored only in this browser.'),
      h('form.key-row', {
        onsubmit: async (e) => {
          e.preventDefault();
          const key = keyInput.value.trim();
          if (!key) { updateSettings({ tmdbKey: '' }); keyStatus.textContent = 'Key removed: using the demo catalog.'; return; }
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
