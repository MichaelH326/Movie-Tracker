// Title page. Layout after Kitsu (banner, overlapping cover, tabs, library box), styling after AniList
// (navy cards, ranking badges, two-sided cast cards), information density after MyAnimeList (data sidebar).
import { getEntry, getSettings, saveEntry, statusLabel, STATUSES } from '../store.js';
import { h, icon, poster, runtime, cardGrid, progressBar, plusOne, paletteFor, toast, statusPicker, quickRating } from '../ui.js';
import { details, coverSource, personSlug, peopleAvailable } from '../api.js';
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
  // Banner: the backdrop if there is one, else the poster itself, blurred, else the poster's palette.
  const banner = h(`div.banner${!media.backdrop && media.poster ? '.from-poster' : ''}`, { style: {
    '--hero-bg': pbg, '--hero-ac': pac,
    ...(media.backdrop ? { '--backdrop': `url("${media.backdrop}")` } : media.poster ? { '--poster-img': `url("${media.poster}")` } : {}),
  } }, h('div.banner-shade'));
  // Real backdrop, looked up live (not stored) when the title has none of its own.
  if (!media.backdrop) requestCover(media, (c) => { if (c?.backdrop) banner.style.setProperty('--backdrop', `url("${c.backdrop}")`); });

  const header = h('div.media-header',
    h('div.container.media-header-wrap',
      h('div.cover-col',
        h('figure.cover', poster(media, 'lg'), media.posterCredit && h('figcaption.small.muted', media.posterCredit.replace(/ · /g, ' ⋅ ')))),
      entryBar(media),
      h('div.media-head-body',
        h('h1.media-title', media.title),
        media.originalTitle && media.originalTitle !== media.title && h('div.media-native', media.originalTitle),
        h('div.media-chips',
          h('span.fmt', media.format || (isTv ? 'TV' : 'Movie')),
          media.year && h('span', media.year),
          isTv ? media.episodes && h('span', `${media.episodes} episodes`) : media.runtime && h('span', runtime(media.runtime)),
          media.rating ? h('span.score-chip', { title: `${media.ratingSource || 'Score'}` }, icon('star'), `${media.rating}%`) : null,
          media.extra?.trailer && h('button.trailer-btn', { type: 'button', onclick: () => openTrailer(media) }, icon('play'), 'Trailer')),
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

/** Everything about your entry in one place: status, favourite, rating, and episode progress for shows. */
function entryBar(media) {
  const entry = getEntry(media.id);
  const st = entry && STATUSES[entry.status];
  const statusBtn = h(`button.status-btn${entry ? '.has-entry' : ''}`, {
    type: 'button', 'aria-haspopup': 'menu', style: st ? { '--c': st.color } : null,
    onclick: (e) => statusPicker(media, e.currentTarget),
  }, entry ? [h('span.status-btn-dot'), statusLabel(entry.status, media.type)] : [icon('plus'), 'Add to list'], icon('chevron'));
  const fav = h(`button.fav-btn${entry?.favorite ? '.on' : ''}`, {
    type: 'button', 'aria-pressed': String(Boolean(entry?.favorite)), 'aria-label': entry?.favorite ? 'Remove from favourites' : 'Add to favourites', title: 'Favourite',
    onclick: () => { const on = !getEntry(media.id)?.favorite; saveEntry(media, { favorite: on, ...(getEntry(media.id) ? {} : { status: 'planning' }) }); toast(on ? 'Added to favourites' : 'Removed from favourites'); },
  }, icon('heart'));
  return h('div.entry-bar',
    h('div.entry-main', statusBtn, fav),
    entry && quickRating(media),
    entry && media.type === 'tv' && h('div.entry-progress', h('span.quick-rate-label', 'Episodes'), h('div.entry-progress-row', progressBar(entry), plusOne(entry))));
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
    [isTv ? 'Created by' : 'Director', (() => {
      const names = staff.filter((s) => s.role === 'Director' || s.role === 'Creator').map((s) => s.name);
      if (!names.length) return '';
      return peopleAvailable() ? h('span.genre-links', names.map((n, i) => [i ? ', ' : '', h('a', { href: `#/person/${personSlug(n)}` }, n)])) : names.join(', ');
    })()],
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
  const out = [];
  if (x.watch?.length || x.freeVideo) out.push(section('Where to watch', watchRow(x)));
  if (x.trailer) out.push(section('Trailer', liteTrailer(x.trailer, media.title)));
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

// Cast and crew link to their person pages when the catalog has people.
const personHref = (name, id) => (peopleAvailable() ? `#/person/${id || personSlug(name)}` : null);

function charCard(c) {
  const href = personHref(c.name, c.personId);
  return h(href ? 'a.char-card' : 'div.char-card', href ? { href, title: `${c.name}${c.character ? ` as ${c.character}` : ''}` } : null,
    h('div.char-side', avatar(c.character || c.name, c.characterPhoto, '.sq'), h('div', h('div.char-name', c.character || '—'), h('div.char-role', 'Character'))),
    h('div.char-side.actor', h('div', h('div.char-name', c.name), h('div.char-role', 'Cast')), avatar(c.name, c.photo, '.sq')));
}

function staffCard(s) {
  const href = personHref(s.name, s.personId);
  return h(href ? 'a.staff-card' : 'div.staff-card', href ? { href } : null, avatar(s.name, s.photo, '.sq'), h('div', h('div.char-name', s.name), h('div.char-role', s.role)));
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

// ---------- trailers & where to watch ----------

const SERVICE_COLORS = { Netflix: '#e50914', 'Prime Video': '#00a8e1', 'Disney+': '#1a3fd1', 'Apple TV': '#444b55', Hulu: '#1ce783', Max: '#2a3bff', Plex: '#e5a00d' };

// These are the title's pages on each service (from Wikidata), not a promise it's streaming in your region,
// so the wording says "Find on"; Plex's page lists where it can be streamed, rented or bought.
const WATCH_ORDER = ['Netflix', 'Prime Video', 'Disney+', 'Max', 'Hulu', 'Apple TV', 'Plex'];
function watchRow(x) {
  const watch = [...(x.watch || [])].sort((a, b) => WATCH_ORDER.indexOf(a.name) - WATCH_ORDER.indexOf(b.name));
  return h('div',
    h('div.watch-row',
    watch.map((w) => h('a.watch-link', { href: w.url, target: '_blank', rel: 'noopener', style: { '--svc': SERVICE_COLORS[w.name] || 'var(--accent)' } },
      h('span.watch-dot'), h('span', h('small', w.name === 'Plex' ? 'Where to stream' : 'Find on'), w.name), icon('ext'))),
    x.freeVideo && h('a.watch-link.free', { href: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(x.freeVideo)}`, target: '_blank', rel: 'noopener', style: { '--svc': '#4fcf8a' } },
      h('span.watch-dot'), h('span', h('small', 'Free to watch'), 'Wikimedia Commons'), icon('ext'))),
    watch.length ? h('p.watch-note.small.muted', 'Links open each service’s page for this title. What’s available depends on your region and subscription.') : null);
}

const ytEmbed = (id) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;

/** Click-to-play: shows YouTube's thumbnail; the player (and any YouTube request) only loads on click. */
function liteTrailer(id, title) {
  const box = h('div.trailer');
  const btn = h('button.trailer-play', { type: 'button', 'aria-label': `Play trailer for ${title}`, style: { backgroundImage: `url("https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg")` },
    onclick: () => box.replaceChildren(h('iframe', { src: ytEmbed(id), title: `${title} trailer`, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' })),
  }, h('span.trailer-icon', icon('play')));
  box.append(btn, h('a.trailer-yt.small', { href: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, target: '_blank', rel: 'noopener' }, 'Watch on YouTube'));
  return box;
}

function openTrailer(media) {
  const id = media.extra.trailer;
  const dlg = h('dialog.modal.trailer-modal', { 'aria-label': `${media.title} trailer` });
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.append(h('header.modal-head', h('div', h('h2', `${media.title}`), h('div.muted.small', 'Trailer')),
    h('button.icon-btn', { type: 'button', 'aria-label': 'Close', onclick: close }, icon('x'))),
    h('div.trailer', h('iframe', { src: ytEmbed(id), title: `${media.title} trailer`, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' })));
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  dlg.addEventListener('cancel', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}
