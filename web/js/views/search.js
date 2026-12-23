// Search, and the way to everything there is to look through. Results are rows (poster, year, director), so the right
// film is easy to tell apart, each with one button to add it.
import { getSettings, updateSettings, getEntries } from '../store.js';
import { h, icon, sideways, poster, titleHref, metaLine, jobName, personCard, cardGrid, addButton, emptyState } from '../ui.js';
import { search as searchApi, details, section, sectionsFor, discover, genres, top, trending, titles as catalogTitles, provider, hasServer } from '../api.js';
import { askedFor, kindOf, kindName, pageOf, topicOf, wordsFor } from '../kinds.js';
import { writtenOut } from '../numbers.js';
import { seriesNamed, seriesRow } from './series.js';
import { checklistNamed } from './checklists.js';
import { fitsTitle, isNameSearch, norm } from '../match.js';

const RECENT = 'kinora:recent-searches';
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT)) || []; } catch { return []; } };
const saveRecent = (list) => { try { localStorage.setItem(RECENT, JSON.stringify(list.slice(0, 6))); } catch { /* storage full: not worth interrupting for */ } };
/** Remembered once a result is opened or added, so half-typed words never land in the list. */
const remember = (q) => saveRecent([q, ...recent().filter((x) => x.toLowerCase() !== q.toLowerCase())]);

export default async function search({ query }) {
  let q = (query.q || '').trim();
  if (!q) return start();
  const types = getSettings().showsEnabled ? ['movie', 'tv'] : ['movie'], { who, like } = askedFor(q);
  if (like) {
    const page = await filmsLike(like, types);
    if (page) return page;
  }
  if (like || (who && !(await filmsOfKind(q)))) q = like || who; // "movies with zombies" is a kind of film
  const name = writtenOut(q) || q; // "lotr"
  const showing = hiddenShow(name), naming = seriesNamed(name), kindly = filmsOfKind(q), listed = checklistNamed(q);
  const topic = topicOf(q), subject = topic && !(await kindly) && !(await listed) ? topic : null;
  if (subject) { // these need no search by name
    const page = subject.told ? await filmsAbout(subject, q, types) : await filmsOf(subject.topic, q);
    if (page) return page;
  }
  let { items, people, close, missing } = await searchApi(q, { types }).catch((err) => mine(q, err));
  // "Leonardo Di Caprio" found the man, but his films say DiCaprio.
  if (!items.length && people.length && people[0].credits > 4) items = (await searchApi(people[0].name, { types }).catch(() => ({ items }))).items;
  const kind = missing ? null : await kindly, studio = await listed;
  if (!kind && !items.some((m) => norm(m.title).startsWith(norm(q))) && /\S (movies|films)$/i.test(q) && !topic) { items = []; people = []; } // "sad movies" aren't William Sadler's
  if (studio && close) { items = []; people = []; close = false; } // nothing else is called "ghibli"
  // "Tarantino movies" are someone's, and Scary Movie is a name.
  const named = subject && items.some((m) => norm(m.title).startsWith(norm(q).replace(/s$/, ''))), theirs = subject && !named && isNameSearch(subject.topic, items, people);
  if (theirs) ({ items, people, close } = await searchApi(subject.topic, { types }).catch(() => ({ items, people, close })));
  if (subject && !subject.told && !missing && !named && !theirs) {
    const page = await filmsAbout(subject, q, types);
    if (page) return page;
  }
  if (kind?.load && !kind.films && (close || !items.length)) kind.films = await kind.load(); // nothing is called "2026"
  // "Horror movies" is a kind of film, whatever else has those words in its name.
  if (kind?.films) { items = items.filter((m) => norm(m.title).startsWith(norm(q).replace(/^the |s$/g, ''))); // but Scary Movie is a name, too
    people = []; close = false;
  }
  if (kind?.name) { items = items.filter((m) => norm(m.title).startsWith(norm(q))); people = []; close = false; }
  // Asked at the same time, so it's rarely late; when it is, films you can see now matter more.
  const show = await (items.length || people.length ? Promise.race([showing, new Promise((done) => setTimeout(done, 400))]) : showing);
  const series = await (items.length ? Promise.race([naming, new Promise((done) => setTimeout(done, 400))]) : naming);
  // No Bond film has "James Bond" in its name, so what matched is something else. The series is what they mean.
  if (series && !kind && norm(series.name) === norm(name) && items.filter((m) => norm(m.title).startsWith(norm(name)) && m.type === 'movie').length < 3) {
    const films = await catalogTitles(series.films).catch(() => []);
    if (films.length) {
      items = [...films].sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, 12).concat(items.filter((m) => norm(m.title).includes(norm(q)) && !series.films.includes(m.id)));
      people = []; close = false;
    }
  }
  const root = h('div.page', items.length || people.length || kind || studio ? h('h1.sr-only', `Results for “${q}”`) : h('header.page-head', h('h1.search-title', `No results for “${q}”`)));
  if (!items.length && !people.length && !kind && !studio) {
    root.append(...await noResults(q, show));
    return root;
  }
  if (missing) root.append(h('p.search-note.from-library', `${navigator.onLine === false ? 'You’re offline' : 'The catalog didn’t answer'}. These are from your library.`));
  if (close) root.append(h('p.search-note', 'Nothing matches that exactly. These are the closest names.'));

  if (kind && !kind.films) root.append(h('div.found-series', { onclick: () => remember(q) }, h('a.fold-link', { href: kind.href }, kind.name || kindName(kind), icon('chevron'))));
  if (studio) root.append(h('div.found-series', { onclick: () => remember(q) }, studio));
  if (series && !kind) root.append(h('div.found-series', { onclick: () => remember(q) }, seriesRow(series)));

  const byName = isNameSearch(name, items, people);
  const list = (some) => h('section.shelf', h('h2.sr-only', 'Titles'), h('div.result-list', some.map((m) => resultRow(m, q))));
  const titles = items.length ? list(items) : null;
  const faces = people.length ? h('section.shelf', h('h2.section-title', 'People'),
    sideways('People', h('div.people-grid.row-scroll', { onclick: (e) => { if (e.target.closest('a')) remember(q); } }, people.map((p) => personCard(p, whichOne(p, people)))))) : null;
  const ofKind = kind?.films && h('section.shelf.of-kind', h('header.shelf-head', h('h2', kind.name || kindName(kind)), kind.href && h('a.more', { href: kind.href, onclick: () => remember(q) }, 'View all', icon('chevron'))),
    h('div.result-list', kind.films.map((m) => resultRow(m, q))));
  // Titles first, unless the words are someone's name and no title has them. "Hitchcock" is a film, but may well be Alfred:
  // a well-known surname comes after the first few, not after all forty.
  const surname = !byName && items.length > 4 && people.some((p) => p.credits >= 10 && norm(p.name).endsWith(` ${norm(name)}`));
  root.append(...(byName ? [faces, titles] : surname ? [list(items.slice(0, 3)), faces, list(items.slice(3)), ofKind] : kind?.name ? [ofKind, titles, faces] : [titles, faces, ofKind]).filter(Boolean));
  if (kind?.name && !kind.films && !items.length) root.append(...[await popularShelf()].filter(Boolean)); // "what to watch": more than a link on an empty page
  // Someone typing a show's name should learn that shows are off, not that Kinora doesn't have it. Above the results when
  // no film has that name, below them when the show is only the better known of the two ("heat" is the film, "fargo" both).
  const rival = items.find((m) => fitsTitle(q, m));
  // Someone's name is seldom a show's: "seinfeld" is, but "tom hanks" isn't after "World War II with Tom Hanks".
  if (show && !rival && ((!byName && !kind) || norm(show.title) === norm(q))) root.querySelector('.shelf').before(showHint(`“${show.title}”${show.year ? ` (${show.year})` : ''} is a TV show, and shows are turned off.`));
  else if (rival && show && show.popularity > rival.popularity) root.append(showHint(`There’s also a TV show called “${show.title}”${show.year ? ` (${show.year})` : ''}. Shows are turned off.`));
  return root;
}

/** For words that say what kind of film: a link to all of those, and the first of them when the words can't well be a name. */
async function filmsOfKind(q) {
  if (provider() === 'tmdb' || provider() === 'demo') return null; // they name genres and orders differently
  const place = pageOf(q);
  if (place && (!place.tv || getSettings().showsEnabled)) {
    const films = place.list === 'trending' ? await trending().catch(() => null) : place.list && await (place.list === 'top' ? top('movie') : section(place.tv ? 'tv' : 'movie', place.list)).then((r) => r.items, () => null);
    return films || place.href ? { ...place, films: films?.slice(0, 20) } : filmsOfKind('popular movies');
  }
  const named = (type) => genres(type).then((list) => list, () => []);
  const [ofFilms, ofShows] = await Promise.all([named('movie'), getSettings().showsEnabled ? named('tv') : []]);
  const all = [...ofFilms, ...ofShows], called = (list, spoken) => [...new Set(list.filter((g) => (g.kind === 'language') === spoken).map((g) => g.name))];
  const kind = kindOf(q, called(all, false), called(all, true));
  if (kind?.genre && !called(ofFilms, false).includes(kind.genre)) kind.tv = true; // game shows, talk shows
  if (!kind || (kind.tv && !getSettings().showsEnabled)) return null;
  const type = kind.tv ? 'tv' : 'movie';
  const { genre, language, decade, best, fresh } = kind, year = kind.year || (fresh && (genre || language) && !decade ? String(new Date().getFullYear()) : '');
  const asked = Object.entries({ genre, language, year, decade: year ? '' : decade, sort: best ? 'rating' : '' }).filter(([, v]) => v);
  const plain = !genre && !language && !year && !decade; // "best films", "new movies"
  const ofType = (path) => (kind.tv ? `${path}${path.includes('?') ? '&' : '?'}type=tv` : path);
  const href = ofType(plain ? (best ? '#/top' : '#/browse?section=recent') : asked.length === 1 && (genre || language) ? `#/genre/${encodeURIComponent(genre || language)}` : `#/browse?${new URLSearchParams(asked)}`);
  const load = () => (plain ? (best ? top(type) : section(type, 'recent')) : discover(type, Object.fromEntries(asked))).then((r) => (r.items.length ? r.items.slice(0, 20) : null)).catch(() => null);
  return { ...kind, href, load, films: kind.sure ? await load() : null };
}

/** "Movies about dinosaurs": those whose description mentions them. */
async function filmsAbout({ topic, told, of }, q, types) {
  if (provider() === 'tmdb' || provider() === 'demo') return null;
  const wanted = of && kindOf(of, (await genres('movie').catch(() => [])).map((g) => g.name)); // "documentaries about space"
  if (of && !wanted?.genre) return null;
  const shows = types.includes('tv') && /^\W*(the )?(best )?(tv |shows|series)\b/i.test(q);
  const kind = told && !of && await filmsOfKind(`${topic} ${shows ? 'shows' : 'movies'}`); // "about zombies" is a genre
  if (kind?.films) return shelfOf(kindName(kind), kind.films, q, kind.href);
  const { items } = await discover(shows ? 'tv' : 'movie', { about: wordsFor(topic), ...(of && { genre: wanted.genre }) }).catch(() => ({ items: [] }));
  const href = `#/browse?${new URLSearchParams({ about: topic, ...(of && { genre: wanted.genre }), ...(shows && { type: 'tv' }) })}`;
  return items.length > (told ? 2 : 7) ? shelfOf(q[0].toUpperCase() + q.slice(1).replace(/^v(?= )/, 'V'), items.slice(0, 20), q, href) : null;
}
/** "Star wars movies" are a series: all of them, in order. */
async function filmsOf(topic, q) {
  const s = await seriesNamed(writtenOut(topic) || topic), films = s ? await catalogTitles(s.films).catch(() => []) : [];
  if (!films.length) return null;
  const at = (m) => s.films.indexOf(m.id);
  return shelfOf(s.name, films.sort((a, b) => at(a) - at(b)), q, `#/series/${s.id}`);
}
/** The answer to a question, as a page. */
const shelfOf = (title, items, q, href) => h('div.page', h('section.shelf.of-kind',
  h('header.shelf-head', h('h1', title), href && h('a.more', { href, onclick: () => remember(q) }, 'View all', icon('chevron'))), h('div.result-list', items.map((m) => resultRow(m, q)))));

/** "Movies like Inception": what its own page lists under More like this. */
async function filmsLike(name, types) {
  const found = await searchApi(name, { types }).then((r) => r.items.find((m) => fitsTitle(name, m)), () => null);
  const items = found && (await details(found.id).catch(() => null))?.recommendations?.filter((m) => types.includes(m.type));
  if (!items?.length) return null;
  const title = `${found.type === 'tv' ? 'Shows' : 'Films'} like ${found.title}`;
  return shelfOf(title, items, title.toLowerCase().replace(found.title.toLowerCase(), found.title));
}

/** With no answer from the catalog, the matches in your own library, which is on the device. */
function mine(q, err) {
  const words = norm(q);
  const items = err.unreachable && words ? getEntries().map((e) => e.media).filter((m) => norm(`${m.title} ${m.director || ''}`).includes(words)).slice(0, 30) : [];
  if (!items.length) throw err;
  return { items, people: [], missing: err };
}

/** Two Harrison Fords: when each was born says which is which. */
const whichOne = (p, people) => (p.born && people.some((o) => o.id !== p.id && o.name === p.name) ? `${jobName(p.department)} ⋅ born ${p.born.slice(0, 4)}` : undefined);

function resultRow(m, q) {
  const by = m.director?.split(', ').slice(0, 2).join(', ');
  return h('div.result',
    h('a.result-link', { href: titleHref(m), onclick: () => remember(q) }, poster(m, 'sm'),
      h('span.cell-title', h('span.t', m.title), h('span.muted.small', metaLine(m)), by && h('span.muted.small', by))),
    addButton(m, { onAdd: () => remember(q) }));
}

/** The TV show these words name, while shows are turned off. */
async function hiddenShow(q) {
  if (getSettings().showsEnabled || provider() === 'demo') return null;
  const found = (await searchApi(q, { types: ['tv'] }).catch(() => null))?.items || [];
  return found.slice(0, 5).find((m) => norm(m.title) === norm(q)) || (found[0] && fitsTitle(q, found[0]) ? found[0] : null);
}
const showHint = (text) => h('div.show-hint', h('p', text), showsButton());
/** Saving the setting redraws the search, now with shows in it. */
const showsButton = () => h('button.btn-ghost.small', { type: 'button', onclick: () => updateSettings({ showsEnabled: true }) }, 'Turn on TV shows');

/** Nothing found, even allowing for typos: say what to try, then offer somewhere to go. */
async function noResults(q, show) {
  if (provider() === 'demo') return [h('p.empty', 'This is the demo catalog. Connect a catalog in ', h('a', { href: '#/settings' }, 'Settings'), ' to search everything.')];
  if (provider() === 'snapshot' && hasServer()) return [emptyState('The catalog didn’t answer, so only the best-known titles were searched. This usually passes in a moment.',
    h('button.btn', { type: 'button', onclick: () => window.dispatchEvent(new Event('kinora:retry')) }, 'Try again'))];
  return [
    emptyState(show ? `“${show.title}” is a TV show, and shows are turned off.`
      : 'Check the spelling, or try fewer words. You can also search for a director or an actor.',
    show && showsButton(), h('a.btn-ghost', { href: '#/browse' }, 'Browse by genre')),
    await popularShelf(),
  ].filter(Boolean);
}

async function popularShelf() {
  const popular = await section('movie', 'popular').catch(() => null);
  if (!popular?.items?.length) return null;
  return h('section.shelf', h('header.shelf-head', h('h2', 'Popular')), cardGrid(popular.items.slice(0, 18)));
}

/** Nothing typed yet: the ways to look around, then popular films. While the field is in use, what you searched before. */
async function start() {
  const type = getSettings().showsEnabled ? [['#/browse?type=tv', 'Shows']] : [];
  const root = h('div.page.explore', h('h1.sr-only', 'Search'),
    h('nav.pills', { 'aria-label': 'Look around' }, [
      ['#/genres', 'Genres'], ['#/top', 'Top 100'], ['#/checklists', 'Checklists'], ['#/series', 'Series'], ['#/people', 'People'], ['#/puzzle', 'Daily puzzle'], ...type,
      ...sectionsFor('movie').filter((s) => s.key !== 'popular').map((s) => [`#/browse?section=${s.key}`, s.title]),
      ['#/browse', 'All movies'],
    ].map(([href, label]) => h('a.pill', { href }, label))));
  const past = recent();
  if (past.length) {
    const box = h('section.recent', h('header.shelf-head', h('h2', 'Recent'), h('button.btn-text', { type: 'button', onclick: () => { saveRecent([]); box.remove(); } }, 'Clear')),
      past.map((q) => h('a.recent-item', { href: `#/search?q=${encodeURIComponent(q)}` }, icon('search'), q)));
    root.append(box);
  }
  const popular = await popularShelf();
  if (popular) root.append(popular);
  return root;
}
