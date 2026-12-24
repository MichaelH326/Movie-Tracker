// Party polls. Making one: tap films from your list, or search for others. The poll itself: tap what you'd watch, and
// see how many want each film. Votes are anonymous, and guests need no account.
import { getEntries, getSettings } from '../store.js';
import { h, icon, poster, titleHref, metaLine, toast, emptyState, openDialog } from '../ui.js';
import { search, titles } from '../api.js';
import { createPoll, getPoll, vote, addFilm, setOpen, deletePoll, tally, myKey, calendars, MOST_FILMS } from '../polls.js';
import { shareLink, pollLink, shareable } from '../share.js';

const known = new Map(); // films by id, so a refresh every few seconds doesn't ask for them again
async function filmsOf(ids) {
  const need = ids.filter((id) => !known.has(id));
  if (need.length) for (const m of await titles(need)) known.set(m.id, m);
  return ids.map((id) => known.get(id) || { id, type: 'movie', title: 'Unknown film', genres: [] });
}

/** A poster that's picked by tapping it, with its name, since it may be one you don't know. */
export function pickCard(m, on, onchange) {
  const b = h('button.pick-film', { type: 'button', 'aria-pressed': String(on), onclick: () => {
    if (onchange(b.getAttribute('aria-pressed') !== 'true') === false) return;
    b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
  } }, h('span.card-art', poster(m), h('span.picked', icon('check'))), h('span.card-caption', m.title));
  return b;
}
const addTile = (onclick) => h('button.pick-film.add-film', { type: 'button', onclick }, h('span.card-art', h('span.poster', icon('plus'))), h('span.card-caption', 'Add a film'));

/** Search for a film in a sheet; `take` gets the one that's tapped. */
function findFilm(take) {
  const list = h('div.find-list'), field = h('input', { type: 'search', placeholder: 'Search movies', 'aria-label': 'Search movies', oninput: () => { clearTimeout(wait); wait = setTimeout(look, 300); } });
  let wait, turn = 0;
  async function look() {
    const q = field.value.trim(), mine = ++turn;
    if (!q) { list.replaceChildren(); return; }
    const items = await search(q, { types: getSettings().showsEnabled ? ['movie', 'tv'] : ['movie'] }).then((r) => r.items.filter((m) => shareable(m.id)).slice(0, 12)).catch(() => null);
    if (mine !== turn) return;
    list.replaceChildren(...(items?.length ? items.map((m) => h('button.tr', { type: 'button', onclick: () => { known.set(m.id, m); close(); take(m); } }, poster(m, 'xs'),
      h('span.cell-title', h('span.t', m.title), h('span.muted.small', metaLine(m))))) : [h('p.muted', items ? 'Nothing found.' : 'Search didn’t answer. Try again in a moment.')]));
  }
  const close = openDialog({ label: 'Add a film' }, h('form.sheet-form', { onsubmit: (e) => { e.preventDefault(); look(); } }, field, list));
  field.focus();
}

// ---------- making one ----------

let draft = null; // kept while the app is open, so looking something up doesn't lose the choice
export async function newPoll() {
  draft ||= { name: 'Movie night', when: '', picks: [], extra: [] };
  const mine = getEntries().filter((e) => (e.status === 'planning' || e.status === 'watching') && shareable(e.id)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 60).map((e) => e.media);
  const grid = h('div.grid.captioned.pick-grid');
  const button = h('button.btn', { type: 'submit' });
  const label = () => { const n = draft.picks.length; button.textContent = n < 2 ? 'Choose at least 2 films' : `Create poll with ${n} films`; button.disabled = n < 2; };
  const toggle = (m) => (on) => {
    if (on && draft.picks.length >= MOST_FILMS) { toast(`A poll holds ${MOST_FILMS} films`); return false; }
    draft.picks = on ? [...draft.picks, m.id] : draft.picks.filter((id) => id !== m.id);
    label();
    return true;
  };
  const draw = () => {
    const films = [...new Map([...draft.extra, ...mine].map((m) => [m.id, m])).values()];
    draft.picks = draft.picks.filter((id) => films.some((m) => m.id === id));
    grid.replaceChildren(addTile(() => findFilm((m) => {
      draft.extra = [m, ...draft.extra.filter((x) => x.id !== m.id)];
      if (!draft.picks.includes(m.id) && draft.picks.length < MOST_FILMS) draft.picks.push(m.id);
      draw();
    })), ...films.map((m) => pickCard(m, draft.picks.includes(m.id), toggle(m))));
    label();
  };
  const name = h('input', { type: 'text', value: draft.name, maxLength: 60, required: true, autocomplete: 'off', oninput: () => { draft.name = name.value; } });
  const local = (d) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  const when = h('input', { type: 'datetime-local', value: draft.when, min: local(new Date()), max: local(new Date(Date.now() + 59 * 864e5)), oninput: () => { draft.when = when.value; } });
  draw();
  return h('form.page.poll', { onsubmit: async (e) => {
    e.preventDefault();
    button.disabled = true;
    button.textContent = 'Creating…';
    try {
      const poll = await createPoll({ name: name.value.trim() || 'Movie night', starts: draft.when ? `${new Date(draft.when).toISOString().slice(0, 16)}Z` : '', films: draft.picks });
      draft = null;
      location.replace(`#/poll/${poll.code}`); // Back leads past the form
    } catch (err) { toast(err.message); label(); }
  } },
  h('header.page-head', h('h1', 'New poll')),
  h('div.poll-fields', h('label.field', h('span.field-label', 'What’s it for?'), name), h('label.field', h('span.field-label', 'When? (optional)'), when)),
  h('p.muted', mine.length ? 'Tap the films to vote on. These are from your list.' : 'Add the films to vote on.'),
  grid, h('div.stick', button));
}

// ---------- the poll ----------

/** "Sat, Dec 26, 7:00 PM", in the reader's own time zone. */
const dayAndTime = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function addToCalendar(poll) {
  const { google, file } = calendars(poll, pollLink(poll.code));
  const close = openDialog({ label: 'Add to calendar' }, h('div.sheet-form',
    h('a.btn-ghost', { href: file, onclick: () => setTimeout(() => close(), 300) }, 'Apple or another calendar'),
    h('a.btn-ghost', { href: google, target: '_blank', rel: 'noopener', onclick: () => setTimeout(() => close(), 300) }, 'Google Calendar')));
}

const choices = new Map(); // code → films tapped but not sent yet
const REFRESH = 8000;
export async function pollView({ params: [code] }) {
  const root = h('div.page.poll');
  let poll, mode = ''; // '' follows from the vote | 'vote' | 'votes'
  try { poll = await getPoll(code); } catch (err) {
    if (err.unreachable) throw err;
    return h('div.page', h('header.page-head', h('h1', 'Poll')), emptyState(err.message, h('a.btn-ghost', { href: '#/poll' }, 'Start a new one')));
  }

  async function draw() {
    const films = await filmsOf(poll.films);
    const byId = new Map(films.map((m) => [m.id, m]));
    const voting = poll.open && (mode === 'vote' || (mode === '' && !poll.mine));
    const n = poll.voters;
    const head = h('header.page-head', h('div', h('h1', poll.name), h('p.facts', poll.starts && h('span', dayAndTime(poll.starts)), h('span', !poll.open ? 'Ended' : n ? `${n} ${n === 1 ? 'person has' : 'people have'} voted` : 'No votes yet'))),
      poll.open && h('button.btn-ghost', { type: 'button', onclick: () => shareLink(`${poll.name}: vote on what to watch`, pollLink(code)) }, 'Invite'));
    root.replaceChildren(head, ...(voting ? ballot(films) : results(byId)));
  }

  function ballot(films) {
    if (!choices.has(code)) choices.set(code, new Set(poll.mine));
    const picks = choices.get(code);
    const button = h('button.btn', { type: 'submit' });
    const label = () => { button.textContent = picks.size ? `Vote for ${picks.size}` : 'Vote'; button.disabled = !picks.size; };
    label();
    return [h('p.muted', 'Tap every film you’d be happy to watch. Votes are anonymous.'),
      h('form', { onsubmit: async (e) => {
        e.preventDefault();
        button.disabled = true;
        try {
          poll = await vote(code, [...picks]);
          choices.delete(code);
          mode = '';
          await draw();
          window.scrollTo({ top: 0, behavior: 'instant' });
        } catch (err) { toast(err.message); label(); }
      } },
      h('div.grid.captioned.pick-grid', films.map((m) => pickCard(m, picks.has(m.id), (on) => { picks[on ? 'add' : 'delete'](m.id); label(); return true; })),
        films.length < MOST_FILMS && addTile(() => findFilm(async (m) => {
          try { poll = await addFilm(code, m.id); picks.add(m.id); await draw(); } catch (err) { toast(err.message); }
        }))),
      h('div.stick', button)),
      poll.voters > 0 && h('button.btn-text', { type: 'button', onclick: () => { mode = 'votes'; draw(); } }, 'See the votes so far')].filter(Boolean);
  }

  function results(byId) {
    const order = tally(poll), best = order[0]?.n || 0;
    const winners = best ? order.filter((x) => x.n === best) : [];
    const row = ({ id, n }) => {
      const m = byId.get(id);
      return h('a.tr.poll-row', { href: titleHref(m) }, poster(m, 'xs'),
        h('span.cell-title', h('span.t', m.title),
          h('span.bar', { 'aria-hidden': 'true' }, h('span', { style: { width: `${poll.voters ? (n / poll.voters) * 100 : 0}%` } }))),
        h('span.poll-count', { 'aria-label': `${n} of ${poll.voters} would watch it` }, String(n)));
    };
    const top = byId.get(winners[0]?.id);
    const rest = winners.length === 1 && !poll.open ? order.slice(1) : order;
    const run = (job) => async () => { try { await job(); } catch (err) { toast(err.message); } };
    return [
      !poll.open && winners.length === 1 && h('section.film-head', h('a.film-art', { href: titleHref(top), tabIndex: -1, 'aria-hidden': 'true' }, poster(top, 'lg')),
        h('div.film-copy', h('p.muted', 'You’re watching'), h('h2.title', top.title), h('p.facts', `${best} of ${poll.voters} would watch it`), h('div.actions', h('a.btn', { href: titleHref(top) }, 'See this film')))),
      winners.length > 1 && h('p.muted', `${winners.length} films are tied${poll.open ? ' so far' : ''}.`),
      h('div.poll-results', rest.map(row)),
      h('div.actions.poll-actions',
        poll.open && h(poll.mine ? 'button.btn-ghost' : 'button.btn', { type: 'button', onclick: () => { mode = 'vote'; draw(); } }, poll.mine ? 'Change my vote' : 'Vote'),
        poll.starts && Date.parse(poll.starts) > Date.now() && h('button.btn-ghost', { type: 'button', onclick: () => addToCalendar(poll) }, 'Add to calendar'),
        myKey(code) && h('button.btn-text', { type: 'button', onclick: run(async () => { poll = await setOpen(code, !poll.open); mode = ''; await draw(); }) }, poll.open ? 'End the poll' : 'Open it again'),
        myKey(code) && !poll.open && h('button.btn-text.danger', { type: 'button', onclick: run(async () => { await deletePoll(code); location.hash = '#/tonight'; toast('Poll deleted'); }) }, 'Delete')),
    ].filter(Boolean);
  }

  await draw();
  // New votes arrive by themselves while the results are on screen. While someone is choosing, nothing moves.
  let shown = false;
  const timer = setInterval(async () => {
    if (!root.isConnected) { if (shown) clearInterval(timer); return; }
    shown = true;
    if (document.hidden || document.querySelector('dialog[open]') || root.querySelector('form')) return;
    const fresh = await getPoll(code).catch(() => null);
    if (fresh && root.isConnected && !root.querySelector('form') && JSON.stringify(fresh) !== JSON.stringify(poll)) { poll = fresh; await draw(); }
  }, REFRESH);
  return root;
}
