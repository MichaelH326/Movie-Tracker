// The other names a film or show goes by, for search: "Zootropolis" is Zootopia, "Money Heist" La Casa de Papel.
// Wikidata's English aliases, its names in the larger languages ("Унесённые призраками" is Spirited Away), titles written
// in our letters, and what Wikipedia calls it. Kept in extra.altTitles, best known first; mysql-rows.mjs puts them behind
// the names in search_text. scripts/names.mjs collects the same for the titles in catalog/mysql/.
import { sparql, chunk, log } from './http.mjs';
import { transaction } from '../../server/db.mjs';
import { norm } from '../../web/js/match.js';

const MOST = 30;
const LANGS = ['en-gb', 'en-us', 'en-ca', 'ja-latn', 'de', 'es', 'fr', 'it', 'pt', 'pt-br', 'es-419', 'es-mx', 'nl', 'sv', 'da', 'nb', 'fi', 'pl', 'cs', 'hu', 'ro', 'tr', 'id', 'vi',
  'ru', 'uk', 'el', 'he', 'ar', 'fa', 'ja', 'ko', 'zh', 'zh-cn', 'zh-tw', 'zh-hans', 'zh-hant'];
const WIKIPEDIAS = ['de', 'es', 'fr', 'it', 'pt', 'nl', 'sv', 'da', 'no', 'fi', 'pl', 'cs', 'hu', 'ro', 'tr', 'id', 'vi', 'ru', 'uk', 'el', 'he', 'ar', 'fa', 'ja', 'ko', 'zh'];
const order = (lang) => 4 + LANGS.indexOf(lang);
const plain = (s) => norm(s).replaceAll(' ', '');
// Search takes the vowel signs of Hindi, Tamil or Thai for the ends of words, so those names would only be loose letters.
const searchable = (s) => !/[^\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}\p{sc=Hebrew}\p{sc=Arabic}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Common}\p{sc=Inherited}]/u.test(s);
// Notes that aren't part of the name: "(film)", "(фильм, 1967)", "(مجموعه تلویزیونی)", "[ドラマ]", and which season it is.
const KIND = /film|movie|\btv\b|televi|telewi|telenov|s[eé]ri[eaá]|series?\b|sorozat|sarja|[ée]mission|cortom|court m|document|sitcom|soap|reality|fernseh|programa|truyền hình|estados unidos|états-unis|reino unido|royaume-uni|\bbbc\b|\bdizi|elokuva|\bphim|pel[ií]cula|miniseri|anime|фильм|фільм|сериал|серіал|телепро|аниме|аніме|реалити|реаліті|ταινία|σειρά|סרט|סדר|תוכנית|פילם|فيلم|فیلم|فلم|مسلسل|سریال|مجموعه|برنامه|أنمي|رسوم|وثائقي|映画|ドラマ|アニメ|テレビ|電影|电影|影片|電視|电视|動畫|动画|劇集|迷你|影集|纪录片|紀錄片|暫譯|剧集|영화|드라마|시트콤|애니메이션|텔레비전|시리즈/iu;
const SEASON = /[\s,:–-]+((시즌|シーズン|сезон|staffel|saison|temporada|第)\s*\d+\s*季?|\d+\.ª temporada)$/iu;
function bare(name) {
  let s = name.trim();
  for (let m; (m = /^(.+?)\s*[(（[［]([^()（）[\]［］]*)[)）\]］]$/u.exec(s)) && (KIND.test(m[2]) || /(18|19|20)\d\d/.test(m[2]));) s = m[1];
  return s.replace(SEASON, '').trim();
}

/** The names worth looking for, out of [{ kind, name }]: not the ones that say the same, and none that is only a description. */
export function aliasesOf(title, original, found) {
  const have = new Set([title, original].filter(Boolean).map(plain)), out = [];
  const rank = { w: 0, a: 1, r: 2, o: 3 }; // Wikipedia's name, English aliases, then romanised titles, the original, and the rest
  for (const { name } of [...found].sort((x, y) => (rank[x.kind] ?? order(x.kind)) - (rank[y.kind] ?? order(y.kind)))) {
    const text = bare(name), key = plain(text);
    if (key.length < 2 || text.length > 70 || !searchable(text) || have.has(key) || /^(the )?(untitled|\d{4} film)|^فیلم بدون عنوان/i.test(text)) continue;
    if (/^[a-z]{2}$/.test(key) && plain(title).length > 4) continue; // "Ma" isn't a way to look for Spectre
    // Words the title starts with find it already. "Life of Brian" is how lists write Monty Python’s Life of Brian.
    if (plain(title).startsWith(key)) continue;
    have.add(key); out.push(text);
    if (out.length === MOST) break;
  }
  return out;
}

const query = (ids) => `SELECT ?f ?a ?k WHERE { VALUES ?f { ${ids.map((q) => `wd:${q}`).join(' ')} }
  { ?f skos:altLabel ?a FILTER(LANG(?a) IN ("en", "en-gb", "en-us", "mul")) BIND("a" AS ?k) }
  UNION { ?f rdfs:label ?a FILTER(LANG(?a) IN (${LANGS.map((l) => `"${l}"`).join(', ')})) BIND(LANG(?a) AS ?k) }
  UNION { ?f wdt:P2125 ?a BIND("r" AS ?k) } UNION { ?f wdt:P1476 ?a BIND("o" AS ?k) } }`;

/** What Wikipedia calls it, as aliasesOf() takes it: without the "(2016 film)" that tells articles apart. */
export const articleName = (enwiki) => (enwiki ? [{ kind: 'w', name: enwiki.replace(/_/g, ' ').replace(/ \([^()]*\)$/, '') }] : []);
// What the other Wikipedias call it: more careful than Wikidata's own names, which one person may have translated.
const articles = (ids) => `SELECT ?f ?a ?k WHERE { VALUES ?f { ${ids.map((q) => `wd:${q}`).join(' ')} }
  VALUES (?s ?k) { ${WIKIPEDIAS.map((l) => `(<https://${l}.wikipedia.org/> "${l === 'no' ? 'nb' : l}")`).join(' ')} }
  ?page schema:about ?f; schema:isPartOf ?s; schema:name ?a }`;
/** The names Wikidata and Wikipedia have for these ids: id → [{ kind, name }]. */
export async function namesFrom(ids) {
  const found = new Map();
  for (const b of [...await sparql(articles(ids)), ...await sparql(query(ids))]) {
    const f = b.f.value.split('/').pop();
    found.set(f, [...(found.get(f) || []), { kind: b.k.value, name: b.a.value }]);
  }
  return found;
}

/** Fills in extra.altTitles for every title that was never asked about. */
export async function addAliases(db) {
  const rows = db.prepare("SELECT id, wikidata_id, title, original_title, enwiki, extra FROM titles WHERE wikidata_id IS NOT NULL AND IFNULL(extra, '') NOT LIKE '%\"altTitles\"%'").all();
  const set = db.prepare('UPDATE titles SET extra = ? WHERE id = ?');
  for (const part of chunk(rows, 250)) {
    const found = await namesFrom(part.map((r) => r.wikidata_id));
    transaction(db, () => { for (const r of part) set.run(JSON.stringify({ ...JSON.parse(r.extra || '{}'), altTitles: aliasesOf(r.title, r.original_title, [...articleName(r.enwiki), ...(found.get(r.wikidata_id) || [])]) }), r.id); });
  }
  log(`aliases: asked for ${rows.length} titles`);
}
