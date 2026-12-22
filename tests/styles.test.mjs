// The status menu is built outside the page it opens on, so without its styles it lands below the page, unseen.
// This happened once in a stylesheet clean-up: keep the menu's classes and its rules together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../web/${path}`, import.meta.url), 'utf8');

test('the status menu has its styles', () => {
  const ui = read('js/ui.js');
  const css = read('css/app.css');
  const source = ui.slice(ui.indexOf('export function statusPicker'), ui.indexOf('export function planButton'));
  const names = new Set([...source.matchAll(/h\(['`](?:div|button)\.([\w.-]+)/g)].flatMap((m) => m[1].split('.')));
  assert.ok(names.has('picker') && names.has('picker-item'));
  for (const name of names) assert.match(css, new RegExp(`\\.${name}(?![\\w-])`), `.${name} has no rule in app.css`);
  assert.match(css, /\.picker \{[^}]*position: fixed/);
  assert.match(css, /\.picker\.sheet \{[^}]*bottom: 0/);
});
