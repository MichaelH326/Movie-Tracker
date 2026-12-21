// Title page, laid out to present data: a full-bleed header (cover, title, key numbers, genres, credits, summary,
// then your library actions and the trailer in one row), then a details spec sheet, cast, crew, relations and similar titles. Where-to-watch
// links and rankings sit in the side column; the trailer has its own Media tab.
import { getEntry, getSettings, saveEntry, statusLabel, STATUSES } from '../store.js';
import { h, icon, poster, runtime, card, shelf, onImageFail, progressBar, plusOne, toast, statusPicker, quickRating, markWatched } from '../ui.js';
import { details, coverSource, personSlug, peopleAvailable } from '../api.js';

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
  ? (() => { const img = h(`img.avatar${cls}`, { src, alt: '', loading: 'lazy' }); onImageFail(img, () => img.replaceWith(avatar(name, '', cls))); return img; })()
  : h(`span.avatar${cls}`, { 'aria-hidden': 'true' }, (name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join(''));

export default async function detail({ params: [id], query }) {
  const media = await details(id);
  const isTv = media.type === 'tv';
  const x = media.extra || {};

  if (isTv && !getSettings().showsEnabled) {
    return h('div.page', h('div.notice', h('div', h('strong', 'Shows are turned off.'), ' Turn them on in Settings to track ', media.title, '.'),
      h('a.btn.small', { href: '#/settings' }, 'Settings')));
  }

  // Directors / creators (with person ids and photos from the server's crew list when present), then other staff.
  const staff = [
    ...(media.crew?.length ? media.crew : (media.director || '').split(', ').filter(Boolean).map((name) => ({ name, role: isTv ? 'Creator' : 'Director' }))),
    ...(x.staff || []),
  ];
  const tabs = [
    ['overview', 'Overview'],
    (media.cast?.length || staff.length) && ['cast', 'Cast & crew'],
    isTv && (media.episodeList?.length || media.seasonList?.length) && ['episodes', 'Episodes'],
    (x.trailer || x.freeVideo) && ['media', 'Media'],
  ].filter(Boolean);
  const tab = tabs.some(([k]) => k === query.tab) ? query.tab : 'overview';
  const directors = staff.filter((s) => s.role === 'Director' || s.role === 'Creator').map((s) => s.name);

  const head = h('section.t-head',
    h('div.container.t-head-grid',
      h('figure.t-cover', poster(media, 'lg'), media.posterCredit && h('figcaption.small.muted', media.posterCredit.replace(/ · /g, ' ⋅ '))),
      h('div.t-info',
        h('div.t-eyebrow', [media.format || (isTv ? 'TV' : 'Movie'), isTv ? yearSpan(media) : media.year].filter(Boolean).join(' ⋅ ')),
        h('h1.t-title', media.title),
        media.originalTitle && media.originalTitle !== media.title && h('div.t-native', media.originalTitle),
        statStrip(media),
        media.genres?.length ? h('div.t-genres', media.genres.map((g) => h('a.genre-chip', { href: genreLink(g, media.type) }, g)),
          (media.subgenres || []).filter((g) => !media.genres.includes(g)).map((g) => h('a.genre-chip.sub', { href: genreLink(g, media.type) }, g))) : null,
        directors.length ? h('div.t-credit', h('span.muted', isTv ? 'Created by ' : 'Directed by '), names(directors)) : null,
        x.trailer && h('button.btn-ghost.small.t-trailer', { type: 'button', onclick: () => openTrailer(media) }, icon('play'), 'Trailer'),
        h('div.t-actions', entryBar(media)),
        description(media.overview || media.description || 'No description yet.'),
        watchLine(media))),
    h('div.container', h('nav.media-tabs', { 'aria-label': 'Sections' }, tabs.map(([k, label]) =>
      h(`a${k === tab ? '.on' : ''}`, { href: `#/title/${id}${k === 'overview' ? '' : `?tab=${k}`}`, 'aria-current': k === tab ? 'page' : null }, label)))));

  return h('div.media', head, h('div.container.t-body.single', h('div.t-main', ...mainFor(tab, media, staff), tab === 'overview' ? linksFooter(media) : null)));
}

const genreLink = (g, type) => `#/genre/${encodeURIComponent(g)}${type === 'tv' ? '?type=tv' : ''}`;

const yearSpan = (m) => {
  const end = m.extra?.ended?.slice(0, 4);
  return m.year ? (m.status === 'Running' ? `${m.year}–present` : end && end !== String(m.year) ? `${m.year}–${end}` : m.year) : '';
};

function names(list) {
  return peopleAvailable()
    ? h('span.genre-links', list.map((n, i) => [i ? ', ' : '', h('a', { href: `#/person/${personSlug(n)}` }, n)]))
    : list.join(', ');
}

/** The key numbers, each in its own tile: score, rankings, length, release. */
function statStrip(m) {
  const isTv = m.type === 'tv';
  const rated = m.rankings?.find((r) => r.kind === 'rated' && r.scope === 'all');
  const popular = m.rankings?.find((r) => r.kind === 'popular' && r.scope === 'all');
  const tiles = [
    m.rating ? ['Score', m.ratingSource === 'Metacritic' ? `${m.rating}/100` : `${m.rating}%`, m.ratingSource || ''] : null,
    rated ? ['Ranked', `#${rated.rank}`, 'highest rated'] : popular ? ['Popularity', `#${popular.rank}`, 'all time'] : null,
    isTv ? (m.episodes ? ['Episodes', String(m.episodes), m.seasons ? `${m.seasons} season${m.seasons > 1 ? 's' : ''}` : ''] : null)
      : (m.runtime ? ['Runtime', runtime(m.runtime), ''] : null),
    m.date ? [isTv ? 'First aired' : 'Released', fmtDate(m.date), ''] : null,
  ].filter(Boolean).slice(0, 4); // four figures at most: awards and the rest live in Details
  if (!tiles.length) return null;
  return h('div.stat-strip', tiles.map(([label, value, sub]) => h('div.stat-tile', h('span.st-label', label), h('strong.st-value', value), sub && h('span.st-sub', sub))));
}

function description(text) {
  const p = h('p.media-desc', text);
  if (text.length < 420) return p;
  p.classList.add('clamped');
  const more = h('button.read-more', { type: 'button', onclick: () => { p.classList.toggle('clamped'); more.textContent = p.classList.contains('clamped') ? 'Read more' : 'Read less'; } }, 'Read more');
  return h('div', p, more);
}

const unreleased = (m) => Boolean(m.date && m.date > new Date().toISOString().slice(0, 10));

/**
 * Everything about your entry in one place. The two things people come here to do, plan it or mark it watched, are
 * one tap each; the status button opens the rest. Then favourite, rating, and episode progress for shows.
 */
function entryBar(media) {
  const entry = getEntry(media.id);
  const st = entry && STATUSES[entry.status];
  const isTv = media.type === 'tv';
  const statusBtn = !entry ? h('button.status-btn', {
    type: 'button', onclick: () => { saveEntry(media, { status: 'planning' }); toast(`Added to ${statusLabel('planning', media.type)}`); },
  }, icon('plus'), statusLabel('planning', media.type)) : h('button.status-btn.has-entry', {
    type: 'button', 'aria-haspopup': 'menu', style: { '--c': st.color },
    onclick: (e) => statusPicker(media, e.currentTarget),
  }, h('span.status-btn-dot'), statusLabel(entry.status, media.type), icon('chevron'));
  // The likely next step: a film gets watched, a show gets started. Not offered before a film is out.
  const next = isTv
    ? (!entry || entry.status === 'planning') && h('button.next-btn', { type: 'button', onclick: () => { saveEntry(media, { status: 'watching' }); toast('Added to Watching'); } }, icon('play'), 'Start watching')
    : (!entry || ['planning', 'watching', 'paused'].includes(entry.status)) && !unreleased(media) && h('button.next-btn', { type: 'button', onclick: () => markWatched(media) }, icon('check'), 'Watched');
  const fav = h(`button.fav-btn${entry?.favorite ? '.on' : ''}`, {
    type: 'button', 'aria-pressed': String(Boolean(entry?.favorite)), 'aria-label': entry?.favorite ? 'Remove from favorites' : 'Add to favorites', title: 'Favorite',
    onclick: () => { const on = !getEntry(media.id)?.favorite; saveEntry(media, { favorite: on, ...(getEntry(media.id) ? {} : { status: 'planning' }) }); toast(on ? 'Added to favorites' : 'Removed from favorites'); },
  }, icon('heart'));
  return h('div.entry-bar',
    h(`div.entry-main${next ? '.two' : ''}`, statusBtn, next, fav),
    (isTv ? entry : !unreleased(media)) && quickRating(media),
    entry && media.type === 'tv' && h('div.entry-progress', h('span.quick-rate-label', 'Episodes'), h('div.entry-progress-row', progressBar(entry), plusOne(entry))));
}

/** Every fact we have, as a spec sheet. Rows without data are left out. */
function specRows(media, staff) {
  const x = media.extra || {};
  const isTv = media.type === 'tv';
  const status = isTv ? media.status : media.date && media.date > new Date().toISOString().slice(0, 10) ? 'Upcoming' : 'Released';
  const season = isTv && media.date ? `${SEASONS[Number(media.date.slice(5, 7)) - 1]} ${media.date.slice(0, 4)}` : '';
  return [
    ['Format', media.format || (isTv ? 'TV' : 'Movie')],
    ['Status', status],
    [isTv ? 'First aired' : 'Release date', fmtDate(media.date)],
    isTv && ['Last aired', fmtDate(x.ended)],
    isTv && ['Season', season],
    isTv && x.schedule && ['Broadcast', `${x.schedule.days.join(', ')}${x.schedule.time ? ` at ${x.schedule.time}` : ''}`],
    [isTv ? 'Episode length' : 'Runtime', media.runtime ? (isTv ? `${media.runtime} min` : runtime(media.runtime)) : ''],
    isTv && ['Episodes', media.episodes ? `${media.episodes}${media.seasons ? ` in ${media.seasons} season${media.seasons > 1 ? 's' : ''}` : ''}` : ''],
    [isTv ? 'Network' : 'Studios', (x.studios?.length ? x.studios : isTv ? [media.network] : []).filter(Boolean).join(', ')],
    ['Distributors', (x.distributors || []).join(', ')],
    ['Source', (x.source || []).join(', ')],
    ['Country', (x.countries || []).join(', ')],
    ['Language', (x.languages || []).join(', ') || media.language],
    ['Age rating', x.rating],
    ['Rotten Tomatoes', x.reviews?.rottenTomatoes != null ? `${x.reviews.rottenTomatoes}%` : ''],
    ['Metacritic', x.reviews?.metacritic != null ? `${x.reviews.metacritic}/100` : ''],
    ['Budget', x.budget ? money(x.budget) : ''],
    ['Box office', x.boxOffice ? money(x.boxOffice) : ''],
    ['Awards', media.awards ? `${media.awards} won${x.nominations ? `, ${x.nominations} nominations` : ''}` : ''],
    ['Original title', media.originalTitle && media.originalTitle !== media.title ? media.originalTitle : ''],
    ['Also known as', (x.altTitles || []).length ? h('span.alt-titles', x.altTitles.slice(0, 4).map((t) => h('span', t))) : ''],
  ].filter((r) => r && r[1] !== '' && r[1] != null && r[1] !== 0);
}

/** "Watch on Netflix · Prime Video": the service pages, as one quiet line under the summary. */
function watchLine(media) {
  const x = media.extra || {};
  const watch = [...(x.watch || [])].sort((a, b) => WATCH_ORDER.indexOf(a.name) - WATCH_ORDER.indexOf(b.name)).slice(0, 5);
  if (!watch.length && !x.freeVideo) return null;
  return h('div.t-watch', h('span.muted', 'Watch on '),
    watch.map((w, i) => [i ? h('span.dot', ' · ') : null, h('a', { href: w.url, target: '_blank', rel: 'noopener' }, w.name)]),
    x.freeVideo ? [watch.length ? h('span.dot', ' · ') : null, h('a', { href: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(x.freeVideo)}`, target: '_blank', rel: 'noopener' }, 'Free on Wikimedia Commons')] : null);
}

/** Links and tags, small, at the end of the page. */
function linksFooter(media) {
  const x = media.extra || {};
  const links = Object.entries(media.links || {}).filter(([, url]) => url);
  const tags = (x.tags || []).filter((t) => !media.genres?.some((g) => g.toLowerCase() === t.toLowerCase())).slice(0, 12);
  if (!links.length && !x.website && !tags.length) return null;
  return h('footer.t-footer',
    links.length || x.website ? h('div.t-links', x.website && h('a', { href: x.website, target: '_blank', rel: 'noopener' }, 'Official site', icon('ext')),
      links.map(([k, url]) => h('a', { href: url, target: '_blank', rel: 'noopener' }, LINK_NAMES[k] || k, icon('ext')))) : null,
    tags.length ? h('div.tag-list', tags.map((t) => h('span.tag-item', t))) : null);
}

function side(media) {
  const x = media.extra || {};
  const links = Object.entries(media.links || {}).filter(([, url]) => url);
  const tags = (x.tags || []).filter((t) => !media.genres?.some((g) => g.toLowerCase() === t.toLowerCase()));
  const watch = [...(x.watch || [])].sort((a, b) => WATCH_ORDER.indexOf(a.name) - WATCH_ORDER.indexOf(b.name));
  return h('aside.t-side',
    media.rankings?.length ? h('div.side-card', h('h3', 'Rankings'), h('div.rankings', media.rankings.map((r) => h(`div.rank.${r.kind}`, icon(r.kind === 'rated' ? 'star' : 'heart'),
      h('span', h('strong', `#${r.rank}`), ` ${r.kind === 'rated' ? 'Highest rated' : 'Most popular'} ${r.scope === 'all' ? 'all time' : r.scope}`))))) : null,
    watch.length || x.freeVideo ? h('div.side-card', h('h3', 'Available on'),
      h('ul.avail-list', watch.map((w) => h('li', h('a', { href: w.url, target: '_blank', rel: 'noopener' }, w.name, icon('ext')))),
        x.freeVideo && h('li', h('a', { href: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(x.freeVideo)}`, target: '_blank', rel: 'noopener' }, 'Free on Wikimedia Commons', icon('ext')))),
      watch.length ? h('p.small.muted.avail-note', 'Service pages for this title; availability varies by region.') : null) : null,
    links.length || x.website ? h('div.side-card', h('h3', 'Links'), h('ul.avail-list',
      x.website && h('li', h('a', { href: x.website, target: '_blank', rel: 'noopener' }, 'Official site', icon('ext'))),
      links.map(([k, url]) => h('li', h('a', { href: url, target: '_blank', rel: 'noopener' }, LINK_NAMES[k] || k, icon('ext')))))) : null,
    tags.length ? h('div.side-card', h('h3', 'Tags'), h('div.tag-list', tags.slice(0, 16).map((t) => h('span.tag-item', t)))) : null);
}

/** Round photo + name + role; links to the person page. */
function castChip(c, sub) {
  const href = personHref(c.name, c.personId);
  return h(href ? 'a.cast-chip' : 'div.cast-chip', href ? { href } : null,
    avatar(c.name, c.photo, '.round'),
    h('div.cast-text', h('div.cast-name', c.name), h('div.cast-sub', sub)));
}

function mainFor(tab, media, staff) {
  const isTv = media.type === 'tv';
  const x = media.extra || {};
  if (tab === 'cast') {
    return [
      splitCast(media.cast).onScreen.length && section('Cast', h('div.cast-grid', splitCast(media.cast).onScreen.map((c) => castChip(c, c.character || 'Cast')))),
      splitCast(media.cast).voices.length && section('Voice cast', h('div.cast-grid', splitCast(media.cast).voices.map((c) => castChip(c, voiceRole(c))))),
      staff.length && section('Crew', h('div.cast-grid', staff.map((s) => castChip(s, s.role)))),
    ].filter(Boolean);
  }
  if (tab === 'episodes') return [episodes(media)];
  if (tab === 'media') {
    return [
      x.trailer && section('Trailer', liteTrailer(x.trailer, media.title)),
      x.freeVideo && section('Full video', h('p', 'This title is available free on Wikimedia Commons: ',
        h('a', { href: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(x.freeVideo)}`, target: '_blank', rel: 'noopener' }, x.freeVideo.replace(/_/g, ' ')))),
    ].filter(Boolean);
  }

  const rows = specRows(media, staff);
  const specList = (list) => h('dl.spec', list.map(([k, v]) => h('div.spec-row', h('dt', k), h('dd', v))));
  const out = [section('Details', h('div', specList(rows.slice(0, 6)),
    rows.length > 6 ? h('details.more-details', h('summary', `All details (${rows.length})`), specList(rows.slice(6))) : null))];
  // Voice cast gets its own row (all of it, for animation); on-screen cast keeps the usual one.
  const { onScreen, voices } = splitCast(media.cast);
  const more = (media.cast?.length > 12 || staff.length) && `#/title/${media.id}?tab=cast`;
  if (onScreen.length) out.push(section('Cast', h('div.cast-grid.cast-preview', onScreen.slice(0, 12).map((c) => castChip(c, c.character || 'Cast'))), more));
  if (voices.length) out.push(section('Voice cast', h('div.cast-grid.cast-preview', voices.slice(0, 12).map((c) => castChip(c, voiceRole(c)))), !onScreen.length && more));
  if (staff.length) out.push(section('Crew', h('div.cast-grid', staff.slice(0, 6).map((s) => castChip(s, s.role)))));
  const relations = [x.prequel && { ...x.prequel, rel: 'Prequel' }, x.sequel && { ...x.sequel, rel: 'Sequel' }].filter(Boolean);
  if (relations.length || x.series) {
    out.push(section('Related', h('div.relations',
      relations.map((r) => h('a.relation', { href: `#/title/${r.id}` }, poster({ title: r.title, type: media.type, genres: media.genres }, 'xs'),
        h('div', h('div.rel-kind', r.rel), h('div.rel-title', r.title)))),
      x.series && h('div.relation', h('span.rel-icon', icon('grid')), h('div', h('div.rel-kind', 'Franchise'), h('div.rel-title', x.series.title))))));
  }
  if (isTv && media.seasonList?.length) out.push(section('Seasons', h('div.season-strip', media.seasonList.map((s) =>
    h('a.season-pill', { href: `#/title/${media.id}?tab=episodes` }, h('strong', `S${s.n}`), h('span', `${s.episodes} eps`))))));
  if (media.recommendations?.length) out.push(shelf(isTv ? 'More like this' : 'More like this', media.recommendations));
  if (media.sources?.length) {
    out.push(h('footer.sources', coverSource() && h('div.muted', 'Cover art from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.'),
      h('div', h('span.muted', 'Data: '), media.sources.map((s, i) => [i ? ' ⋅ ' : '',
        h('a', { href: s.sourceUrl || s.url, target: '_blank', rel: 'noopener' }, s.name), h('span.muted', ` (${s.license})`)]))));
  }
  return out;
}

const voiceRole = (c) => (!c.character ? 'Voice' : /voice/i.test(c.character) ? c.character[0].toUpperCase() + c.character.slice(1) : `Voice of ${c.character}`);
const splitCast = (cast = []) => ({ onScreen: cast.filter((c) => !c.voice), voices: cast.filter((c) => c.voice) });

function section(title, body, moreHref) {
  return h('section.m-section', h('header.m-head', h('h2', title), moreHref && h('a.more', { href: moreHref }, 'View all')), body);
}

// Cast and crew link to their person pages when the catalog has people.
const personHref = (name, id) => (peopleAvailable() ? `#/person/${id || personSlug(name)}` : null);

function charCard(c) {
  const href = personHref(c.name, c.personId);
  return h(href ? 'a.char-card' : 'div.char-card', href ? { href, title: `${c.name}${c.character ? ` as ${c.character}` : ''}` } : null,
    h('div.char-side', avatar(c.character || c.name, c.characterPhoto, '.sq'), h('div', h('div.char-name', c.character || '—'), h('div.char-role', 'Character'))),
    h('div.char-side.actor', h('div', h('div.char-name', c.name), h('div.char-role', c.voice ? 'Voice' : 'Cast')), avatar(c.name, c.photo, '.sq')));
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


// These are the title's pages on each service (from Wikidata), not a promise it's streaming in your region,
// so the wording says "Find on"; Plex's page lists where it can be streamed, rented or bought.
const WATCH_ORDER = ['Netflix', 'Prime Video', 'Disney+', 'Max', 'Hulu', 'Apple TV', 'Plex'];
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
