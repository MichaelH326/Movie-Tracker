// Title page: what it is (cover, title, one line of facts, credits), what you want to do with it, then what it's
// about and where to see it. Details, cast, relations and similar titles follow; sources and links close the page.
import { getEntry, getSettings, updateSettings, saveEntry, refreshMedia, statusLabel, caughtUp, episodesOut, today } from '../store.js';
import { h, icon, sideways, poster, pictureCredit, fold, runtime, shelf, personCard, plusOne, episodesSeen, episodeName, allSeen, timeLeft, goOn, change, statusPicker, markWatched, ratePrompt, openEditor, openDialog, byHand, formatScore, drawnBefore, restOutline, textOutline, outline, emptyState } from '../ui.js';
import { shareLink, filmLink, shareable } from '../share.js';
import { inApp, call, publicOrigin } from '../native.js';
import { comes, remindersOn, setReminders } from '../phone.js';
import { isFresh } from '../motion.js';
import { seriesOf } from '../series.js';
import { storyOf } from '../story.js';
import { details, titles, episodeNames, showCast, coverSource, personSlug, peopleAvailable } from '../api.js';

const LINK_NAMES = { imdb: 'IMDb', wikipedia: 'Wikipedia', wikidata: 'Wikidata', tvmaze: 'TVmaze' };

const fmtDate = (d) => {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  if (!m) return String(y);
  return new Date(Date.UTC(y, m - 1, day || 1)).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: day ? 'numeric' : undefined, timeZone: 'UTC' });
};
const money = (n) => (n >= 1e9 ? `$${Number((n / 1e9).toFixed(2))} billion` : n >= 1e6 ? `$${Number((n / 1e6).toFixed(1))} million` : `$${n.toLocaleString()}`);

export default async function detail({ params: [id], query }) {
  // The list of series is a small file; a page never waits long for it.
  const [media, series] = await Promise.all([details(id).catch((err) => partly(id, err)), Promise.race([seriesOf(id), new Promise((done) => { setTimeout(done, 1500, []); })])]);
  const isTv = media.type === 'tv';
  const x = media.extra || {};
  if (!media.missing) refreshMedia([media]);

  if (isTv && !getSettings().showsEnabled) {
    return h('div.page', h('header.page-head', h('h1', media.title)), emptyState('This is a TV show, and shows are turned off.',
      h('button.btn', { type: 'button', onclick: () => updateSettings({ showsEnabled: true }) }, 'Turn on TV shows')));
  }

  // Directors / creators (with person ids and photos from the server's crew list when present), then other staff.
  const staff = [
    ...(media.crew?.length ? media.crew : (media.director || '').split(', ').filter(Boolean).map((name) => ({ name, role: isTv ? 'Creator' : 'Director' }))),
    ...(x.staff || []).map((s) => ({ ...s, personId: x.who?.[s.name] })),
  ];
  // The full cast and the episode guide are pages of their own, one tap from here.
  if (query.tab === 'cast' || query.tab === 'episodes') {
    return h('div.page.part', h('header.page-head', h('div', h('h1', query.tab === 'cast' ? 'Cast and crew' : 'Episodes'), h('a.muted', { href: `#/title/${id}` }, media.title))),
      ...(query.tab === 'cast' ? castPage(media, staff) : [episodes(media, media.episodeList?.length ? new Map() : await episodeNames(id))]));
  }
  const directors = staff.filter((s) => s.role === 'Director' || s.role === 'Creator').map((s) => s.name);

  return h('div.page.film', head(media, directors),
    ...(media.missing ? [h('div.empty-state.film-rest', h('p', media.missing.message), h('button.btn-ghost', { type: 'button', onclick: () => window.dispatchEvent(new Event('kinora:retry')) }, 'Try again'))] : body(media, staff, series)));
}

/** What this device already knows about a title, from your library or the page you came from. */
const known = (id) => { const m = getEntry(id)?.media || drawnBefore(id); return m?.title && m.type ? m : null; };
/** Shown while the catalog answers: the poster, the name and the button, which are what most visits are for. */
detail.preview = ({ params: [id], query }) => {
  const media = known(id);
  if (!media || query.tab || (media.type === 'tv' && !getSettings().showsEnabled)) return null;
  return h('div.page.film', head(media, (media.director || '').split(', ').filter(Boolean), true), restOutline());
};
/** Without an answer, a title we know still opens, so it can be rated on a plane. */
function partly(id, err) {
  const media = err.unreachable && known(id);
  if (!media) throw err;
  return { ...media, missing: err };
}

function head(media, directors, early = false) {
  const isTv = media.type === 'tv';
  return h('section.film-head',
      h('div.film-art', poster(media, 'lg')),
      h('div.film-copy',
        h('h1.title', media.title),
        h('p.facts', [isTv ? yearSpan(media) : media.year, isTv ? media.seasons && `${media.seasons} season${media.seasons > 1 ? 's' : ''}` : media.runtime && runtime(media.runtime)].filter(Boolean).join(' · '),
          directors.length ? h('span.by', names(directors.slice(0, 2), media.extra?.who)) : null),
        early && !directors.length && textOutline('o-by'),
        entryBar(media),
        description(media.overview || media.description || '') || (early && textOutline('o-story', 3)),
        watchLine(media) || (early && textOutline('o-watch'))));
}

const genreLink = (g, type) => `#/genre/${encodeURIComponent(g)}${type === 'tv' ? '?type=tv' : ''}`;

const yearSpan = (m) => {
  const end = m.extra?.ended?.slice(0, 4);
  return m.year ? (m.status === 'Running' ? `${m.year}–present` : end && end !== String(m.year) ? `${m.year}–${end}` : m.year) : '';
};

function names(list, who) {
  return peopleAvailable()
    ? h('span.genre-links', list.map((n, i) => [i ? ', ' : '', h('a', { href: `#/person/${personSlug(n, who)}` }, n)]))
    : list.join(', ');
}

function description(text) {
  if (!text) return null;
  const story = storyOf(text); // who made it is just above; More has the whole description
  const p = h('p.media-desc', story);
  if (text.length < 180) return p;
  p.classList.add('clamped');
  const more = h('button.btn-text.read-more', { type: 'button', onclick: () => {
    const short = p.classList.toggle('clamped');
    p.textContent = short ? story : text;
    more.textContent = short ? 'More' : 'Less';
  } }, 'More');
  return h('div', p, more);
}

const unreleased = (m) => Boolean(m.date && m.date > today());

/**
 * The one next step for this title, and a menu with everything else: its status, favorite, dates and notes.
 * Not in your library: plan it, or say you've seen it. Planned: watch it. Watched: rate it, or see your rating.
 */
function entryBar(media) {
  const entry = getEntry(media.id);
  const isTv = media.type === 'tv';
  const set = (status) => () => change(media, () => saveEntry(media, { status }), `${media.title}: ${statusLabel(status, media.type)}`);
  const button = (cls, name, label, onclick) => h(`button.${cls}`, { type: 'button', onclick }, icon(name), label);
  const watched = (cls) => button(cls, 'check', cls === 'btn' ? 'Mark as watched' : 'Watched', () => markWatched(media));
  const start = (cls) => button(cls, 'play', cls === 'btn' ? 'Start watching' : 'Start', set('watching'));
  let steps;
  if (!entry) steps = [button('btn', 'plus', statusLabel('planning', media.type), set('planning')), !unreleased(media) && (isTv ? start('btn-ghost') : watched('btn-ghost'))];
  else if (entry.status === 'planning') steps = [unreleased(media) ? (inApp ? remindMe(media) : calendarLink(media)) || planned(media) : isTv ? start('btn') : watched('btn')];
  else if (entry.status === 'paused' && goOn(entry)) steps = [goOn(entry, 'btn', set('watching'))];
  else if (entry.status === 'paused' || (isTv && entry.status === 'completed' && episodesOut(media) > entry.progress)) steps = [button('btn', 'play', 'Carry on watching', set('watching'))]; // finished, and then a new season came
  else if (entry.status === 'completed' || caughtUp(entry)) steps = [entry.score ? h('button.btn-ghost.rated', { type: 'button', 'aria-label': `Your rating: ${formatScore(entry.score)}. Change it`, onclick: () => ratePrompt(media) }, icon('star'), formatScore(entry.score))
    : button('btn', 'star', 'Rate', () => ratePrompt(media))];
  else if (entry.status === 'watching') {
    const link = goOn(entry); // the page they were watching it on, from the browser extension
    steps = link ? [link, isTv ? plusOne(entry, 'btn-ghost') : watched('btn-ghost')] : [isTv ? plusOne(entry) : watched('btn')];
  }
  else steps = [planned(media)];
  steps = steps.filter(Boolean);
  steps[0].dataset.focusKey = 'entry-step'; // a change redraws the page, and the keyboard stays where it was
  return h(`div.entry-bar${isFresh(media.id) ? '.fresh' : ''}`,
    h('div.actions', steps,
      h('button.icon-btn.ring', { type: 'button', dataset: { focusKey: 'entry-more' }, 'aria-haspopup': 'menu', 'aria-label': `More for ${media.title}`, onclick: (e) => statusPicker(media, e.currentTarget, { onShare: shareable(media.id) && (() => shareLink(media.title, filmLink(media.id))) }) }, icon('dots'))),
    entry?.status === 'planning' && remindersOn() && comes(media) && h('p.muted.small', `You’ll get a reminder on ${new Date(`${media.date}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.`),
    entry && isTv && entry.status !== 'planning' && h('a.muted.small', { href: `#/title/${media.id}?tab=episodes` }, episodesSeen(entry)),
    entry && logLine(media, entry));
}
const planned = (media) => h('button.btn-ghost', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => statusPicker(media, e.currentTarget) }, statusLabel(getEntry(media.id).status, media.type));

/** In the app, instead of a calendar. It turns reminders on for everything planned, so it's only there while they're off. */
const remindMe = (media) => comes(media) && !remindersOn() && h('button.btn-ghost', { type: 'button', onclick: () => setReminders(true) }, icon('bell'), 'Remind me');

/** Google Calendar's own "new event" page, filled in. Nothing is connected: the person saves the event there. */
function calendarLink(m) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date)) return null; // only a month or year is known
  const next = new Date(Date.parse(`${m.date}T00:00:00Z`) + 864e5).toISOString().slice(0, 10); // an all-day event ends the day after
  const q = new URLSearchParams({ action: 'TEMPLATE', text: `${m.title} is out`, dates: `${m.date}/${next}`.replaceAll('-', ''), details: `${publicOrigin()}${location.pathname}#/title/${m.id}` });
  return h('a.btn-ghost', { href: `https://calendar.google.com/calendar/render?${q}`, target: '_blank', rel: 'noopener', 'aria-label': `Add the release of ${m.title} to Google Calendar` }, icon('calendar'), 'Add to Calendar');
}

/** What you've logged beyond the score: when you watched it, how often, and your notes. Opens the editor. */
function logLine(media, entry) {
  const facts = [
    timeLeft(entry),
    entry.status === 'paused' && statusLabel('paused', media.type),
    entry.status === 'completed' && entry.finishedAt ? `${statusLabel('completed', media.type)} ${fmtDate(entry.finishedAt)}`
      : entry.status !== 'planning' && entry.startedAt && `Started ${fmtDate(entry.startedAt)}`,
    entry.rewatches > 0 && `Seen ${entry.rewatches + 1} times`,
  ].filter(Boolean);
  if (entry.favorite) facts.push('Favorite');
  if (!facts.length && !entry.notes) return null;
  return h('button.entry-log', { type: 'button', onclick: () => openEditor(media) },
    h('span.sr-only', 'Edit your dates and notes: '), h('span', facts.join(' · ')), entry.notes && h('span.entry-log-notes', entry.notes));
}

/** Every fact we have, as a spec sheet. Rows without data are left out. */
function specRows(media, staff) {
  const x = media.extra || {};
  const isTv = media.type === 'tv';
  const status = isTv ? media.status : media.date && media.date > today() ? 'Upcoming' : 'Released';
  return [
    media.format && !['Movie', 'TV'].includes(media.format) && ['Format', media.format],
    status !== 'Released' && ['Status', status],
    [isTv ? 'First aired' : 'Release date', fmtDate(media.date)],
    isTv && ['Last aired', fmtDate(x.ended)],
    isTv && x.schedule && ['Broadcast', `${x.schedule.days.join(', ')}${x.schedule.time ? ` at ${x.schedule.time}` : ''}`],
    isTv && ['Episode length', media.runtime ? `${media.runtime} min` : ''],
    isTv && ['Episodes', media.episodes ? `${media.episodes}${media.seasons ? ` in ${media.seasons} season${media.seasons > 1 ? 's' : ''}` : ''}` : ''],
    [isTv ? 'Network' : 'Studios', (x.studios?.length ? x.studios : isTv ? [media.network] : []).filter(Boolean).join(', ')],
    ['Based on', (x.source || []).join(', ')],
    ['Set in', (x.settings || []).slice(0, 4).join(', ')],
    ['Country', (x.countries || []).join(', ')],
    ['Language', (x.languages || []).join(', ') || media.language],
    ['Age rating', x.rating],
    ['Rotten Tomatoes', x.reviews?.rottenTomatoes != null ? `${x.reviews.rottenTomatoes}%` : ''],
    ['Metacritic', x.reviews?.metacritic != null ? `${x.reviews.metacritic}/100` : ''],
    ['Budget', x.budget ? money(x.budget) : ''],
    ['Box office', x.boxOffice ? money(x.boxOffice) : ''],
    ['Awards', media.awards ? `${media.awards} won${x.nominations > media.awards ? `, ${x.nominations} nominations` : ''}` : ''],
    ['Original title', media.originalTitle && media.originalTitle !== media.title ? media.originalTitle : ''],
    ['Poster', pictureCredit(media.poster, media.posterCredit)],
  ].filter((r) => r && r[1] !== '' && r[1] != null && r[1] !== 0);
}

/** The trailer, and the film's own page on a few services. We don't know if they have it today, so the line says to check. */
function watchLine(media) {
  const x = media.extra || {};
  const watch = [...(x.watch || [])].sort((a, b) => WATCH_ORDER.indexOf(a.name) - WATCH_ORDER.indexOf(b.name)).slice(0, 3);
  if (!watch.length && !x.freeVideo && !x.trailer) return null;
  return h('div.watch', x.trailer && h('button.link', { type: 'button', onclick: () => openTrailer(media) }, 'Trailer'),
    x.freeVideo && h('a.link', { href: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(x.freeVideo)}`, target: '_blank', rel: 'noopener' }, 'Free on Wikimedia Commons'),
    watch.length > 0 && h('div.watch-on', h('span.muted.small', 'Check if it’s on'), watch.map((w) => h('a.link', { href: w.url, target: '_blank', rel: 'noopener' }, w.name))));
}

/** Links and data sources, small, at the end of the page. */
function linksFooter(media) {
  const x = media.extra || {};
  const links = Object.entries(media.links || {}).filter(([, url]) => url);
  if (!links.length && !x.website && !media.sources?.length) return null;
  return h('footer.t-footer',
    links.length || x.website ? h('div.t-links', x.website && h('a', { href: x.website, target: '_blank', rel: 'noopener' }, 'Official site', icon('ext')),
      links.map(([k, url]) => h('a', { href: url, target: '_blank', rel: 'noopener' }, LINK_NAMES[k] || k, icon('ext')))) : null,
    media.sources?.length ? h('div.sources', coverSource() && h('div', 'Cover art from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.'),
      h('div', 'Data: ', media.sources.map((s, i) => [i ? ' ⋅ ' : '',
        h('a', { href: s.sourceUrl || s.url, target: '_blank', rel: 'noopener' }, s.name), ` (${s.license})`]))) : null);
}

/** People look the same here as on the People page: a portrait, the name, and what they did on this title. */
const personOf = (c, sub) => personCard({ ...c, id: peopleAvailable() ? c.personId || personSlug(c.name) : '' }, sub);

/** Who made it, by job, laid out like Details. Few of them have photos, so names read better than faces. */
const JOB_ORDER = ['Creator', 'Director', 'Screenplay', 'Producer', 'Music', 'Cinematography', 'Editing'];
function crewList(staff) {
  const jobs = new Map(JOB_ORDER.map((role) => [role, []]));
  for (const s of staff) jobs.set(s.role, [...(jobs.get(s.role) || []), s]);
  return h('dl.spec', [...jobs].filter(([, people]) => people.length).map(([role, people]) => h('div.spec-row', h('dt', role === 'Screenplay' ? 'Writer' : role), h('dd', people.map((s, i) => {
    const href = personHref(s.name, s.personId);
    return [i ? ', ' : '', href ? h('a', { href }, s.name) : s.name];
  })))));
}

function castPage(media, staff) {
  const { onScreen, voices } = splitCast(media.cast);
  return [
    onScreen.length && section('Cast', h('div.people-grid', onScreen.map((c) => personOf(c, partOf(c) || 'Cast')))),
    voices.length && section('Voice cast', h('div.people-grid', voices.map((c) => personOf(c, voiceRole(c))))),
    staff.length && section('Crew', crewList(staff)),
  ].filter(Boolean);
}

/** Under the film: who's in it, what to watch after it, and everything else we know, folded away. */
function body(media, staff, series) {
  const isTv = media.type === 'tv';
  const x = media.extra || {};
  const { onScreen, voices } = splitCast(media.cast);
  const cast = [...onScreen, ...voices].slice(0, 12);
  const related = [x.prequel, x.sequel].filter(Boolean).map((r) => media.recommendations?.find((m) => m.id === r.id) || { ...r, type: media.type, genres: media.genres });
  // Its series has a row of its own, so those films aren't repeated under it.
  const [own] = series;
  const similar = [...related, ...(media.recommendations || []).filter((m) => !related.some((r) => r.id === m.id))].filter((m) => !own?.films.includes(m.id));
  const genres = [...(media.genres || []), ...(media.subgenres || []).filter((g) => !media.genres?.includes(g))];
  const rows = [
    genres.length && ['Genres', genres.map((g, i) => [i ? ', ' : '', h('a', { href: genreLink(g, media.type) }, g)])],
    ...specRows(media, staff),
    series.length ? ['Series', series.map((s, i) => [i ? ', ' : '', h('a', { href: `#/series/${s.id}` }, s.name)])] : null,
  ].filter(Boolean);
  const details = fold(`about-${media.id}`, 'Details',
    h('dl.spec', rows.map(([k, v]) => h('div.spec-row', h('dt', k), h('dd', v)))), staff.length ? crewList(staff) : null, linksFooter(media));
  const role = (c) => (c.voice ? voiceRole(c) : partOf(c));
  return [
    isTv && (media.episodeList?.length || media.seasonList?.length) && h('a.fold-link', { href: `#/title/${media.id}?tab=episodes` }, 'Episodes', icon('chevron')),
    cast.length && section('Cast', sideways('Cast', h('div.people-grid.row-scroll', cast.map((c) => personOf(c, role(c))))), media.cast.length > 12 && `#/title/${media.id}?tab=cast`),
    isTv && !cast.length && later(showCast(media.id).then((found) => found.length && section('Cast', sideways('Cast', h('div.people-grid.row-scroll', found.map((c) => personCard(c, role(c))))))), 'Cast'), // not all of them have a page here
    own && seriesShelf(own, media.id),
    similar.length && shelf('More like this', similar),
    details,
  ].filter(Boolean);
}
/** A part of the page that fills in when it's there, so the rest doesn't wait for it. Its name and outlines hold its place. */
function later(coming, title) {
  const box = h('section.shelf.rail.later', h('header.shelf-head', h('h2', title)), outline('rail'));
  coming.then((part) => (part ? box.replaceWith(part) : box.remove())).catch(() => box.remove());
  return box;
}
/** The rest of a film's series, in order. */
function seriesShelf(s, id) {
  const at = s.films.indexOf(id), from = Math.max(0, Math.min(at - 2, s.films.length - 20)); // a long series starts near this film
  return later(titles(s.films.slice(from, from + 20)).then((films) => films.length > 1 && shelf(s.name, films, `#/series/${s.id}`)), s.name);
}
/** Presenters play nobody: "Jeremy Clarkson as Jeremy Clarkson". */
const partOf = (c) => (c.character === c.name ? 'Self' : c.character || '');
const voiceRole = (c) => (!c.character ? 'Voice' : /voice/i.test(c.character) ? c.character[0].toUpperCase() + c.character.slice(1) : `Voice of ${c.character}`);

const splitCast = (cast = []) => ({ onScreen: cast.filter((c) => !c.voice), voices: cast.filter((c) => c.voice) });

function section(title, body, moreHref) {
  return h('section.m-section', h('header.m-head', h('h2', title), moreHref && h('a.more', { href: moreHref }, 'View all', icon('chevron'))), body);
}

// Cast and crew link to their person pages when the catalog has people.
const personHref = (name, id) => (peopleAvailable() ? `#/person/${id || personSlug(name)}` : null);

/** Episode guide with watched state: clicking an episode sets progress to it (MAL-style episode list). */
function episodes(media, names) {
  const entry = getEntry(media.id);
  const progress = entry?.progress || 0, out = episodesOut(media) || Infinity;
  const list = media.episodeList?.length
    ? media.episodeList
    : (media.seasonList || []).flatMap((s) => Array.from({ length: s.episodes }, (_, i) => ({ s: s.n, e: i + 1, name: '', ...names.get(`${s.n}x${i + 1}`) })));
  const bySeason = Map.groupBy ? Map.groupBy(list, (e) => e.s) : list.reduce((m, e) => m.set(e.s, [...(m.get(e.s) || []), e]), new Map());
  /** Episodes are watched in order, so ticking one ticks those before it. Going back on a finished show reopens it. */
  const setProgress = (n, done) => {
    const status = !entry || entry.status === 'planning' || (entry.status === 'completed' && n < progress) ? 'watching' : entry.status;
    const reopened = entry?.status === 'completed' && status === 'watching';
    change(media, () => saveEntry(media, { progress: n, status, ...(reopened ? { finishedAt: '' } : {}) }),
      done || `${media.title}: ${reopened ? statusLabel('watching', 'tv') : n === out ? allSeen(media) : episodeName(media, n)}`);
  };
  const fresh = isFresh(media.id);
  let index = 0;
  const seasons = [...bySeason].map(([s, eps]) => { const from = index; index += eps.length; return { s, eps, from, to: index }; });
  // One season is open: the one you're in. Any you open or close yourself stay that way while the page is up.
  const current = seasons.find((x) => progress < x.to)?.s;
  if (openSeasons.id !== media.id) openSeasons = { id: media.id, set: new Map() };
  return h('div.seasons', seasons.map(({ s, eps, from, to }) => {
    const seen = Math.min(eps.length, Math.max(0, progress - from));
    const isOpen = openSeasons.set.get(s) ?? s === current;
    const there = Math.min(to, out); // the last one of the season that can be watched today
    return h('details.season', { id: `s${s}`, open: isOpen },
      h('summary', { onclick: (e) => { byHand(e); openSeasons.set.set(s, !e.currentTarget.parentElement.open); } },
        icon('chevron'), h('span.season-name', `Season ${s}`), h('span.count', seen ? `${seen} of ${eps.length}` : `${eps.length} episodes`)),
      from + seen < there && h('button.btn-ghost.small.season-all', { type: 'button', onclick: () => {
        openSeasons.set.set(s, true); // stays put under the finger
        setProgress(there, there === to ? `Season ${s} watched` : '');
      } }, icon('check'), 'Mark season watched'),
      h('ol.ep-list', eps.map((ep, i) => {
        const n = from + i + 1;
        const watched = n <= progress;
        return h(`li.ep${fresh && n === progress ? '.fresh' : ''}${watched ? '.watched' : n > out ? '.ahead' : ''}`,
          n > out ? h('span') : h('button.ep-check', {
            type: 'button', dataset: { focusKey: `ep-${n}` }, 'aria-pressed': String(watched), 'aria-label': `Mark season ${s} episode ${ep.e} ${watched ? 'unwatched' : 'watched'}`,
            onclick: () => { openSeasons.set.set(s, true); setProgress(watched ? n - 1 : n); },
          }, icon('check')),
          h('span.ep-num', `${ep.e}`),
          h('span.ep-name', ep.name || `Episode ${ep.e}`),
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
  // YouTube only plays inside pages with a web address, which the app's aren't.
  if (inApp) { call('open', { url: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` }).catch(() => {}); return; }
  openDialog({ label: `${media.title} trailer`, cls: '.trailer-modal', head: h('div', h('h2', media.title), h('div.muted.small', 'Trailer')) },
    h('div.trailer', h('iframe', { src: ytEmbed(id), title: `${media.title} trailer`, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' })));
}
