// Person page: who they are, what they're known for, everything they've been in (by role), and who they
// work with most. Layout after AniList's staff pages, with Kitsu-style sections.
import { getEntry, getSettings, statusLabel, STATUSES } from '../store.js';
import { h, icon, poster, titleHref, card, personCard, shelf, onImageFail } from '../ui.js';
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
  const facts = [
    p.born && h('div.p-fact', h('span', 'Born'), h('strong', fmtDate(p.born), !p.died && a != null ? ` (age ${a})` : '')),
    p.died && h('div.p-fact', h('span', 'Died'), h('strong', fmtDate(p.died), a != null ? ` (aged ${a})` : '')),
    p.birthplace && h('div.p-fact', h('span', 'Birthplace'), h('strong', p.birthplace)),
    h('div.p-fact', h('span', 'Known for'), h('strong', p.department === 'Voice' ? 'Voice acting' : p.department || '—')),
    h('div.p-fact', h('span', 'Titles'), h('strong', String(credits.length ? new Set(credits.map((c) => c.media.id)).size : 0))),
    p.stats?.firstYear && h('div.p-fact', h('span', 'Active'), h('strong', p.stats.firstYear === p.stats.lastYear ? p.stats.firstYear : `${p.stats.firstYear}–${p.stats.lastYear}`)),
  ].filter(Boolean);

  const initials = p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
  const tint = [...p.name].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
  const photo = h('figure.p-photo', h('div.person-face.large', { style: { '--tint': tint } }, h('span', initials),
    p.photo && (() => { const img = h('img', { src: p.photo, alt: '' }); onImageFail(img, () => img.remove()); return img; })()),
    p.photoCredit && h('figcaption.small.muted', p.photoCredit.replace(/ · /g, ' ⋅ ')));

  const links = Object.entries(p.links || {}).filter(([, u]) => u);
  const header = h('section.p-header',
    photo,
    h('div.p-body',
      h('div.eyebrow', p.department === 'Acting' ? 'Actor' : p.department === 'Voice' ? 'Voice actor' : p.department === 'Directing' ? 'Director' : p.department || 'Person'),
      h('h1.p-name', p.name),
      (p.description || p.occupations?.length > 0) ? h('p.p-desc', p.description || p.occupations.join(', ')) : null,
      h('div.p-facts', facts),
      p.bio && bio(p.bio),
      links.length ? h('div.row.p-links', links.map(([k, u]) => h('a.btn-ghost.small', { href: u, target: '_blank', rel: 'noopener' }, icon('ext'), k === 'wikipedia' ? 'Wikipedia' : 'Wikidata'))) : null));

  // Full-bleed header: their photo (or best-known poster) blurred behind them.
  const art = p.photo || knownFor.find((m) => m.poster)?.poster;
  const hero = h('div.p-hero', { style: art ? { '--poster-img': `url("${art}")`, '--tint': tint } : { '--tint': tint } },
    h('div.p-hero-art', { 'aria-hidden': 'true' }), h('div.container', header));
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
      h('ol.credit-list', rows.map(creditRow)))) : h('p.empty', 'No credits to show.')));

  const side = h('div.p-extra');
  if (p.collaborators?.length) {
    side.append(h('section.panel', h('h2', 'Frequent collaborators'),
      h('div.people-grid.compact', p.collaborators.slice(0, 8).map((c) => personCard(c, `${c.shared} titles together`)))));
  }
  if (p.stats?.genres?.length) {
    const max = p.stats.genres[0].count;
    side.append(h('section.panel', h('h2', 'Genres'), h('div.bars', p.stats.genres.map((g) => h('div.bar-row',
      h('span.bar-label', g.name), h('span.bar-track', h('span.bar-fill', { style: { width: `${(g.count / max) * 100}%` } })), h('span.bar-value', g.count))))));
  }
  if (side.childNodes.length) page.append(side);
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
  const entry = getEntry(m.id);
  return h('li.credit-row',
    h('span.credit-year', m.year || '—'),
    h('a.credit-cover', { href: titleHref(m), tabIndex: -1 }, poster(m, 'xs')),
    h('div.credit-main',
      h('a.credit-title', { href: titleHref(m) }, m.title),
      h('div.credit-role', c.group === 'Acting' ? (c.character ? `as ${c.character}` : 'Cast') : c.group === 'Voice' ? (!c.character ? 'Voice' : /voice/i.test(c.character) ? c.character : `voice of ${c.character}`) : c.role, m.type === 'tv' ? h('span.credit-type', 'TV') : null)),
    entry ? h('span.status-dot.small', { style: { '--c': STATUSES[entry.status].color } }, statusLabel(entry.status, m.type)) : h('span'));
}
