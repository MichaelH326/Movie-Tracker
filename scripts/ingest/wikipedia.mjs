// Enrich movies with English Wikipedia (text CC BY-SA 4.0):
//   - the article intro as the overview, from the REST summary endpoint (edge-cached, so cheap for Wikimedia);
//   - the lead image ONLY if it lives on Wikimedia Commons, which hosts nothing but freely licensed files.
//     Non-free (fair-use) posters live on en.wikipedia itself and are skipped.
// Each kept image's author and license are looked up and stored; an image whose license can't be confirmed
// is not used.

import { getJSON, chunk, log } from './http.mjs';
import { recordSource, transaction } from '../../server/db.mjs';

const REST = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
const API = 'https://en.wikipedia.org/w/api.php';
const COMMONS = /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\//;

const textOnly = (html) => (html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
/** Text as an article shows it: what stood in templates leaves stray spaces and commas behind. */
export const tidy = (text) => text.replace(/ ?\(,[,\s]*(?=\w+ )/g, ', ').replace(/\(\s+/g, '(').replace(/ +([,;.])(?=\s|$)/g, '$1').replace(/\s{2,}/g, ' ').trim();

const clean = (text) => tidy((text || '').replace(/\s*\([^()]*(?:pronounced|listen|lit\.)[^()]*\)/gi, ''));

function commonsFile(url) {
  if (!url || !COMMONS.test(url)) return null;
  // .../commons/a/ab/Name.jpg  or  .../commons/thumb/a/ab/Name.jpg/320px-Name.jpg
  const parts = new URL(url).pathname.split('/');
  const i = parts.indexOf('thumb');
  return decodeURIComponent(i >= 0 ? parts[i + 3] : parts[parts.length - 1]);
}

/** The first lines that make up whole sentences: some articles break a line in the middle of one. */
function firstParagraph(text) {
  let out = '';
  for (const line of text.split('\n').map((x) => x.trim()).filter(Boolean)) {
    if (/^See also\b/.test(line)) continue;
    out = `${out} ${line}`.trim();
    if (out.length > 60 && /[.!?]["”’)]*$/.test(out)) break;
  }
  return out;
}

/**
 * The first paragraphs of up to 20 articles in one request: article → { overview, url }, or null for one without a usable
 * text. For many titles at once; the pages summaryOf() asks for come one by one.
 */
export async function summariesOf(articles) {
  const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'extracts|description|info|pageprops',
    inprop: 'url', ppprop: 'disambiguation', exintro: '1', explaintext: '1', exlimit: '20', titles: articles.join('|') });
  const { query } = await getJSON(`${API}?${params}`, { retries: 6 });
  const led = new Map([...(query.normalized || []), ...(query.redirects || [])].map((x) => [x.from, x.to]));
  const pages = new Map(query.pages.map((p) => [p.title, p]));
  return new Map(articles.map((article) => {
    let name = article;
    for (let i = 0; led.has(name) && i < 3; i++) name = led.get(name);
    const p = pages.get(name);
    // Without the brackets after the name, which hold its pronunciation or its original language, and what plain text leaves empty.
    const overview = tidy(clean(firstParagraph(p?.extract || '')).replace(/ ?\([\s,;]*\)/g, '')
      .replace(/^([^.()]{1,120}?) \((?:[^()]|\([^()]*\))*\)(?=,? (?:is|was|are|also|or|and)\b)/, '$1'));
    return [article, overview && !p.pageprops && !aboutMore(p) && !aboutOther(article, name, p.description, overview) ? { overview, url: p.fullurl } : null];
  }));
}

// Most popular first, so an interrupted or limited run still covers what people browse. Resumable: only
// titles without an overview are fetched.
// Summaries written before a release ("is an upcoming film", "will be released") go stale once it's out.
const STALE = "(overview LIKE '%upcoming%' OR overview LIKE '%scheduled to be released%' OR overview LIKE '%will be released%' OR overview LIKE '%is set to be released%')";

/** A film that's only announced may lead to the article about its whole series, which says little about the film. */
const aboutMore = (s) => /\b(franchise|film series|trilogy)\b/i.test(s.description || '') && !/^\d{4} .*\bfilm\b/.test(s.description);

/** A film without an article of its own may lead to its director, its studio or a list. `from` and `to` are the article's name before and after. */
export const aboutOther = (from, to, description = '', text = '') => from.replace(/_/g, ' ') !== to && (!description
  ? /^(This (is a )?(list|article)|The following is|Since )|^[^.]*\b(media franchise|distributor|channel|serial killer|opening ceremony)\b/.test(text)
  : !/\b(films?|movies?|shorts?|documentary|cartoon|anime|special|serial|miniseries|video|OVA|concert|play)\b/i.test(description)
    || /\b(compan(y|ies)|studios?|directors?|producers?|actors?|actress|writers?|filmmakers?|distributors?|character|television series|list)\b/i.test(description));

/** An article's first paragraph and its image if that's on Commons: { overview, url, file, image }. Null without a usable one. */
export async function summaryOf(article) {
  const s = await getJSON(REST + encodeURIComponent(article.replace(/ /g, '_')), { paceKey: 'en.wikipedia.org/rest', retries: 6 });
  if (!s || s.type === 'disambiguation' || !s.extract || aboutMore(s) || aboutOther(article, s.titles?.normalized || article, s.description, s.extract)) return null;
  const file = commonsFile(s.originalimage?.source || s.thumbnail?.source);
  return { overview: clean(s.extract), url: s.content_urls?.desktop?.page, file, image: file ? s.thumbnail?.source : null };
}

export async function enrichFromWikipedia(db, { concurrency = 4, limit = Infinity, stale = false } = {}) {
  const rows = (stale
    ? db.prepare(`SELECT id, enwiki FROM titles WHERE enwiki IS NOT NULL AND date <= ? AND ${STALE} ORDER BY popularity DESC`).all(new Date().toISOString().slice(0, 10))
    : db.prepare("SELECT id, enwiki FROM titles WHERE enwiki IS NOT NULL AND overview IS NULL ORDER BY popularity DESC").all()).slice(0, limit);
  log(`wikipedia: ${rows.length} titles to enrich`);
  const found = []; // { id, overview, url, image, file }
  let next = 0, done = 0;

  async function worker() {
    while (next < rows.length) {
      const r = rows[next++];
      try {
        const s = await summaryOf(r.enwiki);
        if (s) found.push({ id: r.id, ...s });
      } catch (err) {
        log(`  wikipedia: skipped ${r.enwiki} (${err.message.slice(0, 60)})`);
      }
      if (++done % 200 === 0) flush();
      if (done % 1000 === 0) log(`wikipedia: ${done}/${rows.length}`);
    }
  }

  const credits = new Map();
  async function fetchCredits(files) {
    for (const part of chunk(files.filter((f) => !credits.has(f)), 50)) {
      const params = new URLSearchParams({
        action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo', iiprop: 'extmetadata',
        iiextmetadatafilter: 'LicenseShortName|Artist|NonFree', titles: part.map((f) => `File:${f}`).join('|'),
      });
      const data = await getJSON(`${API}?${params}`, { retries: 8 }).catch(() => null);
      for (const p of data?.query?.pages || []) {
        const m = p.imageinfo?.[0]?.extmetadata;
        const name = p.title.replace(/^File:/, '');
        if (!m || String(m.NonFree?.value) === 'true' || !m.LicenseShortName?.value) continue;
        const credit = `${(textOnly(m.Artist?.value) || 'Unknown author').slice(0, 120)} · ${m.LicenseShortName.value} · via Wikimedia Commons`;
        credits.set(name, credit);
        credits.set(name.replace(/ /g, '_'), credit);
      }
    }
  }

  let flushed = 0;
  function flush() {
    const batch = found.slice(flushed);
    flushed = found.length;
    transaction(db, () => {
      const upd = db.prepare('UPDATE titles SET overview = ? WHERE id = ?');
      for (const f of batch) {
        upd.run(f.overview, f.id);
        recordSource(db, f.id, 'wikipedia', '', f.url);
      }
    });
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  flush();

  // Images: confirm each Commons file's license, then store it with its credit.
  const withImages = found.filter((f) => f.file);
  log(`wikipedia: ${withImages.length} free-licensed lead images to credit`);
  await fetchCredits([...new Set(withImages.map((f) => f.file))]);
  let kept = 0;
  transaction(db, () => {
    const upd = db.prepare('UPDATE titles SET poster = ?, poster_credit = ? WHERE id = ?');
    for (const f of withImages) {
      const credit = credits.get(f.file) || credits.get(f.file.replace(/_/g, ' '));
      if (!credit) continue;
      upd.run(f.image, credit, f.id);
      recordSource(db, f.id, 'commons', f.file, `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(f.file.replace(/ /g, '_'))}`);
      kept++;
    }
  });
  log(`wikipedia: done (${found.length} summaries, ${kept} credited images)`);
}
