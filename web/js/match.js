// Search matching, shared by the bundled catalog (api.js) and the Node server (server/index.mjs). web/api/search.php is
// the same thing in PHP: change both together (tests/search.test.mjs runs the same queries against each).
//
// Forgives punctuation and accents ("wall-e"), spacing ("spiderman", "god father"), a release year ("godfather 1972")
// and, when nothing matches as typed, typos ("godfathr"). A match scores by how well the words fit, then popularity.

/** Lower case, accents stripped, punctuation to spaces: the same shape as the search_* columns in MySQL. */
export const norm = (s) => (s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const squash = (s) => s.replaceAll(' ', '');
export const lead = (s) => s.replace(/^(the|a|an) (?=.)/, ''); // "godfather" is as good as "the godfather"
const YEAR = /^(18[89]\d|19\d\d|20[0-4]\d)$/;
const POP = 0.35;       // popularity (0–100) moves a title at most 35 points
const EXACT = 88;       // the whole name, as typed
const OTHER = 10;       // another name it goes by counts a little less than its own
const NEAR = 8;         // other names looked at for typos
const STRONG = 60;      // a best score under this is weak enough to look for typos too

/** The words typed, and, if one is a year, a second reading: the other words plus that release year. */
export function parseQuery(q) {
  const words = norm(q.slice(0, 200)).split(' ').filter(Boolean).slice(0, 8);
  const at = words.length > 1 ? words.findLastIndex((w) => YEAR.test(w)) : -1;
  return { full: reading(words), dated: at < 0 ? null : { ...reading(words.toSpliced(at, 1)), year: Number(words[at]) } };
}
const reading = (words) => { const text = lead(words.join(' ')); return { words, text, run: squash(text) }; };

/** One title, ready to match. people: director and cast names. also: other names it goes by ("Zootropolis"). */
export function titleDoc(t, people = [], also = []) {
  const names = [...new Set([norm(t.title), norm(t.originalTitle)].filter(Boolean))];
  const others = also.map(norm).filter(Boolean);
  return { ref: t, names, others, text: ` ${names.join(' ')} ${norm(people.join(' '))} ${others.map((n) => `| ${n} `).join('')}`, year: t.year || 0, popularity: t.popularity || 0 };
}
/** One person. score: how popular their work is, used to order equal matches. */
export const personDoc = (p, score = 0) => ({ ref: p, names: [norm(p.name)], score });

// ---------- as typed ----------

/** 88 the whole name (84 but for "the"), 80 its start, 62 inside it, 55 every word somewhere; a little less for part of a word. */
function nameTier(r, name) {
  const n = lead(name);
  // Only a little above a name that starts with the words, so "star" finds Star Wars before a forgotten film called Star.
  if (squash(n) === r.run) {
    const typed = r.words.join(' '); // "the room" is The Room before Room
    return name === typed || (n === name && r.text === typed) ? EXACT : EXACT - 4;
  }
  const words = n.split(' ');
  let best = 0;
  for (let i = 0; i < words.length; i++) {
    const rest = words.slice(i);
    if (!rest.join('').startsWith(r.run)) continue;
    let end = 0;
    for (const w of rest) { if (end >= r.run.length) break; end += w.length; }
    const whole = end === r.run.length;
    // Ignoring spaces, a few letters would run across unrelated words: "her" is not in "The Hero".
    if (!whole && r.run.length < 4 && !rest.join(' ').startsWith(r.text)) continue;
    best = Math.max(best, i === 0 ? (whole ? 80 : 70) : whole ? 62 : 56);
  }
  return best || (r.words.every((w) => ` ${name}`.includes(` ${w}`)) ? 55 : 0);
}
function strictTier(r, doc) {
  const t = Math.max(0, ...doc.names.map((n) => nameTier(r, n)), ...(doc.others || []).map((n) => nameTier(r, n) - OTHER));
  if (t || !doc.text) return t;
  // Director or cast: whole words, though the last may still be half typed.
  if (!r.words.slice(0, -1).every((w) => doc.text.includes(` ${w} `))) return 0;
  const last = r.words.at(-1);
  if (r.words.length > 1 && doc.text.includes(` ${r.words.join(' ')} `)) return 56; // someone's full name: Bruce Lee, and not a Bruce and a Lee
  return doc.text.includes(` ${last} `) ? 45 : doc.text.includes(` ${last}`) ? 25 : 0;
}
/** For people a surname counts as much as a first name. */
function personTier(r, name) {
  const t = nameTier(r, name);
  return t >= EXACT - 4 ? EXACT : t === 80 || t === 62 ? 80 : t && 60;
}
/** The year typed is the release year (a year either side is a near miss: festival and general release differ). */
const yearFit = (r, doc) => { const off = Math.abs(doc.year - r.year); return off === 0 ? 10 : off === 1 ? -10 : null; };

function best(query, doc, tier) {
  let t = tier(query.full, doc);
  if (query.dated) {
    const fit = yearFit(query.dated, doc), d = fit === null ? 0 : tier(query.dated, doc);
    if (d) t = Math.max(t, d + fit);
  }
  return t;
}

// ---------- typos ----------

/** Typos forgiven for a word or run of this length. */
const slack = (len) => (len < 4 ? 0 : len < 8 ? 1 : len < 16 ? 2 : 3);

/** Edits (insert, delete, replace, swap neighbours) from a to b, or with prefix, to the closest start of b. */
export function edits(a, b, prefix = false) {
  a = [...a]; b = [...b];
  if (prefix) b = b.slice(0, a.length + 3);
  let before, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = prev; prev = row;
  }
  return prefix ? Math.min(...prev) : prev[b.length];
}

/** Edits between a typed word and a catalog word, or null when they're too far apart. Remembers each pair. */
function wordEdits(seen, w, target) {
  const key = `${w} ${target}`;
  if (seen.has(key)) return seen.get(key);
  let e = null;
  if (target.startsWith(w)) e = 0;
  else if (w.length === 3 && target.length === 3) e = edits(w, target) === 1 && [...w].sort().join() === [...target].sort().join() ? 1 : null; // "teh"
  else if (w.length > 3 && Math.abs(w.length - target.length) <= slack(w.length) && (w.length > 4 || w[0] === target[0])) {
    const d = edits(w, target);
    e = d <= slack(w.length) ? d : null;
  }
  seen.set(key, e);
  return e;
}
/** Total edits for every typed word to find a word in text, or null. */
function wordsEdits(seen, words, text) {
  const have = text.split(' ').filter(Boolean);
  let sum = 0;
  for (const w of words) {
    let least = null;
    for (const t of have) { const e = wordEdits(seen, w, t); if (e !== null && (least === null || e < least)) least = e; }
    if (least === null) return null;
    sum += least;
  }
  return sum;
}
/** Titles go by up to 30 other names. For typos only the first few in the same kind of letters count: comparing all takes too long. */
const plain = (s) => !/[^\x00-\x7f]/.test(s);
function likeTyped(r, doc) {
  if (!doc.others?.length) return doc;
  const mine = plain(r.run), others = doc.others.filter((n) => plain(n) === mine).slice(0, NEAR);
  return { ...doc, others, text: `${doc.text.split('| ', 1)[0]}${others.map((n) => `| ${n} `).join('')}` };
}
function closeTier(seen, r, full) {
  const doc = likeTyped(r, full);
  let t = 0;
  for (const [name, less] of [...doc.names.map((n) => [n, 0]), ...(doc.others || []).map((n) => [n, OTHER])]) {
    const run = squash(lead(name)), k = slack(r.run.length);
    // People aren't matched on half a name here: "se7en" is not Selena.
    if (k && (doc.text || Math.abs(run.length - r.run.length) <= k) && run.length >= r.run.length - k) {
      const whole = Math.abs(run.length - r.run.length) <= k ? edits(r.run, run) : 99;
      const e = Math.min(whole, edits(r.run, run, true));
      if (e <= k) t = Math.max(t, (whole === e ? 64 : 60) - 6 * e - less);
    }
    const e = wordsEdits(seen, r.words, name);
    if (e !== null) t = Math.max(t, 50 - 6 * e - less);
  }
  if (t || !doc.text) return Math.max(t, 0);
  const e = wordsEdits(seen, r.words, doc.text);
  return e === null ? 0 : Math.max(1, 35 - 6 * e);
}

// ---------- the search ----------

const rank = (docs, tier, bonus, limit) => docs.map((d) => [tier(d), d]).filter(([t]) => t > 0)
  .map(([t, d]) => ({ tier: t, score: t + bonus(d), ref: d.ref, name: d.names[0] }))
  .sort((a, b) => b.score - a.score).slice(0, limit);
const titleBonus = (d) => d.popularity * POP;
const personBonus = (d) => Math.min(19, Math.log2(1 + Math.max(0, d.score)) * 2);

/**
 * { items, people, close }: the refs of the matching docs, best first. close: nothing matched as typed, so these are
 * the nearest names. Pass typos: false to skip that (importing a list looks up exact titles). Titles come `limit` at a
 * time: `page` says which ones, and totalPages how many there are, never more than PAGES.
 */
export const PAGES = 10;
export function searchDocs(q, titles, people = [], { limit = 40, peopleLimit = 8, typos = true, page = 1 } = {}) {
  const query = parseQuery(q), most = limit * PAGES;
  if (!query.full.words.length) return { items: [], people: [], close: false, totalPages: 1 };
  const who = query.dated || query.full;
  let items = rank(titles, (d) => best(query, d, strictTier), titleBonus, most);
  if (!items.length && query.dated) items = rank(titles, (d) => strictTier(query.dated, d), titleBonus, most); // wrong year
  let faces = rank(people, (d) => personTier(who, d.names[0]), personBonus, peopleLimit);
  const strict = items.length + faces.length;
  if (typos && (items[0]?.score ?? 0) < STRONG && (faces[0]?.tier ?? 0) < EXACT) {
    const seen = new Map(), have = new Set(items.map((x) => x.ref));
    const tier = (r) => (d) => (have.has(d.ref) ? 0 : closeTier(seen, r, d));
    let near = rank(titles, (d) => (have.has(d.ref) ? 0 : best(query, d, (r, x) => closeTier(seen, r, x))), titleBonus, 20);
    if (!near.length && query.dated) near = rank(titles, tier(query.dated), titleBonus, 20);
    items = [...items, ...near].sort((a, b) => b.score - a.score).slice(0, most);
    if (!faces.length) faces = rank(people, (d) => closeTier(seen, who, d), personBonus, peopleLimit);
  }
  return { items: items.slice((page - 1) * limit, page * limit).map((x) => x.ref), people: faces.map((x) => x.ref), close: !strict && items.length + faces.length > 0,
    totalPages: Math.max(1, Math.ceil(items.length / limit)) };
}

/** How well q fits one title or person: as typed, and allowing for typos (0: not at all). */
export function fit(q, doc) {
  const query = parseQuery(q);
  return { strict: best(query, doc, strictTier), close: best(query, doc, (r, d) => closeTier(new Map(), r, d)) };
}
/** Whether q fits a title's own name, rather than its director or cast. */
export const fitsTitle = (q, media) => { const f = fit(q, titleDoc(media)); return f.strict > 0 || f.close > 0; };
/**
 * Whether the words are someone's name rather than a title: it's exactly theirs, and at most a little known film's too
 * ("bruce lee" is a biopic), or the best title doesn't have them in its own name.
 */
export const isNameSearch = (q, items, people) => {
  if (!people.length) return false;
  const same = (name) => norm(name) === norm(q);
  if (people.some((p) => same(p.name)) && !items.some((m) => same(m.title.replace(/^(the|an?) /i, '')) && m.popularity > 60)) return true;
  // "Kubrick" is Stanley more than Colour Me Kubrick, but "king" is King Kong.
  const known = people.some((p) => p.credits >= 10 && norm(p.name).endsWith(` ${norm(q)}`));
  if (known && !items.some((m) => ` ${norm(m.title)}`.includes(` ${norm(q)}`) && m.popularity >= 70)) return true;
  return !(items.length && fitsTitle(q, items[0]));
};
