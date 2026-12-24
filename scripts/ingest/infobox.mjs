// From the box beside a film's Wikipedia article: its poster, actors, director and release day where Wikidata has none, and its running time. Wikidata often
// has the longest cut of a film, or one of a film nobody checked: The Return of the King as 263 minutes instead of 201.
import { transaction, recordSource } from '../../server/db.mjs';
import { getJSON, chunk, log } from './http.mjs';

const API = 'https://en.wikipedia.org/w/api.php';
const field = (text, name) => text.match(new RegExp(`^\\s*\\|\\s*${name}\\s*=[^\\S\\n]*(.*(?:\\n(?!\\s*[|}]).*)*)`, 'mi'))?.[1].trim() || '';

/** Minutes from "148 minutes", "2 hours 28 minutes", "{{duration|h=2|m=28}}" or a list of versions, of which the first counts. 0 if unclear. */
export function minutesIn(text) {
  const s = text.replace(/<ref[^>]*\/>|<ref.*?<\/ref>|<!--.*?-->/gs, '').replace(/&nbsp;/g, ' ');
  const template = s.match(/\{\{\s*duration\s*\|([^}]*)\}\}/i)?.[1];
  let n = 0;
  if (template) {
    const named = (k) => Number(template.match(new RegExp(`\\b${k}\\s*=\\s*(\\d+)`))?.[1] || 0);
    const plain = template.split('|').map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).map(Number);
    n = named('h') * 60 + named('m') || (plain.length > 1 ? plain[0] * 60 + plain[1] : 0);
  } else {
    const hours = s.match(/(\d+)\s*(?:hours?|hrs?|h)\b[\s,]*(?:and )?(?:(\d+)\s*(?:minutes?|mins?|m)\b)?/i), minutes = s.match(/(\d+)(?:\s*[–-]\s*\d+)?\s*(?:minutes?|mins?)\b/i);
    n = hours && (!minutes || hours.index <= minutes.index) ? Number(hours[1]) * 60 + Number(hours[2] || 0) : Number(minutes?.[1] || 0);
  }
  return n >= 1 && n <= 900 ? n : 0;
}

/** Names from "{{Plainlist|\n* [[Ben Kingsley]]\n* [[Sam Rockwell|S. Rockwell]]}}", "{{ubl|A|B}}" or "A<br />B". Anything that doesn't look like a name is left out. */
export function namesIn(text) {
  return [...new Set(text.replace(/<ref[^>]*\/>|<ref.*?<\/ref>|<!--.*?-->/gs, '').replace(/&nbsp;/g, ' ')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1')
    .replace(/\{\{\s*(?:plain ?list|unbulleted ?list|ubl|flat ?list|hlist|nowrap|small|cast listing|indented plainlist)\s*\|/gi, '\n').replace(/\{\{.*?\}\}/g, '').replace(/\}\}/g, '\n')
    .split(/\n|<br\s*\/?>|\||(?:^|\s)\*+/im).map((n) => n.replace(/<[^>]+>|'''?/g, '').replace(/\s*\([^)]*\)?\s*$/, '').trim())
    .filter((n) => /^\p{Lu}[\p{L}\p{M}.’' -]{1,40}$/u.test(n) && n.split(' ').length <= 5))];
}

/** The earliest day in "{{Film date|1982|6|25|United States}}" or "{{Start date|...}}", as 1982-06-25. Empty without one. */
export function dayIn(text) {
  const days = [];
  for (const [, inside] of text.matchAll(/\{\{\s*(?:film|start|release|movie)[ _]?dates?\s*\|([^{}]*(?:\{\{[^{}]*\}\}[^{}]*)*)\}\}/gi)) {
    const parts = inside.split('|').map((x) => x.trim());
    parts.forEach((y, i) => {
      const m = Number(parts[i + 1]), d = Number(parts[i + 2]);
      if (/^(18|19|20)\d\d$/.test(y) && m >= 1 && m <= 12 && d >= 1 && d <= 31) days.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    });
  }
  return days.sort()[0] || '';
}

/** The year an article gives a film in its first sentence: "My Left Foot is a 1989 biographical film". 0 without one. */
export const yearSaid = (overview) => Number((overview || '').slice(0, 260).match(/\b(?:is|was) an? (?:upcoming )?((?:18|19|20)\d\d)\b/)?.[1] || 0);

/** When a film came out: { date, year } going by its article, or null if what we have can stay. */
export function settled({ date, year }, said, released) {
  const of = (d) => Number(d.slice(0, 4));
  if (said && said !== year) return { year: said, date: released && of(released) === said ? released : date && of(date) === said ? date : String(said) };
  // Only a year or a month known: the day. A year right beside ours is the same release, better known.
  if (!released || !date || date.length > 7 || (said && of(released) !== said)) return null;
  return released.startsWith(date) || Math.abs(of(released) - of(date)) === 1 ? { year: of(released), date: released } : null;
}

/** Article → { runtime, image, starring, directors, released } from its infobox. */
export async function boxesOf(articles) {
  const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: articles.join('|') });
  const { query } = await getJSON(`${API}?${params}`, { retries: 6 });
  const led = new Map([...(query.normalized || []), ...(query.redirects || [])].map((x) => [x.from, x.to]));
  const texts = new Map(query.pages.map((p) => [p.title, p.revisions?.[0]?.slots?.main?.content || '']));
  return new Map(articles.map((article) => {
    let name = article;
    for (let i = 0; led.has(name) && i < 3; i++) name = led.get(name);
    const text = texts.get(name) || '', box = text.slice(Math.max(0, text.search(/\{\{\s*Infobox (film|television|short)/i)));
    if (!/^\{\{\s*Infobox/i.test(box)) return [article, { runtime: 0, image: '', starring: [], directors: [], released: '' }];
    const image = field(box, 'image').replace(/<!--.*?-->/gs, '').replace(/^\[\[|\]\]$/g, '').replace(/^(File|Image):/i, '').split('|')[0].trim();
    return [article, { runtime: minutesIn(field(box, 'runtime')), image: /\.(jpe?g|png|webp)$/i.test(image) ? image[0].toUpperCase() + image.slice(1).replace(/_/g, ' ') : '',
      starring: namesIn(field(box, 'starring')), directors: namesIn(field(box, 'directors?')), released: dayIn(field(box, 'released')) }];
  }));
}

/** File name → a picture 500 pixels wide. */
export async function picturesOf(files) {
  const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo', iiprop: 'url', iiurlwidth: '500', titles: files.map((f) => `File:${f}`).join('|') });
  const { query } = await getJSON(`${API}?${params}`, { retries: 6 });
  return new Map(query.pages.filter((p) => p.imageinfo?.[0]).map((p) => [p.title.replace(/^File:/, ''), (p.imageinfo[0].thumburl || p.imageinfo[0].url).replace(/\?.*$/, '')]));
}

/** A box may have the time of a film's first part, or of a cut that's lost. Those are far off, unlike another version. */
const likely = (now, before) => !before || (now / before >= 0.5 && now / before <= 1.5 && Math.abs(now - before) > 3);

/** Wikidata has a few shorts in seconds: Big Buck Bunny took ten and a half hours. */
export const secondsMeant = ({ runtime, overview }) => runtime > 200 && /^[^.]{0,160}\bshort film\b/.test(overview || '') && !/^[^.]*\b(based on|adapt|anthology|consisting)/.test(overview);

/** Posters are the part people may not want (see wikiposters.mjs): `posters: false` leaves them alone. `known`: boxes read before, by id. */
export async function fillFromInfoboxes(db, { posters: wanted = true, known = {} } = {}) {
  const films = db.prepare("SELECT id, enwiki, overview, year, date, runtime, poster, director, genres, NULLIF(cast_json, '[]') AS cast FROM titles WHERE type = 'movie' AND enwiki IS NOT NULL ORDER BY popularity DESC").all();
  const time = db.prepare('UPDATE titles SET runtime = ? WHERE id = ?'), poster = db.prepare('UPDATE titles SET poster = ?, poster_credit = ? WHERE id = ?'),
    cast = db.prepare('UPDATE titles SET cast_json = ? WHERE id = ?'), director = db.prepare('UPDATE titles SET director = ? WHERE id = ?'), day = db.prepare('UPDATE titles SET date = ?, year = ? WHERE id = ?');
  // A sequel without an article of its own leads to the first film's, which says when that one came out.
  const about = new Map();
  for (const f of films) about.set(f.overview, (about.get(f.overview) || 0) + 1);
  let times = 0, posters = 0, people = 0, days = 0;
  for (const f of films) if (secondsMeant(f)) { f.runtime = Math.max(1, Math.round(f.runtime / 60)); time.run(f.runtime, f.id); times++; }
  for (const part of chunk(films, 50)) {
    const ask = part.filter((f) => !known[f.id] || (wanted && !f.poster)).map((f) => f.enwiki);
    const boxes = ask.length ? await boxesOf(ask) : new Map();
    for (const f of part) if (!boxes.has(f.enwiki)) boxes.set(f.enwiki, known[f.id]);
    const files = [...new Set(part.filter((f) => wanted && !f.poster).map((f) => boxes.get(f.enwiki).image).filter(Boolean))];
    const pictures = files.length ? await picturesOf(files) : new Map();
    transaction(db, () => {
      for (const f of part) {
        const { runtime, image, starring = [], directors = [], released = '' } = boxes.get(f.enwiki), src = pictures.get(image);
        if (runtime && runtime !== f.runtime && likely(runtime, f.runtime)) { time.run(runtime, f.id); times++; }
        const when = !(f.overview && about.get(f.overview) > 1) && settled(f, yearSaid(f.overview), released);
        if (when) { day.run(when.date, when.year, f.id); days++; }
        if (!f.cast && starring.length) {
          const voice = /Animation/.test(f.genres || '');
          cast.run(JSON.stringify(starring.slice(0, 12).map((name) => ({ name, character: '', ...(voice ? { voice } : {}) }))), f.id);
          people++;
        }
        if (!f.director && directors.length) { director.run(directors.join(', '), f.id); people++; }
        if (!f.poster && src) {
          poster.run(src, /\/wikipedia\/commons\//.test(src) ? 'Via Wikimedia Commons' : '© its copyright holder · via Wikipedia', f.id);
          recordSource(db, f.id, 'wikiposter', image, `https://en.wikipedia.org/wiki/File:${encodeURIComponent(image)}`);
          posters++;
        }
      }
    });
  }
  log(`infoboxes: ${times} running times, ${posters} posters and ${people} casts or directors, ${days} release dates for ${films.length} films`);
}
