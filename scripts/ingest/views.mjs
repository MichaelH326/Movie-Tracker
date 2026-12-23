// How well known a title is, from two sides: how many Wikipedias have an article about a film (which says it lasts, but
// puts The Fox and the Hound ahead of Interstellar), or TVmaze's own measure for a show (which has 178 of them at 100),
// and how many people read the English article these days.
import { transaction } from '../../server/db.mjs';
import { getJSON, chunk, log } from './http.mjs';

const API = 'https://en.wikipedia.org/w/api.php';
const EVERYONE = 6000; // readers a day that count as 100: what the best known films have

// Read about as history. They can be found, but nothing should suggest them.
const HATE = /^[^.]{0,250}\b(nazi|antisemitic)\b[^.]{0,60}\bpropaganda\b/i;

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
    for (const t of titles) update.run(Math.min(HATE.test(t.overview) ? 30 : 100, popularityOf(t.popularity, known[t.id] || 0)), t.id);
    rememberCounted(db);
  });
  log(`readers: ${titles.filter((t) => known[t.id] !== undefined).length} of ${titles.length} titles`);
}
