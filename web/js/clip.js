// The films someone names in a Reel, a TikTok or a Facebook video. The app fetches the video's page and reads the words in
// the picture (ios/Kinora/Reader.swift); here the likely names are picked out of them, and the catalog says which are films.
// A name that is only an everyday word ("Up", "Her", "Home") counts when it's written like a title: in a list, in quotes,
// after "Movie:" or with a year. Otherwise it's offered as a maybe.
import { norm, lead } from './match.js';
import { matchTitles } from './api.js';

const SITES = /^https?:\/\/(?:[\w-]+\.)*(?:instagram\.com|instagr\.am|tiktok\.com|facebook\.com|fb\.watch|fb\.com)\/\S+$/i;
/** The first such link in what was pasted ("Check this out! https://…"), or ''. */
export const videoLink = (text) => String(text).split(/\s+/).map((w) => w.replace(/^[<("']+|[>)"',.]+$/g, '')).map((w) => (/^(www\.|vm\.|vt\.|m\.)?(instagram|tiktok|facebook|fb)\.(com|watch)\//i.test(w) ? `https://${w}` : w)).find((w) => SITES.test(w)) || '';

const MOST = 400;       // names to ask about: two questions to the server
const WORDS = 9;        // longer than any name worth guessing at
const KNOWN = 70;       // popularity (0 to 100) a film needs when its name could be ordinary words
const HEARD_OF = 40;    // and when there are two or more words that fit exactly

// Said about films, and names of films that hardly anyone means.
const TALK = new Set(`action adventure amazing animation anime best cinema classic classics comedy crime crying drama ending explained family fantasy film films
  follow free friends funny fun fyp girl girls hidden gem gems hollywood home horror instagram kids life like link list love marvel max men movie movies mystery must
  mustwatch need netflix new now part perfect plot twist popular prime recommendation recommendations reel reels review romance romantic sad save scary scene scenes
  series share shows show summer suspense team the thriller tiktok time today tonight top trailer true tv viral watch watched watching watchlist weekend wife winter
  women world year years you young christmas halloween holiday man woman night day free hulu disney disney+ hbo apple foryou foryoupage explore edit fyi wow sci fi scifi
  war history music dance food book books story stories question comment comments bio credit dm he she they him his i me my we our us it and or of in on for to with from`.split(/\s+/));

const ENTITIES = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ' };
const plain = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, code, name) => (name ? ENTITIES[name.toLowerCase()] ?? all : String.fromCodePoint(parseInt(hex || code, hex ? 16 : 10) || 32)));

/** What a video's page says: { caption, lines (names typed onto a TikTok), cover, speech (the address of its subtitles) }. */
export function readPage(html) {
  const tiktok = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  if (tiktok) {
    try {
      const item = Object.values(JSON.parse(tiktok[1]).__DEFAULT_SCOPE__).map((part) => part?.itemInfo?.itemStruct).find(Boolean);
      const spoken = item.video?.subtitleInfos?.filter((s) => s.Format === 'webvtt') || [];
      return { caption: item.desc || '', lines: (item.stickersOnItem || []).flatMap((s) => s.stickerText || []).flatMap((t) => t.split('\n')),
        cover: item.video?.cover || '', speech: (spoken.find((s) => s.Source === 'ASR') || spoken[0])?.Url || '' };
    } catch { /* the page has changed, or the video is gone */ }
  }
  const meta = (name) => plain((html.match(new RegExp(`<meta[^>]*property="${name}"[^>]*>`))?.[0].match(/content="([^"]*)"/) || [])[1] || '');
  const title = meta('og:title');
  // On Instagram the title has the whole caption, and the description the same one behind the number of likes.
  return { caption: / on Instagram: /.test(title) ? title : meta('og:description') || title, lines: [], cover: meta('og:image'), speech: '' };
}

/** The words of a subtitle file, without its times. */
export const spokenIn = (vtt) => [...new Set(vtt.split(/\r?\n/).filter((l) => l.trim() && !/-->|^(WEBVTT|NOTE)\b|^\d+$/.test(l)))].join(' ').replace(/<[^>]*>/g, '');

/** What Instagram and Facebook put around a caption in a page's title. */
function unwrap(text) {
  const t = text.replace(/\r/g, '');
  const instagram = t.match(/^[^\n]{0,120}? on Instagram: ["“]([\s\S]*?)["”]?\s*$/) || t.match(/^[\d.,KM]+ (?:likes|views)[^\n]*? on [^:\n]+: ["“]([\s\S]*?)["”]?\.?\s*$/);
  if (instagram) return instagram[1];
  const parts = t.split(' | ');
  // "12K views · 340 reactions | caption | the page's name"
  if (/^[\d.,KMB]+ (?:views|reactions|likes)\b/i.test(parts[0])) return parts.slice(1, parts.length > 2 ? -1 : undefined).join(' | ');
  return t.replace(/ \| (Facebook|TikTok|Instagram)\s*$/i, '');
}

const YEAR = /[([]?\b((?:19|20)\d\d)\b[)\]]?/;
const LABEL = /^\W*(?:movie|film|title|name|movie name|film name|movie title)s?\s*(?:name|title)?\s*[:=–—-]\s*/i;
const BULLET = /^\s*(?:(?:#|no\.? ?)?\d{1,3}\s*[.):\-–]\s+|(?:#|no\.? ?)?\d{1,3}[.)](?=\p{L})|[-•*▪●►→✔✅☑]\s*|(?:\p{Extended_Pictographic}|\d\uFE0F?\u20E3)[\uFE0F\u200D\s]*)+/u;
// What tends to follow a name: "(2014)", "- 9/10", "on Netflix", "🔥"
const TAIL = /\s*(?:[([].*$|[-–—:|]?\s*\d{1,2}(?:\.\d)?\s*\/\s*10\b.*$|\s(?:is |are )?(?:on|via) (?:netflix|prime|prime video|amazon|hulu|max|hbo|hbo max|disney|disney\+|apple tv|tubi|peacock|paramount|youtube)\b.*$|\p{Extended_Pictographic}.*$)/iu;
const strip = (s) => s.replace(/^[\s"“”'‘’.,!?*_~]+|[\s"“”‘’.,!*_~]+$/g, '').trim();

/**
 * The names that could be films, each once: { title, year, sure }. sure: 2 when it's written like a title, 1 when it's a
 * phrase of its own, 0 when it's only some capitals in a sentence or a hashtag. `lines`: words read off a picture.
 */
export function namesIn(caption, lines = []) {
  const found = new Map();
  const add = (text, sure, year = 0) => {
    const title = strip(text), key = norm(title);
    if (!key || key.length > 80 || key.split(' ').length > WORDS || /^\d{1,3}$/.test(key) || key.split(' ').every((w) => TALK.has(w) && sure < 2)) return;
    const before = found.get(key);
    if (!before || sure > before.sure || (year && !before.year)) found.set(key, { title, year: year || before?.year || 0, sure: Math.max(sure, before?.sure || 0) });
  };
  /** One line, or a part of one: the name at its start, with the year that follows. */
  const piece = (text, sure) => {
    const year = Number(text.match(YEAR)?.[1]) || 0, at = year ? text.search(YEAR) : -1;
    if (at > 0) add(text.slice(0, at), 2, year);
    const name = strip(text.replace(TAIL, ''));
    if (at !== 0 && !(at > 0 && name.length > at)) add(name, sure, 0);
    const split = name.match(/^(.+?)\s+[-–—|]\s+/); // "Sicario - you won't see the end coming"
    if (split) add(split[1], sure);
  };

  const text = unwrap(caption || '').replace(/https?:\/\/\S+/g, ' ').replace(/(^|\s)@[\w.]+/g, ' ');
  for (const [, tag] of text.matchAll(/#([\p{L}\p{N}_]+)/gu)) {
    const words = tag.replace(/_/g, ' ').replace(/(\p{Ll})(\p{Lu}|\d)/gu, '$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2');
    if (TALK.has(tag.toLowerCase())) continue;
    for (const w of new Set([words, tag.replace(/^the(?=\p{L}{4})/iu, ''), tag.replace(/(movie|film|edit)s?$/i, '')])) add(w, 0);
  }

  const prose = text.replace(/#[\p{L}\p{N}_]+/gu, '\n');
  const rows = prose.split('\n').map((s) => s.trim()).filter(Boolean);
  const numbered = rows.filter((r) => BULLET.test(r)).length;
  for (const row of rows) {
    for (const [, quoted] of row.matchAll(/["“”«]([^"“”«»\n]{1,70})["“”»]/g)) piece(quoted, 2);
    for (const [, quoted] of row.matchAll(/(?:^|\s)['‘]([^'‘’\n]{2,60})['’](?=[\s.,!?]|$)/g)) piece(quoted, 2);
    const listed = numbered > 1 && BULLET.test(row), labelled = LABEL.test(row.replace(BULLET, ''));
    const rest = row.replace(BULLET, '').replace(LABEL, '');
    piece(rest, listed || labelled ? 2 : 1);
    // "Heat, Collateral and Drive": the parts of a sentence that are a name by themselves.
    const parts = rest.split(/\s*[,;•·|/+]\s*|\s+(?:and|&|or|vs\.?)\s+|[.!?:]\s+|\s+[-–—]\s+|\s*\p{Extended_Pictographic}\uFE0F?\s*/u).filter(Boolean);
    if (parts.length > 1) for (const p of parts) piece(p, labelled && p.split(' ').length < 6 ? 2 : 1);
    // Capitals inside a sentence: "I finally watched Shutter Island last night".
    for (const [run] of rest.matchAll(/\p{Lu}[\p{L}\p{N}'’]*(?:[ :-]+(?:(?:of|the|a|an|and|in|on|to|for|from|with|at|is|by|&) )*[\p{Lu}\p{N}][\p{L}\p{N}'’]*)*/gu)) {
      const words = run.split(/\s+/);
      if (words.length > 12) continue; // a title written all in capitals would be every word of it
      for (let from = 0; from < words.length; from++) for (let to = words.length; to > from; to--) if (to - from <= 6) add(words.slice(from, to).join(' '), 0);
    }
  }
  // On a picture every line is its own thing, and a name may go on in the next one.
  lines.map((l) => l.trim()).filter(Boolean).forEach((line, i, all) => {
    piece(line.replace(BULLET, '').replace(LABEL, ''), BULLET.test(line) || LABEL.test(line) ? 2 : 1);
    if (all[i + 1] && `${line} ${all[i + 1]}`.split(' ').length <= WORDS) piece(`${line.replace(BULLET, '')} ${all[i + 1]}`, 1);
  });
  return [...found.values()].sort((a, b) => b.sure - a.sure).slice(0, MOST);
}

/** Whether a film is what a name in the text meant: 'yes', 'maybe' or ''. */
export function judge(name, media) {
  const words = norm(name.title).split(' '), many = words.length > 1 || lead(norm(media.title)).includes(' '); // #thegreenmile is one word here
  // By another name it goes by ("Friends" is also Beaches), it's only believed with its year.
  const own = [media.title, media.originalTitle, media.title.split(/: | [–-] /).at(-1)].some((t) => t && lead(norm(t)).replaceAll(' ', '') === lead(norm(name.title)).replaceAll(' ', ''));
  const popularity = media.popularity || 0;
  if (name.year) return 'yes';
  if (name.sure === 2) return own || popularity >= KNOWN ? 'yes' : 'maybe';
  const bare = !lead(words.join(' ')).includes(' '); // one word, with or without "the"
  if (many) return own && popularity >= (bare ? 80 : words.length === 2 ? 60 : HEARD_OF) ? 'yes' : popularity >= (own ? HEARD_OF : KNOWN) ? 'maybe' : '';
  if (!own || TALK.has(words[0]) || words[0].length < 3) return ''; // "If" and "X" are hardly ever the film
  if (name.sure === 1 && words[0].length > 6 && popularity >= 60 && popularity < KNOWN) return 'maybe'; // Maharaja, alone on a poster
  if (popularity < KNOWN) return '';
  if (/^(the|an?) /i.test(media.title)) return popularity >= 90 ? 'maybe' : ''; // "island" is seldom The Island
  return words[0].length > 5 && popularity >= 80 ? 'yes' : 'maybe'; // Inception and Prisoners, not Up and Her
}

/** { sure: films, maybe: films }, in the order they were found. Throws when the catalog can't be asked. */
export async function filmsIn(caption, lines, { shows = false } = {}) {
  const names = namesIn(caption, lines);
  if (!names.length) return { sure: [], maybe: [] };
  const media = await matchTitles(names.map(({ title, year }) => ({ title, year, ...(shows ? {} : { type: 'movie' }) })));
  if (media.every((m) => m === undefined)) throw new Error('The catalog didn’t answer. This usually passes in a moment.');
  const hits = names.map((name, i) => ({ name, media: media[i], says: media[i] ? judge(name, media[i]) : '' })).filter((x) => x.says);
  // "The Dark Knight Rises" isn't also The Dark Knight, unless that's named too.
  const whole = hits.filter((x) => x.says === 'yes').map((x) => norm(x.name.title));
  const inside = (x) => { const n = norm(x.name.title); return x.name.sure < 2 && !x.name.year && whole.some((w) => w !== n && ` ${w} `.includes(` ${n} `)); };
  const best = new Map();
  for (const x of hits) if (!inside(x) && best.get(x.media.id)?.says !== 'yes') best.set(x.media.id, x);
  const of = (says) => [...best.values()].filter((x) => x.says === says).map((x) => x.media);
  return { sure: of('yes'), maybe: of('maybe').slice(0, 9) };
}
