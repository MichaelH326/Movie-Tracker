// How well known a film is, from two sides: how many Wikipedias have an article about it (which says it lasts, but puts
// The Fox and the Hound ahead of Interstellar) and how many people read the English one these days.
import { transaction, getMeta, setMeta } from '../../server/db.mjs';
import { getJSON, chunk, log } from './http.mjs';

const API = 'https://en.wikipedia.org/w/api.php';
const EVERYONE = 6000; // readers a day that count as 100: what the best known films have

// Read about as history. They can be found, but nothing should suggest them.
const HATE = /^[^.]{0,250}\b(nazi|antisemitic)\b[^.]{0,60}\bpropaganda\b/i;

/** Popularity from both, 0–100. Unread or without an English article, a film keeps a good part of what it had. */
export const popularityOf = (editions, readers) => Math.round(10 * (editions * 0.5 + 50 * Math.min(1, Math.log1p(readers) / Math.log1p(EVERYONE)))) / 10;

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

/** Once for a database: its films' popularity comes from Wikidata alone until then. `known` holds answers from before, by id. */
export async function filmReaders(db, known = {}) {
  if (getMeta(db, 'readers')) { log('readers: counted already'); return; }
  const films = db.prepare("SELECT id, enwiki, popularity, overview FROM titles WHERE type = 'movie'").all();
  const asked = films.filter((f) => f.enwiki && known[f.id] === undefined);
  for (const part of chunk(asked, 50)) {
    const found = await readersOf(part.map((f) => f.enwiki));
    for (const f of part) known[f.id] = found.get(f.enwiki);
  }
  const update = db.prepare('UPDATE titles SET popularity = ? WHERE id = ?');
  transaction(db, () => { for (const f of films) update.run(Math.min(HATE.test(f.overview) ? 30 : 100, popularityOf(f.popularity, known[f.id] || 0)), f.id); });
  setMeta(db, 'readers', new Date().toISOString().slice(0, 10));
  log(`readers: ${films.filter((f) => known[f.id] !== undefined).length} of ${films.length} films`);
}
