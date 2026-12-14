// Title page. Layout after Kitsu (banner, overlapping cover, tabs, library box), styling after AniList
// (navy cards, ranking badges, two-sided cast cards), information density after MyAnimeList (data sidebar).
import { getEntry, getSettings, saveEntry, removeEntry, statusLabel, STATUSES, STATUS_ORDER } from '../store.js';
import { h, icon, poster, runtime, entryEditor, cardGrid, formatScore, progressBar, plusOne, paletteFor, toast, openEditor } from '../ui.js';
import { details, coverSource } from '../api.js';
import { requestCover } from '../covers.js';

const LINK_NAMES = { imdb: 'IMDb', wikipedia: 'Wikipedia', wikidata: 'Wikidata', tvmaze: 'TVmaze' };
const SEASONS = ['Winter', 'Winter', 'Spring', 'Spring', 'Spring', 'Summer', 'Summer', 'Summer', 'Fall', 'Fall', 'Fall', 'Winter'];

const fmtDate = (d) => {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  if (!m) return String(y);
  return new Date(Date.UTC(y, m - 1, day || 1)).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: day ? 'numeric' : undefined, timeZone: 'UTC' });
};
const money = (n) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)} billion` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)} million` : `$${n.toLocaleString()}`);
const avatar = (name, src, cls = '') => src
  ? h(`img.avatar${cls}`, { src, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(avatar(name, '', cls)) })
  : h(`span.avatar${cls}`, { 'aria-hidden': 'true' }, (name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join(''));

export default async function detail({ params: [id], query }) {
  const media = await details(id);
  const isTv = media.type === 'tv';
  const x = media.extra || {};

  if (isTv && !getSettings().showsEnabled) {
    return h('div.page', h('div.notice', h('div', h('strong', 'Shows are turned off.'), ' Turn them on in Settings to track ', media.title, '.'),
      h('a.btn.small', { href: '#/settings' }, 'Settings')));
  }

  const staff = [
    ...(media.director || '').split(', ').filter(Boolean).map((name) => ({ name, role: isTv ? 'Creator' : 'Director' })),
    ...(x.staff || []),
  ];
  const tabs = [
    ['overview', 'Overview'],
    media.cast?.length && ['cast', 'Cast'],
    staff.length && ['staff', 'Staff'],
    isTv && (media.episodeList?.length || media.seasonList?.length) && ['episodes', 'Episodes'],
  ].filter(Boolean);
  const tab = tabs.some(([k]) => k === query.tab) ? query.tab : 'overview';

  const [pbg, pac] = paletteFor(media);
  const banner = h('div.banner', { style: { '--hero-bg': pbg, '--hero-ac': pac, ...(media.backdrop ? { '--backdrop': `url("${media.backdrop}")` } : {}) } },
    h('div.banner-shade'));
  // Real backdrop, looked up live (not stored) when the title has none of its own.
  if (!media.backdrop) requestCover(media, (c) => { if (c?.backdrop) banner.style.setProperty('--backdrop', `url("${c.backdrop}")`); });

  const header = h('div.media-header',
    h('div.container.media-header-wrap',
      h('div.cover-col',
        h('figure.cover', poster(media, 'lg'), media.posterCredit && h('figcaption.small.muted', media.posterCredit)),
        listActions(media)),
      h('div.media-head-body',
        h('h1.media-title', media.title),
        media.originalTitle && media.originalTitle !== media.title && h('div.media-native', media.originalTitle),
        h('div.media-chips',
          h('span.fmt', media.format || (isTv ? 'TV' : 'Movie')),
          media.year && h('span', media.year),
          isTv ? media.episodes && h('span', `${media.episodes} episodes`) : media.runtime && h('span', runtime(media.runtime)),
          media.rating ? h('span.score-chip', { title: `${media.ratingSource || 'Score'}` }, icon('star'), `${media.rating}%`) : null),
        description(media.overview || media.description || 'No description yet.'),
        h('nav.media-tabs', { 'aria-label': 'Sections' }, tabs.map(([k, label]) =>
          h(`a${k === tab ? '.on' : ''}`, { href: `#/title/${id}${k === 'overview' ? '' : `?tab=${k}`}`, 'aria-current': k === tab ? 'page' : null }, label))))));

  const content = h('div.container.media-content', sidebar(media, staff), h('div.media-main', ...mainFor(tab, media, staff)));
  const page = h('div.media', banner, header, content);
  return page;
}

function description(text) {
  const p = h('p.media-desc', text);
  if (text.length < 420) return p;
  p.classList.add('clamped');
  const more = h('button.read-more', { type: 'button', onclick: () => { p.classList.toggle('clamped'); more.textContent = p.classList.contains('clamped') ? 'Read more' : 'Read less'; } }, 'Read more');
  return h('div', p, more);
}

/** "Add to List" with a status menu, plus a favourite heart (AniList / Kitsu library controls). */
function listActions(media) {
  const entry = getEntry(media.id);
  const st = entry && STATUSES[entry.status];
  const menu = h('div.list-menu', { role: 'menu', hidden: true },
    STATUS_ORDER.filter((s) => media.type === 'tv' || s !== 'paused').map((s) => h(`button${entry?.status === s ? '.on' : ''}`, {
      type: 'button', role: 'menuitem', style: { '--c': STATUSES[s].color },
      onclick: () => { saveEntry(media, { status: s }); toast(statusLabel(s, media.type)); },
    }, statusLabel(s, media.type))),
    h('hr'),
    h('button', { type: 'button', role: 'menuitem', onclick: () => openEditor(media) }, icon('edit'), 'Open list editor'),
    entry && h('button.danger', { type: 'button', role: 'menuitem', onclick: () => { removeEntry(media.id); toast('Removed from list'); } }, 'Remove from list'));
  const toggle = h('button.list-caret', { type: 'button', 'aria-label': 'List options', 'aria-haspopup': 'menu', onclick: (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    if (!menu.hidden) setTimeout(() => document.addEventListener('click', () => { menu.hidden = true; }, { once: true }));
  } }, icon('chevron'));
  const main = h('button.list-main', {
    type: 'button',
    onclick: () => (entry ? openEditor(media) : (saveEntry(media, { status: 'planning' }), toast(`Added “${media.title}” to Plan to watch`))),
  }, entry ? statusLabel(entry.status, media.type) : 'Add to List');
  const fav = h(`button.fav-btn${entry?.favorite ? '.on' : ''}`, {
    type: 'button', 'aria-pressed': String(Boolean(entry?.favorite)), 'aria-label': 'Favourite',
    onclick: () => { const on = !getEntry(media.id)?.favorite; saveEntry(media, { favorite: on, ...(getEntry(media.id) ? {} : { status: 'planning' }) }); toast(on ? 'Added to favourites' : 'Removed from favourites'); },
  }, icon('heart'));
  return h('div.list-actions', h(`div.list-split${entry ? '.has-entry' : ''}`, { style: st ? { '--c': st.color } : null }, main, toggle, menu), fav);
}

function sidebar(media, staff) {
  const x = media.extra || {};
  const isTv = media.type === 'tv';
  const ended = x.ended;
  const status = isTv ? media.status : media.date && media.date > new Date().toISOString().slice(0, 10) ? 'Upcoming' : 'Released';
  const season = isTv && media.date ? `${SEASONS[Number(media.date.slice(5, 7)) - 1]} ${media.date.slice(0, 4)}` : '';
  const popRank = media.rankings?.find((r) => r.kind === 'popular' && r.scope === 'all');
  const rows = [
    ['Format', media.format || (isTv ? 'TV' : 'Movie')],
    isTv && ['Episodes', media.episodes],
    isTv && ['Seasons', media.seasons],
    [isTv ? 'Episode duration' : 'Duration', media.runtime ? (isTv ? `${media.runtime} mins` : runtime(media.runtime)) : ''],
    ['Status', status],
    [isTv ? 'Start date' : 'Release date', fmtDate(media.date)],
    isTv && ['End date', fmtDate(ended)],
    isTv && ['Season', season],
    isTv && x.schedule && ['Broadcast', `${x.schedule.days.join(', ')}${x.schedule.time ? ` at ${x.schedule.time}` : ''}`],
    ['Score', media.rating ? `${media.rating}%${media.ratingSource ? ` (${media.ratingSource})` : ''}` : ''],
    x.reviews?.rottenTomatoes != null && ['Rotten Tomatoes', `${x.reviews.rottenTomatoes}%`],
    x.reviews?.metacritic != null && ['Metacritic', `${x.reviews.metacritic}/100`],
    ['Popularity', popRank ? `#${popRank.rank}` : ''],
    [isTv ? 'Network' : 'Studios', (x.studios?.length ? x.studios : isTv ? [media.network] : []).filter(Boolean).join(', ')],
    ['Distributors', (x.distributors || []).join(', ')],
    ['Source', (x.source || []).join(', ')],
    [isTv ? 'Created by' : 'Director', staff.filter((s) => s.role === 'Director' || s.role === 'Creator').map((s) => s.name).join(', ')],
    ['Genres', media.genres?.length ? h('span.genre-links', media.genres.map((g, i) => [i ? ', ' : '', h('a', { href: `#/browse?type=${media.type}&genre=${encodeURIComponent(g)}` }, g)])) : ''],
    ['Country', (x.countries || []).join(', ')],
    ['Language', (x.languages || []).join(', ') || media.language],
    ['Rating', x.rating],
    ['Budget', x.budget ? money(x.budget) : ''],
    ['Box office', x.boxOffice ? money(x.boxOffice) : ''],
    ['Awards', media.awards ? `${media.awards} won${x.nominations ? `, ${x.nominations} nominations` : ''}` : ''],
    ['Original title', media.originalTitle && media.originalTitle !== media.title ? media.originalTitle : ''],
    ['Also known as', (x.altTitles || []).length ? h('span.alt-titles', x.altTitles.map((t) => h('span', t))) : ''],
  ].filter((r) => r && r[1] !== '' && r[1] != null && r[1] !== 0);

  const links = Object.entries(media.links || {}).filter(([, url]) => url);
  const tags = (x.tags || []).filter((t) => !media.genres?.some((g) => g.toLowerCase() === t.toLowerCase()));

  return h('aside.media-side',
    media.rankings?.length ? h('div.rankings', media.rankings.map((r) => h(`div.rank.${r.kind}`, icon(r.kind === 'rated' ? 'star' : 'heart'),
      `#${r.rank} ${r.kind === 'rated' ? 'Highest rated' : 'Most popular'} ${r.scope === 'all' ? 'all time' : r.scope}`))) : null,
    h('div.data-card', rows.map(([k, v]) => h('div.data-row', h('div.data-type', k), h('div.data-value', v)))),
    tags.length ? h('div.side-block', h('h3', 'Tags'), h('div.tag-list', tags.slice(0, 16).map((t) => h('span.tag-item', t)))) : null,
    x.watch?.length ? h('div.side-block', h('h3', 'Where to watch'), h('div.ext-list', x.watch.map((w) =>
      h('a.ext-link', { href: w.url, target: '_blank', rel: 'noopener' }, icon('play'), w.name)))) : null,
    links.length || x.website ? h('div.side-block', h('h3', 'External links'), h('div.ext-list',
      x.website && h('a.ext-link', { href: x.website, target: '_blank', rel: 'noopener' }, icon('ext'), 'Official site'),
      links.map(([k, url]) => h('a.ext-link', { href: url, target: '_blank', rel: 'noopener' }, icon('ext'), LINK_NAMES[k] || k)))) : null);
}

function mainFor(tab, media, staff) {
  const isTv = media.type === 'tv';
  if (tab === 'cast') return [section('Cast', h('div.char-grid', media.cast.map(charCard)))];
  if (tab === 'staff') return [section('Staff', h('div.staff-grid', staff.map(staffCard)))];
  if (tab === 'episodes') return [episodes(media)];

  const x = media.extra || {};
  const out = [libraryBox(media)];
  const relations = [
    x.prequel && { ...x.prequel, rel: 'Prequel' },
    x.sequel && { ...x.sequel, rel: 'Sequel' },
  ].filter(Boolean);
  if (relations.length || x.series) {
    out.push(section('Relations', h('div.relations',
      relations.map((r) => h('a.relation', { href: `#/title/${r.id}` }, poster({ title: r.title, type: media.type, genres: media.genres }, 'xs'),
        h('div', h('div.rel-kind', r.rel), h('div.rel-title', r.title)))),
      x.series && h('div.relation', h('span.rel-icon', icon('grid')), h('div', h('div.rel-kind', 'Franchise'), h('div.rel-title', x.series.title))))));
  }
  if (media.cast?.length) out.push(section('Cast', h('div.char-grid', media.cast.slice(0, 6).map(charCard)), media.cast.length > 6 && `#/title/${media.id}?tab=cast`));
  if (staff.length) out.push(section('Staff', h('div.staff-grid', staff.slice(0, 4).map(staffCard)), staff.length > 4 && `#/title/${media.id}?tab=staff`));
  if (isTv && media.seasonList?.length) out.push(section('Seasons', h('div.season-strip', media.seasonList.map((s) =>
    h('a.season-pill', { href: `#/title/${media.id}?tab=episodes` }, h('strong', `S${s.n}`), h('span', `${s.episodes} eps`))))));
  if (media.recommendations?.length) out.push(section('Recommendations', cardGrid(media.recommendations.slice(0, 12))));
  if (media.sources?.length) {
    out.push(h('footer.sources', coverSource() && h('div.muted', 'Cover art from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.'),
      h('span.muted', 'Data: '), media.sources.map((s, i) => [i ? ' ⋅ ' : '',
      h('a', { href: s.sourceUrl || s.url, target: '_blank', rel: 'noopener' }, s.name), h('span.muted', ` (${s.license})`)])));
  }
  return out;
}

function section(title, body, moreHref) {
  return h('section.m-section', h('header.m-head', h('h2', title), moreHref && h('a.more', { href: moreHref }, 'View all')), body);
}

/** Kitsu-style library entry box, with the full editor folded away. */
function libraryBox(media) {
  const entry = getEntry(media.id);
  const isTv = media.type === 'tv';
  return h('section.library-box',
    h('div.lib-row',
      h('div', h('div.lib-label', 'Your library'),
        h('div.lib-status', entry ? h('span.status-dot', { style: { '--c': STATUSES[entry.status].color } }, statusLabel(entry.status, media.type)) : 'Not in your library')),
      entry && h('div', h('div.lib-label', 'Your score'), h('div.lib-value', entry.score ? formatScore(entry.score) : '–')),
      entry && isTv && h('div.lib-progress', h('div.lib-label', 'Progress'), h('div.lib-progress-row', progressBar(entry), plusOne(entry)))),
    h('details.more-fields', h('summary', entry ? 'Edit score, dates and notes' : 'Add with score, dates and notes'), entryEditor(media)));
}

function charCard(c) {
  return h('div.char-card',
    h('div.char-side', avatar(c.character || c.name, c.characterPhoto, '.sq'), h('div', h('div.char-name', c.character || '—'), h('div.char-role', 'Character'))),
    h('div.char-side.actor', h('div', h('div.char-name', c.name), h('div.char-role', 'Cast')), avatar(c.name, c.photo, '.sq')));
}

function staffCard(s) {
  return h('div.staff-card', avatar(s.name, s.photo, '.sq'), h('div', h('div.char-name', s.name), h('div.char-role', s.role)));
}

/** Episode guide with watched state: clicking an episode sets progress to it (MAL-style episode list). */
function episodes(media) {
  const entry = getEntry(media.id);
  const progress = entry?.progress || 0;
  const list = media.episodeList?.length
    ? media.episodeList
    : (media.seasonList || []).flatMap((s) => Array.from({ length: s.episodes }, (_, i) => ({ s: s.n, e: i + 1, name: '' })));
  const bySeason = Map.groupBy ? Map.groupBy(list, (e) => e.s) : list.reduce((m, e) => m.set(e.s, [...(m.get(e.s) || []), e]), new Map());
  let index = 0;
  return h('div', [...bySeason].map(([s, eps]) => section(`Season ${s}`, h('ol.ep-list', { id: `s${s}` }, eps.map((ep) => {
    const n = ++index;
    const watched = n <= progress;
    return h(`li.ep${watched ? '.watched' : ''}`,
      h('button.ep-check', {
        type: 'button', 'aria-pressed': String(watched), 'aria-label': `Mark ${ep.name || `episode ${ep.e}`} ${watched ? 'unwatched' : 'watched'}`,
        onclick: () => saveEntry(media, { progress: watched ? n - 1 : n, status: (entry?.status && entry.status !== 'planning') ? entry.status : 'watching' }),
      }, icon('check')),
      h('span.ep-num', `${ep.e}`),
      h('span.ep-name', ep.name || `Episode ${ep.e}`),
      ep.rating ? h('span.ep-rating', icon('star'), ep.rating.toFixed(1)) : h('span'),
      h('span.ep-date', fmtDate(ep.date)));
  })))));
}
