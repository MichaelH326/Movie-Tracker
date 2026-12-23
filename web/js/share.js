// Links to send to someone: a film, a list of films or a party poll. They open without an account. The server answers
// them with a name and a poster for the message's preview, and then opens the app (web/api/open.php, server/open.mjs).
import { h, icon, toast } from './ui.js';
import { provider, serverBase } from './api.js';

export const MOST = 100; // films in one shared list: the whole list is in its link
const short = (id) => (/^movie:Q\d+$/.test(id) ? id.slice(7) : /^tv:tvm\d+$/.test(id) ? `t${id.slice(6)}` : '');
const long = (s) => (s[0] === 't' ? `tv:tvm${s.slice(1)}` : `movie:Q${s}`);
/** Titles from the demo catalog or TMDB mean nothing to someone else's Kinora. */
export const shareable = (id) => Boolean(short(id));

// Without Kinora's server behind this address there are no previews, and the link goes straight to the app.
const pretty = () => provider() === 'kinora' && serverBase() === '' && new URL('.', location.href).pathname === '/';
const link = (path, hash) => (pretty() ? `${location.origin}/${path}` : `${new URL('.', location.href).href}#/${hash}`);
export const filmLink = (id) => link(`film/${id.split(':')[1]}`, `title/${id}`);
export const pollLink = (code) => link(`poll/${code}`, `poll/${code}`);
export function listLink(name, ids) {
  const qs = `n=${encodeURIComponent(name)}&f=${ids.map(short).filter(Boolean).slice(0, MOST).join('.')}`;
  return link(`list?${qs}`, `shared?${qs}`);
}
/** What a shared list's address holds. */
export const readList = ({ n = '', f = '' }) => ({
  name: n.trim().slice(0, 60),
  ids: [...new Set(/^t?\d{1,12}(\.t?\d{1,12})*$/.test(f) ? f.split('.').slice(0, MOST).map(long) : [])],
});

/** Opens the phone's share sheet. On a computer the link is copied, ready to paste. */
export async function shareLink(title, url) {
  if (navigator.share && matchMedia('(hover: none)').matches) {
    try { await navigator.share({ title, url }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied');
  } catch { showLink(title, url); } // not allowed here: it can still be copied by hand
}
function showLink(title, url) {
  const field = h('input', { type: 'text', value: url, readOnly: true, 'aria-label': 'Link', onfocus: () => field.select() });
  openSheet(title, h('div.sheet-form', field));
  field.focus();
}

/** A dialog with a heading and a close button. Returns what closes it. */
export function openSheet(title, ...body) {
  const dlg = h('dialog.modal', { 'aria-label': title });
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.append(h('header.modal-head', h('h2', title), h('button.icon-btn', { type: 'button', 'aria-label': 'Close', onclick: close }, icon('x'))), ...body);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  dlg.addEventListener('cancel', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return close;
}

/** Asks what to call a list, then shares it. */
export function shareList(suggestion, items) {
  const ids = items.map((m) => m.id).filter(shareable);
  if (!ids.length) { toast('There’s nothing here to share yet'); return; }
  const name = h('input', { type: 'text', value: suggestion, maxLength: 60, required: true, autocomplete: 'off' });
  const n = Math.min(ids.length, MOST);
  const close = openSheet('Share this list', h('form.sheet-form', { onsubmit: (e) => {
    e.preventDefault();
    const title = name.value.trim() || suggestion;
    shareLink(title, listLink(title, ids)); // before closing: phones only share from inside the tap
    close();
  } },
  h('label.field', h('span.field-label', 'Name'), name),
  h('p.muted.small', `${ids.length > MOST ? `The first ${MOST} titles` : `${n} ${n === 1 ? 'title' : 'titles'}`}, as they are now. Your ratings and notes aren’t included.`),
  h('button.btn', { type: 'submit' }, 'Share')));
}
