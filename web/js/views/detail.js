// Title page: what it is (cover, title, one line of facts, credits), what you want to do with it, then what it's
// about and where to see it. Details, cast, relations and similar titles follow; sources and links close the page.
import { getEntry, getSettings, saveEntry, statusLabel, STATUSES } from '../store.js';
import { h, icon, poster, runtime, shelf, personCard, progressBar, plusOne, episodesSeen, change, statusPicker, quickRating, markWatched, openEditor } from '../ui.js';
import { tint } from '../tint.js';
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
  ].filter(Boolean);
  const tab = tabs.some(([k]) => k === query.tab) ? query.tab : 'overview';
  const directors = staff.filter((s) => s.role === 'Director' || s.role === 'Creator').map((s) => s.name);

  const head = tint(h('section.t-head.film',
    h('div.container.t-head-grid',
      h('figure.t-cover', poster(media, 'lg'), media.posterCredit && h('figcaption.small.muted', media.posterCredit.replace(/ · /g, ' ⋅ '))),
      h('div.t-info',
        h(`h1.t-title${media.title.length > 24 ? '.long' : ''}`, media.title),
        media.originalTitle && media.originalTitle !== media.title && h('div.t-native', media.originalTitle),
        factLine(media),
        media.genres?.length ? h('div.t-genres', media.genres.map((g) => h('a.genre-chip', { href: genreLink(g, media.type) }, g)),
          (media.subgenres || []).filter((g) => !media.genres.includes(g)).map((g) => h('a.genre-chip.sub', { href: genreLink(g, media.type) }, g))) : null,
        directors.length ? h('div.t-credit', h('span.muted', isTv ? 'Created by ' : 'Directed by '), names(directors)) : null,
        h('div.t-actions', entryBar(media)),
        description(media.overview || media.description || 'No description yet.'),
        watchLine(media))),
    h('div.container', h('nav.media-tabs', { 'aria-label': 'Sections' }, tabs.map(([k, label]) =>
      h(`a${k === tab ? '.on' : ''}`, { href: `#/title/${id}${k === 'overview' ? '' : `?tab=${k}`}`, 'aria-current': k === tab ? 'page' : null }, label))))), media.poster);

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

/** The facts people check first, as figures with their meaning under them, like the numbers on Stats. */
function factLine(m) {
  const isTv = m.type === 'tv';
  const popular = m.rankings?.find((r) => r.kind === 'popular' && r.scope === 'all');
  const rated = m.rankings?.find((r) => r.kind === 'rated' && r.scope === 'all');
  const facts = [
    [isTv ? yearSpan(m) : m.year, isTv ? 'Aired' : unreleased(m) ? 'Coming' : 'Released'],
    isTv ? (m.seasons ? [m.seasons, m.seasons > 1 ? 'Seasons' : 'Season'] : [m.episodes, 'Episodes']) : [m.runtime && runtime(m.runtime), 'Length'],
    [m.rating && (m.ratingSource === 'Metacritic' ? m.rating : `${m.rating}%`), m.ratingSource === 'Metacritic' ? 'Metacritic' : isTv ? 'On TVmaze' : 'Critics'],
    rated ? [`#${rated.rank}`, 'Highest rated'] : [popular && `#${popular.rank}`, 'Most popular'],
  ].filter(([value]) => value);
  return facts.length ? h('dl.t-facts', facts.map(([value, label]) => h('div', h('dt', label), h('dd', value)))) : null;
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
    type: 'button', onclick: () => { change(media, () => saveEntry(media, { status: 'planning' }), `${media.title}: ${statusLabel('planning', media.type)}`); },
  }, icon('plus'), statusLabel('planning', media.type)) : h('button.status-btn.has-entry', {
    type: 'button', 'aria-haspopup': 'menu', style: { '--c': st.color },
    onclick: (e) => statusPicker(media, e.currentTarget),
  }, h('span.status-btn-dot'), statusLabel(entry.status, media.type), icon('chevron'));
  // The likely next step: a film gets watched, a show gets started. Not offered before a film is out.
  const next = isTv
    ? (!entry || entry.status === 'planning') && h('button.next-btn', { type: 'button', onclick: () => { change(media, () => saveEntry(media, { status: 'watching' }), `${media.title}: ${statusLabel('watching', media.type)}`); } }, icon('play'), 'Start watching')
    : (!entry || ['planning', 'watching', 'paused'].includes(entry.status)) && !unreleased(media) && h('button.next-btn', { type: 'button', onclick: () => markWatched(media) }, icon('check'), 'Watched')
      || (unreleased(media) && calendarLink(media));
  const fav = h(`button.fav-btn${entry?.favorite ? '.on' : ''}`, {
    type: 'button', 'aria-pressed': String(Boolean(entry?.favorite)), 'aria-label': entry?.favorite ? 'Remove from favorites' : 'Add to favorites', title: 'Favorite',
    onclick: () => { const on = !getEntry(media.id)?.favorite; change(media, () => saveEntry(media, { favorite: on }), on ? 'Added to favorites' : 'Removed from favorites'); },
  }, icon('heart'));
  return h('div.entry-bar',
    h(`div.entry-main${next ? '.two' : ''}`, statusBtn, next, fav),
    entry && entry.status !== 'planning' && quickRating(media),
    entry && media.type === 'tv' && h('div.entry-progress', h('span.quick-rate-label', episodesSeen(entry)), h('div.entry-progress-row', progressBar(entry), plusOne(entry))),
    entry && logLine(media, entry));
}

/** Google Calendar's own "new event" page, filled in. Nothing is connected: the person saves the event there. */
function calendarLink(m) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date)) return null; // only a month or year is known
  const next = new Date(Date.parse(`${m.date}T00:00:00Z`) + 864e5).toISOString().slice(0, 10); // an all-day event ends the day after
  const q = new URLSearchParams({ action: 'TEMPLATE', text: `${m.title} is out`, dates: `${m.date}/${next}`.replaceAll('-', ''), details: `${location.origin}${location.pathname}#/title/${m.id}` });
  return h('a.next-btn', { href: `https://calendar.google.com/calendar/render?${q}`, target: '_blank', rel: 'noopener', 'aria-label': `Add the release of ${m.title} to Google Calendar` }, icon('calendar'), 'Add to Calendar');
}

/** What you've logged beyond the score: when you watched it, how often, and your notes. Opens the editor. */
function logLine(media, entry) {
  const facts = [
    entry.status === 'completed' && entry.finishedAt ? `${statusLabel('completed', media.type)} ${fmtDate(entry.finishedAt)}`
      : entry.status !== 'planning' && entry.startedAt && `Started ${fmtDate(entry.startedAt)}`,
    entry.rewatches > 0 && `Seen ${entry.rewatches + 1} times`,
  ].filter(Boolean);
  if (!facts.length && !entry.notes) return null;
  return h('button.entry-log', { type: 'button', 'aria-label': `Edit your dates and notes for ${media.title}`, onclick: () => openEditor(media) },
    h('span.entry-log-facts', facts.map((f) => h('span', f)), icon('edit')),
    entry.notes && h('span.entry-log-notes', entry.notes));
}

/** Every fact we have, as a spec sheet. Rows without data are left out. */
function specRows(media, staff) {
  const x = media.extra || {};
  const isTv = media.type === 'tv';
  const status = isTv ? media.status : media.date && media.date > new Date().toISOString().slice(0, 10) ? 'Upcoming' : 'Released';
  const season = isTv && media.date ? `${SEASONS[Number(media.date.slice(5, 7)) - 1]} ${media.date.slice(0, 4)}` : '';
  return [
    media.format && !['Movie', 'TV'].includes(media.format) && ['Format', media.format],
    status !== 'Released' && ['Status', status],
    [isTv ? 'First aired' : 'Release date', fmtDate(media.date)],
    isTv && ['Last aired', fmtDate(x.ended)],
    isTv && ['Season', season],
    isTv && x.schedule && ['Broadcast', `${x.schedule.days.join(', ')}${x.schedule.time ? ` at ${x.schedule.time}` : ''}`],
    isTv && ['Episode length', media.runtime ? `${media.runtime} min` : ''],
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
  if (!watch.length && !x.freeVideo && !x.trailer) return null;
  return h('div.t-watch', x.trailer && h('button.btn-ghost.small.t-trailer', { type: 'button', onclick: () => openTrailer(media) }, icon('play'), 'Trailer'),
    watch.length || x.freeVideo ? h('div.watch-links', h('span.muted', 'Watch on '),
    watch.map((w) => h('a', { href: w.url, target: '_blank', rel: 'noopener' }, w.name)),
    x.freeVideo && h('a', { href: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(x.freeVideo)}`, target: '_blank', rel: 'noopener' }, 'Free on Wikimedia Commons')) : null);
}

/** Links, tags and data sources, small, at the end of the page. */
function linksFooter(media) {
  const x = media.extra || {};
  const links = Object.entries(media.links || {}).filter(([, url]) => url);
  const tags = (x.tags || []).filter((t) => !media.genres?.some((g) => g.toLowerCase() === t.toLowerCase())).slice(0, 12);
  if (!links.length && !x.website && !tags.length && !media.sources?.length) return null;
  return h('footer.t-footer',
    links.length || x.website ? h('div.t-links', x.website && h('a', { href: x.website, target: '_blank', rel: 'noopener' }, 'Official site', icon('ext')),
      links.map(([k, url]) => h('a', { href: url, target: '_blank', rel: 'noopener' }, LINK_NAMES[k] || k, icon('ext')))) : null,
    tags.length ? h('div.tag-list', tags.map((t) => h('span.tag-item', t))) : null,
    media.sources?.length ? h('div.sources', coverSource() && h('div', 'Cover art from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.'),
      h('div', 'Data: ', media.sources.map((s, i) => [i ? ' ⋅ ' : '',
        h('a', { href: s.sourceUrl || s.url, target: '_blank', rel: 'noopener' }, s.name), ` (${s.license})`]))) : null);
}

/** People look the same here as on the People page: a portrait, the name, and what they did on this title. */
const personOf = (c, sub) => personCard({ ...c, id: peopleAvailable() ? c.personId || personSlug(c.name) : '' }, sub);

/** Who made it, by job, laid out like Details. Few of them have photos, so names read better than faces. */
function crewList(staff) {
  const jobs = new Map();
  for (const s of staff) jobs.set(s.role, [...(jobs.get(s.role) || []), s]);
  return h('dl.spec', [...jobs].map(([role, people]) => h('div.spec-row', h('dt', role), h('dd', people.map((s, i) => {
    const href = personHref(s.name, s.personId);
    return [i ? ', ' : '', href ? h('a', { href }, s.name) : s.name];
  })))));
}

function mainFor(tab, media, staff) {
  const isTv = media.type === 'tv';
  const x = media.extra || {};
  if (tab === 'cast') {
    return [
      splitCast(media.cast).onScreen.length && section('Cast', h('div.people-grid', splitCast(media.cast).onScreen.map((c) => personOf(c, c.character || 'Cast')))),
      splitCast(media.cast).voices.length && section('Voice cast', h('div.people-grid', splitCast(media.cast).voices.map((c) => personOf(c, voiceRole(c))))),
      staff.length && section('Crew', crewList(staff)),
    ].filter(Boolean);
  }
  if (tab === 'episodes') return [episodes(media)];
  const rows = specRows(media, staff);
  const specList = (list) => h('dl.spec', list.map(([k, v]) => h('div.spec-row', h('dt', k), h('dd', v))));
  const out = [section('Details', h('div', specList(rows.slice(0, 6)),
    rows.length > 6 ? h('details.more-details', h('summary', `All details (${rows.length})`), specList(rows.slice(6))) : null))];
  // Voice cast gets its own row (all of it, for animation); on-screen cast keeps the usual one.
  const { onScreen, voices } = splitCast(media.cast);
  const more = (media.cast?.length > 12 || staff.length) && `#/title/${media.id}?tab=cast`;
  if (onScreen.length) out.push(section('Cast', h('div.people-grid.row-scroll', onScreen.slice(0, 12).map((c) => personOf(c, c.character || 'Cast'))), more));
  if (voices.length) out.push(section('Voice cast', h('div.people-grid.row-scroll', voices.slice(0, 12).map((c) => personOf(c, voiceRole(c)))), !onScreen.length && more));
  if (staff.length) out.push(section('Crew', crewList(staff)));
  const relations = [x.prequel && { ...x.prequel, rel: 'Prequel' }, x.sequel && { ...x.sequel, rel: 'Sequel' }].filter(Boolean);
  if (relations.length || x.series) {
    out.push(section('Related', h('div.relations',
      relations.map((r) => h('a.relation', { href: `#/title/${r.id}` }, poster(media.recommendations?.find((m) => m.id === r.id) || { id: r.id, title: r.title, type: media.type, genres: media.genres }, 'xs'),
        h('div', h('div.rel-kind', r.rel), h('div.rel-title', r.title)))),
      x.series && h('div.relation', h('div', h('div.rel-kind', 'Franchise'), h('div.rel-title', x.series.title))))));
  }
  if (isTv && media.seasonList?.length) out.push(section('Seasons', h('div.season-strip', media.seasonList.map((s) =>
    h('a.season-pill', { href: `#/title/${media.id}?tab=episodes` }, h('strong', `S${s.n}`), h('span', `${s.episodes} eps`))))));
  if (media.recommendations?.length) out.push(shelf(isTv ? 'More like this' : 'More like this', media.recommendations));
  return out;
}

const voiceRole = (c) => (!c.character ? 'Voice' : /voice/i.test(c.character) ? c.character[0].toUpperCase() + c.character.slice(1) : `Voice of ${c.character}`);
const splitCast = (cast = []) => ({ onScreen: cast.filter((c) => !c.voice), voices: cast.filter((c) => c.voice) });

function section(title, body, moreHref) {
  return h('section.m-section', h('header.m-head', h('h2', title), moreHref && h('a.more', { href: moreHref }, 'View all', icon('chevron'))), body);
}

// Cast and crew link to their person pages when the catalog has people.
const personHref = (name, id) => (peopleAvailable() ? `#/person/${id || personSlug(name)}` : null);

/** Episode guide with watched state: clicking an episode sets progress to it (MAL-style episode list). */
function episodes(media) {
  const entry = getEntry(media.id);
  const progress = entry?.progress || 0;
  const list = media.episodeList?.length
    ? media.episodeList
    : (media.seasonList || []).flatMap((s) => Array.from({ length: s.episodes }, (_, i) => ({ s: s.n, e: i + 1, name: '' })));
  const bySeason = Map.groupBy ? Map.groupBy(list, (e) => e.s) : list.reduce((m, e) => m.set(e.s, [...(m.get(e.s) || []), e]), new Map());
  /** Episodes are watched in order, so ticking one ticks those before it. Going back on a finished show reopens it. */
  const setProgress = (n, done) => {
    const status = !entry || entry.status === 'planning' || (entry.status === 'completed' && n < progress) ? 'watching' : entry.status;
    const reopened = entry?.status === 'completed' && status === 'watching';
    change(media, () => saveEntry(media, { progress: n, status, ...(reopened ? { finishedAt: '' } : {}) }),
      done || `${media.title}: ${reopened ? statusLabel('watching', 'tv') : n === media.episodes ? statusLabel('completed', 'tv') : `episode ${n}`}`);
  };
  let index = 0;
  const seasons = [...bySeason].map(([s, eps]) => { const from = index; index += eps.length; return { s, eps, from, to: index }; });
  // One season is open: the one you're in. Any you open or close yourself stay that way while the page is up.
  const current = seasons.find((x) => progress < x.to)?.s;
  if (openSeasons.id !== media.id) openSeasons = { id: media.id, set: new Map() };
  return h('div.seasons', seasons.map(({ s, eps, from, to }) => {
    const seen = Math.min(eps.length, Math.max(0, progress - from));
    const isOpen = openSeasons.set.get(s) ?? s === current;
    return h('details.season', { id: `s${s}`, open: isOpen },
      h('summary', { onclick: (e) => openSeasons.set.set(s, !e.currentTarget.parentElement.open) },
        icon('chevron'), h('span.season-name', `Season ${s}`), h('span.count', seen ? `${seen} of ${eps.length}` : `${eps.length} episodes`)),
      seen < eps.length && h('button.btn-ghost.small.season-all', { type: 'button', onclick: () => {
        openSeasons.set.set(s, true); // stays put under the finger
        setProgress(to, `Season ${s} watched`);
      } }, icon('check'), 'Mark season watched'),
      h('ol.ep-list', eps.map((ep, i) => {
        const n = from + i + 1;
        const watched = n <= progress;
        return h(`li.ep${watched ? '.watched' : ''}`,
          h('button.ep-check', {
            type: 'button', dataset: { focusKey: `ep-${n}` }, 'aria-pressed': String(watched), 'aria-label': `Mark season ${s} episode ${ep.e} ${watched ? 'unwatched' : 'watched'}`,
            onclick: () => { openSeasons.set.set(s, true); setProgress(watched ? n - 1 : n); },
          }, icon('check')),
          h('span.ep-num', `${ep.e}`),
          h('span.ep-name', ep.name || `Episode ${ep.e}`),
          ep.rating ? h('span.ep-rating', icon('star'), ep.rating.toFixed(1)) : h('span'),
          h('span.ep-date', fmtDate(ep.date)));
      })));
  }));
}
let openSeasons = { id: '', set: new Map() };

// ---------- trailers & where to watch ----------


// These are the title's pages on each service (from Wikidata), not a promise it's streaming in your region,
// so the wording says "Find on"; Plex's page lists where it can be streamed, rented or bought.
const WATCH_ORDER = ['Netflix', 'Prime Video', 'Disney+', 'Max', 'Hulu', 'Apple TV', 'Plex'];
const ytEmbed = (id) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;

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
