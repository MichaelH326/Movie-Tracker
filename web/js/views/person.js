// Person page: who they are, what they're known for, everything they've been in (by role), and who they
// work with most. Layout after AniList's staff pages, with Kitsu-style sections.
import { getSettings, getEntry } from '../store.js';
import { h, icon, poster, titleHref, personCard, shelf, planButton, onImageFail, emptyState } from '../ui.js';
import { person } from '../api.js';
import { tint } from '../tint.js';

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
  const st = p.stats;
  // The dates in words, the numbers as figures, the same as a title page.
  const facts = [
    p.born && `Born ${fmtDate(p.born)}${p.birthplace ? ` in ${p.birthplace}` : ''}${!p.died && a != null ? ` (age ${a})` : ''}`,
    p.died && `Died ${fmtDate(p.died)}${a != null ? ` (aged ${a})` : ''}`,
    !p.born && p.birthplace && `Born in ${p.birthplace}`,
  ].filter(Boolean);
  const figures = [
    titles > 0 && [titles, titles === 1 ? 'Title' : 'Titles'],
    seen > 0 && [seen, 'You’ve seen'],
    st?.firstYear && [st.firstYear === st.lastYear ? st.firstYear : `${st.firstYear}–${st.lastYear}`, 'Years'],
  ].filter(Boolean);
  const role = p.department === 'Acting' ? 'Actor' : p.department === 'Voice' ? 'Voice actor' : p.department === 'Directing' ? 'Director' : p.department;
  // The dates have a line of their own, so they're dropped here: "American filmmaker (born 1946)".
  const about = p.description?.replace(/\s*\((born |\d{4}\s*[–-])[^)]*\)\s*$/, '') || p.occupations?.join(', ') || role;

  const initials = p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
  const photo = h('figure.p-photo', h('div.person-face.large', h('span', initials),
    p.photo && (() => { const img = h('img', { src: p.photo, alt: '' }); onImageFail(img, () => img.remove()); return img; })()),
    p.photoCredit && h('figcaption.small.muted', p.photoCredit.replace(/ · /g, ' ⋅ ')));

  const links = Object.entries(p.links || {}).filter(([, u]) => u);
  const header = h('section.p-header',
    photo,
    h('div.p-body',
      h('h1.p-name', p.name),
      about ? h('p.p-desc', about) : null,
      facts.length ? h('p.p-dates', facts.map((f) => h('span', f))) : null,
      figures.length ? h('dl.t-facts.p-facts', figures.map(([value, label]) => h('div', h('dt', label), h('dd', value)))) : null,
      p.bio && bio(p.bio),
      links.length ? h('div.t-links.p-links', links.map(([k, u]) => h('a', { href: u, target: '_blank', rel: 'noopener' }, k === 'wikipedia' ? 'Wikipedia' : 'Wikidata', icon('ext')))) : null));

  const hero = tint(h('div.p-hero.film', h('div.container', header)), p.photo);
  const page = h('div.page.person');
  if (knownFor.length) page.append(shelf('Known for', knownFor));

  // Filmography, grouped by role.
  let list = credits.filter((c) => !type || c.media.type === type);
  list = [...list].sort(sort === 'popular' ? (x, y) => (y.media.popularity || 0) - (x.media.popularity || 0)
    : sort === 'oldest' ? (x, y) => (x.media.date || '9').localeCompare(y.media.date || '9') : (x, y) => (y.media.date || '').localeCompare(x.media.date || ''));
  const groups = GROUP_ORDER.map((g) => [g, list.filter((c) => c.group === g)]).filter(([, l]) => l.length);
  page.append(h('section.shelf',
    h('header.shelf-head', h('h2', 'Filmography'),
      h('div.row',
        showsOn && h('div.segmented', [['', 'All'], ['movie', 'Movies'], ['tv', 'Shows']].map(([t, l]) => h(`a${type === t ? '.on' : ''}`, { href: href({ type: t }) }, l))),
        h('div.segmented', [['newest', 'Newest'], ['oldest', 'Oldest'], ['popular', 'Popular']].map(([s, l]) => h(`a${sort === s ? '.on' : ''}`, { href: href({ sort: s === 'newest' ? '' : s }) }, l))))),
    groups.length ? groups.map(([g, rows]) => h('div.credit-group',
      h('h3.credit-group-title', GROUP_LABEL[g] || g, h('span.count', rows.length)),
      h('ol.credit-list', rows.map(creditRow)))) : emptyState('No credits to show.')));

  if (p.collaborators?.length) {
    page.append(h('section.shelf', h('header.shelf-head', h('h2', 'Frequent collaborators')),
      h('div.people-grid.row-scroll', p.collaborators.slice(0, 12).map((c) => personCard(c, `${c.shared} titles together`)))));
  }
  if (p.stats?.genres?.length) {
    const max = p.stats.genres[0].count;
    page.append(h('section.shelf', h('header.shelf-head', h('h2', 'Genres')), h('div.bars', p.stats.genres.map((g) => h('div.bar-row',
      h('a.bar-label', { href: `#/genre/${encodeURIComponent(g.name)}` }, g.name), h('span.bar-track', h('span.bar-fill', { style: { width: `${(g.count / max) * 100}%` } })), h('span.bar-value', g.count))))));
  }
  return h('div.person-root', hero, page);
}

function bio(text) {
  const p = h('p.p-bio', text);
  if (text.length < 500) return p;
  p.classList.add('clamped');
  const more = h('button.read-more', { type: 'button', onclick: () => { p.classList.toggle('clamped'); more.textContent = p.classList.contains('clamped') ? 'Read more' : 'Read less'; } }, 'Read more');
  return h('div', p, more);
}

function creditRow(c) {
  const m = c.media;
  return h('li.credit-row',
    h('span.credit-year', m.year || '—'),
    h('a.credit-cover', { href: titleHref(m), tabIndex: -1, 'aria-hidden': 'true' }, poster(m, 'xs')),
    h('div.credit-main',
      h('a.credit-title', { href: titleHref(m) }, m.title),
      h('div.credit-role', c.group === 'Acting' ? (c.character ? `as ${c.character}` : 'Cast') : c.group === 'Voice' ? (!c.character ? 'Voice' : /voice/i.test(c.character) ? c.character : `voice of ${c.character}`) : c.role, m.type === 'tv' ? h('span.credit-type', 'TV') : null)),
    planButton(m, { short: true }));
}
