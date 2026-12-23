// From the box beside a film's Wikipedia article: its poster where Wikidata has none, and its running time. Wikidata often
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

/** Article → { runtime, image } from its infobox. */
export async function boxesOf(articles) {
  const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: articles.join('|') });
  const { query } = await getJSON(`${API}?${params}`, { retries: 6 });
  const led = new Map([...(query.normalized || []), ...(query.redirects || [])].map((x) => [x.from, x.to]));
  const texts = new Map(query.pages.map((p) => [p.title, p.revisions?.[0]?.slots?.main?.content || '']));
  return new Map(articles.map((article) => {
    let name = article;
    for (let i = 0; led.has(name) && i < 3; i++) name = led.get(name);
    const text = texts.get(name) || '', box = text.slice(Math.max(0, text.search(/\{\{\s*Infobox (film|television|short)/i)));
    if (!/^\{\{\s*Infobox/i.test(box)) return [article, { runtime: 0, image: '' }];
    const image = field(box, 'image').replace(/<!--.*?-->/gs, '').replace(/^\[\[|\]\]$/g, '').replace(/^(File|Image):/i, '').split('|')[0].trim();
    return [article, { runtime: minutesIn(field(box, 'runtime')), image: /\.(jpe?g|png|webp)$/i.test(image) ? image[0].toUpperCase() + image.slice(1).replace(/_/g, ' ') : '' }];
  }));
}

/** File name → a picture 500 pixels wide. */
async function picturesOf(files) {
  const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo', iiprop: 'url', iiurlwidth: '500', titles: files.map((f) => `File:${f}`).join('|') });
  const { query } = await getJSON(`${API}?${params}`, { retries: 6 });
  return new Map(query.pages.filter((p) => p.imageinfo?.[0]).map((p) => [p.title.replace(/^File:/, ''), (p.imageinfo[0].thumburl || p.imageinfo[0].url).replace(/\?.*$/, '')]));
}

/** A box may have the time of a film's first part, or of a cut that's lost. Those are far off, unlike another version. */
const likely = (now, before) => !before || (now / before >= 0.5 && now / before <= 1.5 && Math.abs(now - before) > 3);

/** Posters are the part people may not want (see wikiposters.mjs): `posters: false` leaves them alone. `known`: boxes read before, by id. */
export async function fillFromInfoboxes(db, { posters: wanted = true, known = {} } = {}) {
  const films = db.prepare("SELECT id, enwiki, runtime, poster FROM titles WHERE type = 'movie' AND enwiki IS NOT NULL ORDER BY popularity DESC").all();
  const time = db.prepare('UPDATE titles SET runtime = ? WHERE id = ?'), poster = db.prepare('UPDATE titles SET poster = ?, poster_credit = ? WHERE id = ?');
  let times = 0, posters = 0;
  for (const part of chunk(films, 50)) {
    const ask = part.filter((f) => !known[f.id] || (wanted && !f.poster)).map((f) => f.enwiki);
    const boxes = ask.length ? await boxesOf(ask) : new Map();
    for (const f of part) if (!boxes.has(f.enwiki)) boxes.set(f.enwiki, known[f.id]);
    const files = [...new Set(part.filter((f) => wanted && !f.poster).map((f) => boxes.get(f.enwiki).image).filter(Boolean))];
    const pictures = files.length ? await picturesOf(files) : new Map();
    transaction(db, () => {
      for (const f of part) {
        const { runtime, image } = boxes.get(f.enwiki), src = pictures.get(image);
        if (runtime && runtime !== f.runtime && likely(runtime, f.runtime)) { time.run(runtime, f.id); times++; }
        if (!f.poster && src) {
          poster.run(src, /\/wikipedia\/commons\//.test(src) ? 'Via Wikimedia Commons' : '© its copyright holder · via Wikipedia', f.id);
          recordSource(db, f.id, 'wikiposter', image, `https://en.wikipedia.org/wiki/File:${encodeURIComponent(image)}`);
          posters++;
        }
      }
    });
  }
  log(`infoboxes: ${times} running times and ${posters} posters for ${films.length} films`);
}
