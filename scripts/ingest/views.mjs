// How well known a title is, from two sides: how many Wikipedias have an article about a film (which says it lasts, but
// puts The Fox and the Hound ahead of Interstellar), or TVmaze's own measure for a show (which has 178 of them at 100),
// and how many people read the English article these days.
import { transaction } from '../../server/db.mjs';
import { getJSON, chunk, log } from './http.mjs';

const API = 'https://en.wikipedia.org/w/api.php';
const EVERYONE = 6000; // readers a day that count as 100: what the best known films have

// Nazi propaganda is read about as history, and pornography won enough awards of its own to lead the award winners. Both
// can be found by name, but nothing should suggest them. A film about either isn't meant: "a comedy film about the porn industry".
const PROPAGANDA = /^[^.]{0,250}\b(nazi|antisemitic)\b[^.]{0,60}\bpropaganda\b|^[^.]{0,80}\banti-Islamic\b/i;
const PORN = /\b(?:is|was) an? (?:(?!\b(?:films?|movie|documentary|about|series)\b)[^.]){0,90}\b(?:pornographic|porn|softcore)\b(?! industry| star| actor)|\b(?:19|20)\d\d\b[^.]{0,60}\bpornographic (?:\w+ )?(?:film|movie)\b(?! industry| star| actor)/i;
export const suggestable = (overview) => !PROPAGANDA.test(overview || '') && !PORN.test((overview || '').slice(0, 300));
export const UNSUGGESTED = 30;

/** Popularity from both, 0–100. Unread or without an English article, a title keeps half of what it had. */
export const popularityOf = (before, readers) => Math.round(10 * (before * 0.5 + 50 * Math.min(1, Math.log1p(readers) / Math.log1p(EVERYONE)))) / 10;

/** Article → readers on an ordinary day of the last sixty: the middle one, so one day in the news changes nothing. */
export async function readersOf(articles) {
  const names = new Map(), readers = new Map();
  let more = {};
  do {
    const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'pageviews', pvipdays: '60', titles: articles.join('|'), ...more });
    const res = await getJSON(`${API}?${params}`, { retries: 6 });
    for (const { from, to } of [...(res.query.normalized || []), ...(res.query.redirects || [])]) names.set(from, to);
    for (const p of res.query.pages) {
      const days = Object.values(p.pageviews || {}).map((n) => n || 0).sort((a, b) => a - b);
      if (days.length) readers.set(p.title, days[days.length >> 1]);
    }
    more = res.continue;
  } while (more);
  return new Map(articles.map((article) => {
    let name = article;
    for (let i = 0; names.has(name) && i < 3; i++) name = names.get(name);
    return [article, readers.get(name)];
  }));
}

/** Leaves out films with fewer than `enough` Wikipedias, unless that many people read about them: Stree 2 has nine of them and 1,500 readers a day. */
export async function keepRead(films, enough, atLeast) {
  const few = [...films.values()].filter((f) => f.sitelinks < enough);
  const asked = few.filter((f) => f.enwiki);
  const readers = new Map();
  for (const part of chunk(asked, 50)) for (const [article, n] of await readersOf(part.map((f) => f.enwiki))) readers.set(article, n || 0);
  for (const f of few) if (!((readers.get(f.enwiki) || 0) >= atLeast)) films.delete(f.qid);
  log(`readers: ${films.size} films stay; of ${few.length} with few Wikipedias, those with ${atLeast} readers a day`);
}

/** Popularity already counted this way is remembered, so only titles whose popularity came fresh from their source are done. */
export function rememberCounted(db) {
  db.exec('CREATE TABLE IF NOT EXISTS counted (id TEXT PRIMARY KEY, popularity REAL NOT NULL)');
  db.exec('INSERT OR REPLACE INTO counted SELECT id, popularity FROM titles');
}

/** `known` holds answers from before, by id. */
export async function countReaders(db, known = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS counted (id TEXT PRIMARY KEY, popularity REAL NOT NULL)');
  const titles = db.prepare('SELECT id, enwiki, t.popularity, overview FROM titles t LEFT JOIN counted c USING (id) WHERE c.popularity IS NULL OR c.popularity != t.popularity').all();
  const asked = titles.filter((t) => t.enwiki && known[t.id] === undefined);
  for (const part of chunk(asked, 50)) {
    const found = await readersOf(part.map((t) => t.enwiki));
    for (const t of part) known[t.id] = found.get(t.enwiki);
  }
  const update = db.prepare('UPDATE titles SET popularity = ? WHERE id = ?');
  transaction(db, () => {
    for (const t of titles) update.run(Math.min(suggestable(t.overview) ? 100 : UNSUGGESTED, popularityOf(t.popularity, known[t.id] || 0)), t.id);
    rememberCounted(db);
  });
  log(`readers: ${titles.filter((t) => known[t.id] !== undefined).length} of ${titles.length} titles`);
}

const STAR = 8000; // readers a day that count in full: what the best known actors have

/** What someone's credits add up to, cut to under a third for a person nobody looks up. */
export const personScore = (credits, readers) => Math.round(10 * credits * (0.3 + Math.min(1, Math.log1p(readers) / Math.log1p(STAR)))) / 10;

/**
 * The same for people, always straight after buildPeople(), which works their scores out anew from their credits.
 * Those without a known Wikipedia article count as unread. Answers are kept, so only new people are asked about.
 */
export async function countPeopleReaders(db, known = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS person_readers (id TEXT PRIMARY KEY, readers INTEGER NOT NULL)');
  const people = db.prepare('SELECT id, enwiki, score, readers FROM people LEFT JOIN person_readers USING (id)').all();
  const readers = new Map(people.map((p) => [p.id, p.readers ?? known[p.id]]));
  const save = db.prepare('INSERT OR REPLACE INTO person_readers VALUES (?, ?)');
  for (const part of chunk(people.filter((p) => p.enwiki && readers.get(p.id) === undefined), 50)) {
    const found = await readersOf(part.map((p) => p.enwiki));
    for (const p of part) readers.set(p.id, found.get(p.enwiki) || 0);
  }
  const update = db.prepare('UPDATE people SET score = ? WHERE id = ?');
  transaction(db, () => {
    for (const p of people) {
      const n = readers.get(p.id);
      if (n !== undefined) save.run(p.id, n);
      update.run(personScore(p.score, n || 0), p.id);
    }
  });
  log(`readers: ${[...readers.values()].filter((n) => n !== undefined).length} of ${people.length} people`);
}
