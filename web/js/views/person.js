// Person page, laid out as a film's: who they are, what they're known for, everything they've been in, and the rest
// of what we know folded away.
import { getSettings, getEntry, follow, unfollow, isFollowed } from '../store.js';
import { h, icon, jobName, pictureCredit, sideways, poster, titleHref, personCard, shelf, fold, onImageFail, emptyState, toast, restOutline, textOutline, personBefore } from '../ui.js';
import { person } from '../api.js';

const GROUP_ORDER = ['Acting', 'Voice', 'Directing', 'Creating', 'Writing', 'Production', 'Music', 'Camera', 'Editing', 'Crew'];
const GROUP_LABEL = { Acting: 'Acting', Voice: 'Voice acting', Directing: 'Directing', Creating: 'Created', Writing: 'Writing', Production: 'Production', Music: 'Music', Camera: 'Cinematography', Editing: 'Editing', Crew: 'Crew' };

const fmtDate = (d) => {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return m ? new Date(Date.UTC(y, m - 1, day || 1)).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: day ? 'numeric' : undefined, timeZone: 'UTC' }) : String(y);
};
function age(born, died) {
  if (!born || born.length < 10) return null;
  const end = died ? new Date(died) : new Date();
  const b = new Date(born);
  let a = end.getUTCFullYear() - b.getUTCFullYear();
  if (end.getUTCMonth() < b.getUTCMonth() || (end.getUTCMonth() === b.getUTCMonth() && end.getUTCDate() < b.getUTCDate())) a--;
  return a;
}

export default async function personView({ params: [id], query }) {
  const p = await person(id);
  const showsOn = getSettings().showsEnabled;
  const credits = p.credits.filter((c) => showsOn || c.media.type !== 'tv');
  const knownFor = p.knownFor.filter((m) => showsOn || m.type !== 'tv');
  const type = showsOn && ['movie', 'tv'].includes(query.type) ? query.type : '';
  const sort = query.sort === 'popular' ? 'popular' : query.sort === 'oldest' ? 'oldest' : 'newest';
  const href = (patch) => {
    const q = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...q]) if (!v) q.delete(k);
    return `#/person/${id}` + (q.toString() ? '?' + q : '');
  };

  const a = age(p.born, p.died);
  const titles = new Set(credits.map((c) => c.media.id)).size;
  const seen = new Set(credits.map((c) => c.media.id).filter((x) => getEntry(x)?.status === 'completed')).size;
  const facts = [
    p.born && ['Born', `${fmtDate(p.born)}${!p.died && a != null ? ` (age ${a})` : ''}`],
    p.birthplace && ['Birthplace', p.birthplace],
    p.died && ['Died', `${fmtDate(p.died)}${a != null ? ` (aged ${a})` : ''}`],
    p.stats?.genres?.length && ['Genres', p.stats.genres.slice(0, 6).map((g, i) => [i ? ', ' : '', h('a', { href: `#/genre/${encodeURIComponent(g.name)}` }, g.name)])],
    ['Photo', pictureCredit(p.photo, p.photoCredit)],
  ].filter((f) => f && f[1]);
  // The dates have a line of their own, so they're dropped here: "American filmmaker (born 1946)".
  const about = p.description?.replace(/\s*\((born |\d{4}\s*[–-])[^)]*\)\s*$/, '') || p.occupations?.join(', ') || jobName(p.department);

  const links = Object.entries(p.links || {}).filter(([, u]) => u);
  const page = h('div.page.film.person',
    h('section.film-head',
      h('div.film-art', face(p)),
      h('div.film-copy',
        h('h1.title', p.name),
        h('p.facts', about, titles > 0 && h('span.by', seen ? `You’ve seen ${seen} of ${titles}` : `${titles} ${titles === 1 ? 'title' : 'titles'}`)),
        !p.died && h('div.entry-bar', h('div.actions', followButton(p))),
        p.bio && bio(p.bio))));
  if (knownFor.length) page.append(shelf('Known for', knownFor));

  // Filmography, grouped by role, what they're known for first. A film they wrote, directed and produced is there once, with all three.
  let list = credits.filter((c) => !type || c.media.type === type);
  list = [...list].sort(sort === 'popular' ? (x, y) => (y.media.popularity || 0) - (x.media.popularity || 0)
    : sort === 'oldest' ? (x, y) => (x.media.date || '9').localeCompare(y.media.date || '9') : (x, y) => (y.media.date || '').localeCompare(x.media.date || ''));
  const byFilm = new Map();
  const order = [...new Set([p.department, ...GROUP_ORDER])];
  for (const g of order) {
    for (const c of list) {
      if (c.group !== g) continue;
      const jobs = byFilm.get(c.media.id) || { ...c, jobs: [] }, job = c.character === p.name ? 'Self' : jobOf(c);
      if (!jobs.jobs.includes(job)) jobs.jobs.push(job);
      byFilm.set(c.media.id, jobs);
    }
  }
  const films = [...new Set(list.map((c) => c.media.id))].map((film) => byFilm.get(film)).filter(Boolean);
  const groups = order.map((g) => [g, films.filter((c) => c.group === g)]).filter(([, l]) => l.length);
  const pick = (label, value, options, key) => h('select.quiet', { 'aria-label': label, onchange: (e) => { location.hash = href({ [key]: e.target.value }); } }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
  page.append(h('section.shelf',
    h('header.shelf-head', h('h2', 'Filmography'), h('div.row',
      showsOn && pick('Type', type, [['', 'All'], ['movie', 'Movies'], ['tv', 'Shows']], 'type'),
      pick('Order', sort === 'newest' ? '' : sort, [['', 'Newest'], ['oldest', 'Oldest'], ['popular', 'Popular']], 'sort'))),
    groups.length ? groups.map(([g, rows]) => h('div.credit-group',
      groups.length > 1 && h('h3.group-title', GROUP_LABEL[g] || g),
      h('ol.credit-list', rows.map(creditRow)))) : emptyState('No credits to show.')));

  if (p.collaborators?.length) {
    page.append(h('section.shelf', h('header.shelf-head', h('h2', 'Often works with')),
      sideways('people', h('div.people-grid.row-scroll', p.collaborators.slice(0, 12).map((c) => personCard(c, `${c.shared} together`))))));
  }
  if (facts.length || links.length) {
    page.append(fold(`about-${id}`, 'Details', h('dl.spec', facts.map(([k, v]) => h('div.spec-row', h('dt', k), h('dd', v)))),
      links.length ? h('div.t-links', links.map(([k, u]) => h('a', { href: u, target: '_blank', rel: 'noopener' }, k === 'wikipedia' ? 'Wikipedia' : 'Wikidata', icon('ext')))) : null));
  }
  return page;
}

function face(p) {
  const img = p.photo && h('img', { src: p.photo, alt: '' });
  if (img) onImageFail(img, () => img.remove());
  const box = h('div.person-face', h('span', p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')), img);
  if (img && !img.complete) { box.classList.add('asking'); img.addEventListener('load', () => box.classList.remove('asking'), { once: true }); }
  return box;
}

/** The face and name from the page you came from, while the rest is on its way. */
personView.preview = ({ params: [id] }) => {
  const p = personBefore(id);
  return p ? h('div.page.film.person', h('section.film-head', h('div.film-art', face(p)), h('div.film-copy', h('h1.title', p.name), textOutline('o-facts', 2), textOutline('o-button'), textOutline('o-story', 3))), restOutline()) : null;
};

/** Following someone puts their new films on Home. */
function followButton(p) {
  const on = isFollowed(p.id);
  return h(on ? 'button.btn-ghost' : 'button.btn', { type: 'button', 'aria-pressed': String(on), dataset: { focusKey: 'follow' }, onclick: () => {
    if (on) { unfollow(p.id); toast(`Stopped following ${p.name}`, { action: 'Undo', onAction: () => follow(p), about: p.id }); }
    else { follow(p); toast(`New films with ${p.name} will show on Home`, { action: 'Undo', onAction: () => unfollow(p.id), about: p.id }); }
  } }, icon(on ? 'check' : 'plus'), on ? 'Following' : 'Follow');
}

function bio(text) {
  const p = h('p.media-desc', text);
  if (text.length < 180) return p;
  p.classList.add('clamped');
  const more = h('button.btn-text.read-more', { type: 'button', onclick: () => { p.classList.toggle('clamped'); more.textContent = p.classList.contains('clamped') ? 'More' : 'Less'; } }, 'More');
  return h('div', p, more);
}

const JOBS = { Screenplay: 'Writer', Music: 'Composer', Cinematography: 'Cinematographer', Editing: 'Editor' };
const jobOf = (c) => (c.group === 'Acting' ? c.character : c.group === 'Voice' ? (!c.character ? '' : /voice/i.test(c.character) ? c.character : `Voice of ${c.character}`) : JOBS[c.role] || c.role);

// What everyone in a group did, so it doesn't have to stand on each row.
const USUAL = { Directing: 'Director', Creating: 'Creator', Writing: 'Writer', Production: 'Producer', Music: 'Composer', Camera: 'Cinematographer', Editing: 'Editor' };

function creditRow(c) {
  const m = c.media;
  return h('li', h('a.tr', { href: titleHref(m) }, poster(m, 'xs'),
    h('span.cell-title', h('span.t', m.title), h('span.muted.small', [c.jobs.length > 1 ? c.jobs.map((j) => j || 'Actor').join(', ') : c.jobs[0] !== USUAL[c.group] && c.jobs[0], m.type === 'tv' && 'TV'].filter(Boolean).join(' · '))),
    h('span.muted.small.credit-year', getEntry(m.id)?.status === 'completed' && h('span.seen-mark', { role: 'img', 'aria-label': 'Watched' }, icon('check')), m.year || '')));
}
