import { readFileSync } from 'node:fs';

// People: actors, directors, creators and crew, with their own pages.
// buildPeople() derives everyone from the catalog itself (cast lists, directors, creators, staff), so it needs
// no network and can be re-run after any ingest. Enrichment (photos, dates, bios) comes from scripts/ingest/people.mjs.

const ROLE_GROUP = {
  Actor: 'Acting', Voice: 'Voice', Director: 'Directing', Creator: 'Creating', Screenplay: 'Writing', Writer: 'Writing',
  Producer: 'Production', 'Executive Producer': 'Production', 'Co-Executive Producer': 'Production',
  Music: 'Music', Composer: 'Music', Cinematography: 'Camera', 'Director of Photography': 'Camera', Editing: 'Editing',
};
export const groupOf = (role) => ROLE_GROUP[role] || 'Crew';

// What someone is known as. Directing a film is a year's work and producing one may be a phone call, so counted alike
// Spielberg is a producer, Kurosawa a writer and Tarantino an actor. Much more, and Bruce Lee is a director. (web/js/api.js has the same.)
const WEIGHT = { Directing: 2.5, Production: 0.5 };
const weight = ([group, n]) => n * (WEIGHT[group] || 1);
export const departmentOf = (roles) => roles.reduce((a, b) => (weight(b) > weight(a) ? b : a))[0];

/** `who`: the title's extra.who, for people who share their name with someone better known (scripts/ingest/namesakes.mjs). */
export const personId = (name, who) => who?.[name] || 'person:' + name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const PEOPLE_SCHEMA = `
CREATE TABLE IF NOT EXISTS people (
  id          TEXT PRIMARY KEY,           -- person:keanu-reeves
  name        TEXT NOT NULL,
  department  TEXT,                       -- Acting | Directing | Writing | ... (most frequent)
  score       REAL NOT NULL DEFAULT 0,    -- popularity: credits weighted by title popularity and billing
  credits     INTEGER NOT NULL DEFAULT 0,
  photo       TEXT,
  photo_credit TEXT,
  qid         TEXT,                       -- Wikidata id, from enrichment
  description TEXT,
  bio         TEXT,
  born        TEXT,
  died        TEXT,
  birthplace  TEXT,
  occupations TEXT,                       -- JSON array
  enwiki      TEXT,
  enriched_at TEXT
);
CREATE INDEX IF NOT EXISTS people_score ON people(score DESC);
CREATE TABLE IF NOT EXISTS credits (
  person_id TEXT NOT NULL,
  title_id  TEXT NOT NULL,
  role      TEXT NOT NULL,                -- Actor | Voice | Director | Creator | Screenplay | Producer | Music | ...
  character TEXT,
  ord       INTEGER NOT NULL DEFAULT 0,   -- billing order within the title
  PRIMARY KEY (person_id, title_id, role)
);
CREATE INDEX IF NOT EXISTS credits_title ON credits(title_id);
CREATE VIRTUAL TABLE IF NOT EXISTS people_fts USING fts5(id UNINDEXED, name, tokenize = 'unicode61 remove_diacritics 2');
`;

/** "Komaram Bheem, a Gond tribal leader who …" → "Komaram Bheem": the rest is the plot, and often how it ends. */
export const characterName = (text = '') => {
  const name = text.replace(/\[\d+\]/g, '').trim();
  const told = name.length > 60 || (name.length > 40 && /[,;] ([a-z]|.*['’]s )/.test(name)); // but "Georgiana Cavendish, Duchess of Devonshire" is a name
  return told ? name.split(/[,;–—]| who | the last /)[0].trim().slice(0, 80) : name;
};

/** Film sources credit companies as producers, and sometimes in the cast. They're no people: no page, no photo, no search result. Bands stay. */
export const isCompany = (name = '') => /\b(Television|Pictures|Studios?|Productions?|Entertainment|Films?|Film4|Animation|Cine Vision|Film Festival)\b/.test(name)
  || /^(Netflix|HBO|BBC|TF1|NBC|CBS|ITV|Televisión Española|Roc-A-Fella Records|The (Walt Disney|Jim Henson) Company|Percept Picture Company|The Cannon Group|SHOWBOX Co\., Ltd\.)$/.test(name);

// Two people under one name have no page of their own to go to.
const DUOS = { 'Coen brothers': ['Joel Coen', 'Ethan Coen'], 'the Wachowskis': ['Lana Wachowski', 'Lilly Wachowski'], 'Russo brothers': ['Anthony Russo', 'Joe Russo'], 'Sherman Brothers': ['Robert B. Sherman', 'Richard M. Sherman'],
  'The Hageman Brothers': ['Dan Hageman', 'Kevin Hageman'], 'Hughes brothers': ['Albert Hughes', 'Allen Hughes'], 'Safdie brothers': ['Josh Safdie', 'Benny Safdie'], 'Dardenne brothers': ['Jean-Pierre Dardenne', 'Luc Dardenne'],
  'Pang brothers': ['Oxide Pang Chun', 'Danny Pang Phat'], 'Thomas brothers': ['Jim Thomas', 'John Thomas'], 'The Duffer Brothers': ['Matt Duffer', 'Ross Duffer'] };
/** "Phil Lord and Christopher Miller" and "Paolo and Vittorio Taviani" are two people each. "Huey Lewis and the News" is a band. */
export function each(name) {
  if (DUOS[name]) return DUOS[name];
  const two = /^(\p{Lu}\S*(?: \S+)*) and (\p{Lu}\S* \S.*)$/u.exec(name || '');
  if (!two || /^(The|A) /.test(two[2])) return [name];
  if (two[1].includes(' ')) return [two[1], two[2]];
  return [`${two[1]} ${two[2].slice(two[2].indexOf(' ') + 1)}`, two[2]];
}
const wrong = (name) => isCompany(name) || each(name).length > 1;

/** Rebuild people and credits from the catalog. Enrichment fields of existing people are kept. */
export function buildPeople(db) {
  db.exec(PEOPLE_SCHEMA);
  // Names are divided by commas, so "George Tillman, Jr." would be two people.
  for (const jr of ['Jr.', 'Sr.']) db.prepare("UPDATE titles SET director = REPLACE(director, ', ' || ?1, ' ' || ?1) WHERE director LIKE '%, ' || ?1 || '%'").run(jr);
  const recast = db.prepare('UPDATE titles SET cast_json = ? WHERE id = ?');
  for (const { id, cast_json } of db.prepare("SELECT id, cast_json FROM titles WHERE type = 'movie' AND cast_json LIKE '%\"character\"%'").all()) {
    const tidy = JSON.stringify(JSON.parse(cast_json).map((c) => (c.character ? { ...c, character: characterName(c.character) } : c)));
    if (tidy !== cast_json) recast.run(tidy, id);
  }
  const recredit = db.prepare('UPDATE titles SET cast_json = ?, director = ?, extra = ? WHERE id = ?');
  for (const t of db.prepare('SELECT id, cast_json, director, extra FROM titles').all()) {
    const cast = JSON.parse(t.cast_json || '[]'), directors = (t.director || '').split(', '), extra = t.extra ? JSON.parse(t.extra) : {};
    if (![...cast, ...(extra.staff || [])].some((p) => wrong(p.name)) && !directors.some(wrong)) continue;
    const people = (list) => list.flatMap((p) => (isCompany(p.name) ? [] : each(p.name).map((name) => ({ ...p, name }))))
      .filter((p, i, all) => all.findIndex((o) => o.name === p.name && o.role === p.role && o.character === p.character) === i);
    if (extra.staff) extra.staff = people(extra.staff);
    recredit.run(JSON.stringify(people(cast)), [...new Set(directors.filter((d) => !isCompany(d)).flatMap(each))].join(', '), t.extra ? JSON.stringify(extra) : t.extra, t.id);
  }

  const people = new Map(); // id -> { name, score, credits, roles: Map, photo }
  const credits = [];
  const add = (who, name, titleId, role, character, ord, popularity, photo) => {
    name = (name || '').trim();
    if (!name || name.length > 80) return;
    const id = personId(name, who);
    if (id === 'person:') return;
    const p = people.get(id) || { name, score: 0, credits: 0, roles: new Map(), photo: '' };
    // Leads of popular titles count most; a long tail of small parts still adds up.
    p.score += popularity * (role === 'Actor' || role === 'Voice' ? 1 / (1 + ord * 0.35) : 0.9);
    p.credits++;
    const g = groupOf(role);
    p.roles.set(g, (p.roles.get(g) || 0) + 1);
    if (photo && !p.photo) p.photo = photo;
    people.set(id, p);
    credits.push([id, titleId, role, character || null, ord]);
  };

  for (const t of db.prepare('SELECT id, type, popularity, cast_json, director, extra FROM titles').iterate()) {
    const cast = JSON.parse(t.cast_json || '[]');
    const extra = t.extra ? JSON.parse(t.extra) : {}, { who } = extra;
    cast.forEach((c, i) => add(who, c.name, t.id, c.voice ? 'Voice' : 'Actor', c.character, i, t.popularity, c.photo));
    for (const name of (t.director || '').split(', ')) add(who, name, t.id, t.type === 'tv' ? 'Creator' : 'Director', null, 0, t.popularity);
    (extra.staff || []).forEach((s, i) => add(who, s.name, t.id, s.role, null, i, t.popularity * 0.6));
  }

  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM credits');
    const ins = db.prepare('INSERT OR IGNORE INTO credits (person_id, title_id, role, character, ord) VALUES (?, ?, ?, ?, ?)');
    for (const c of credits) ins.run(...c);
    const up = db.prepare(`INSERT INTO people (id, name, department, score, credits, photo) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, department = excluded.department, score = excluded.score,
        credits = excluded.credits, photo = COALESCE(people.photo, excluded.photo)`);
    for (const [id, p] of people) {
      const department = departmentOf([...p.roles]);
      up.run(id, p.name, department, Math.round(p.score * 10) / 10, p.credits, p.photo || null);
    }
    // People no longer credited anywhere.
    db.exec('DELETE FROM people WHERE id NOT IN (SELECT DISTINCT person_id FROM credits)');
    db.exec('DELETE FROM people_fts');
    const fts = db.prepare('INSERT INTO people_fts (id, name) VALUES (?, ?)');
    for (const r of db.prepare('SELECT id, name FROM people').iterate()) fts.run(r.id, r.name);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { people: people.size, credits: credits.length };
}

// ---------- queries for the API ----------

export function personCard(r) {
  return { id: r.id, name: r.name, department: r.department || '', photo: r.photo || '', credits: r.credits, born: r.born || '', died: r.died || '' };
}

export function popularPeople(db, { department = '', page = 1, size = 30 } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const where = department ? 'WHERE department = ?' : '';
  const params = department ? [department] : [];
  const total = db.prepare(`SELECT COUNT(*) AS n FROM people ${where}`).get(...params).n;
  const rows = db.prepare(`SELECT * FROM people ${where} ORDER BY score DESC LIMIT ? OFFSET ?`).all(...params, size, (p - 1) * size);
  return { items: rows.map(personCard), page: p, totalPages: Math.max(1, Math.ceil(total / size)), total };
}

const MOVED = JSON.parse(readFileSync(new URL('../web/api/moved-people.json', import.meta.url), 'utf8'));
/** Everything for a person page; titles come back through toMedia so cards render as usual. */
export function personDetail(db, id, toMedia) {
  const p = db.prepare('SELECT * FROM people WHERE id = ?').get(id);
  if (!p) { // someone whose name is spelled another way now, so old links and people followed keep working
    const to = MOVED[id.slice(7)];
    return to ? personDetail(db, `person:${to}`, toMedia) : null;
  }
  const rows = db.prepare(`SELECT c.role, c.character, c.ord, t.* FROM credits c JOIN titles t ON t.id = c.title_id
    WHERE c.person_id = ? ORDER BY t.date DESC`).all(id);
  const credits = rows.map((r) => ({ role: r.role, group: groupOf(r.role), character: r.character || '', billing: r.ord, media: toMedia(r) }));

  // Known for: their most popular titles, favouring leading roles.
  const seen = new Set();
  const knownFor = [...credits]
    .sort((a, b) => (b.media.popularity ?? 0) * (/Acting|Voice/.test(b.group) ? 1 / (1 + b.billing * 0.25) : 1) - (a.media.popularity ?? 0) * (/Acting|Voice/.test(a.group) ? 1 / (1 + a.billing * 0.25) : 1))
    .filter((c) => !seen.has(c.media.id) && seen.add(c.media.id)).slice(0, 8).map((c) => c.media);

  // Frequent collaborators: people sharing the most titles.
  const collaborators = db.prepare(`SELECT p.*, COUNT(DISTINCT c2.title_id) AS shared FROM credits c1
    JOIN credits c2 ON c2.title_id = c1.title_id AND c2.person_id != c1.person_id
    JOIN people p ON p.id = c2.person_id
    WHERE c1.person_id = ? GROUP BY p.id HAVING shared >= 2 ORDER BY shared DESC, p.score DESC LIMIT 12`).all(id)
    .map((r) => ({ ...personCard(r), shared: r.shared }));

  const genres = {};
  for (const c of credits) for (const g of c.media.genres || []) genres[g] = (genres[g] || 0) + 1;
  const years = credits.map((c) => c.media.year).filter(Boolean);

  return {
    ...personCard(p),
    score: p.score, qid: p.qid || '', description: p.description || '', bio: p.bio || '', birthplace: p.birthplace || '',
    occupations: p.occupations ? JSON.parse(p.occupations) : [], photoCredit: p.photo_credit || '',
    links: {
      wikipedia: p.enwiki ? `https://en.wikipedia.org/wiki/${encodeURIComponent(p.enwiki.replace(/ /g, '_'))}` : '',
      wikidata: p.qid ? `https://www.wikidata.org/wiki/${p.qid}` : '',
    },
    stats: {
      titles: new Set(credits.map((c) => c.media.id)).size,
      movies: new Set(credits.filter((c) => c.media.type === 'movie').map((c) => c.media.id)).size,
      shows: new Set(credits.filter((c) => c.media.type === 'tv').map((c) => c.media.id)).size,
      firstYear: years.length ? Math.min(...years) : null,
      lastYear: years.length ? Math.max(...years) : null,
      genres: Object.entries(genres).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, count]) => ({ name, count })),
    },
    knownFor, credits, collaborators,
  };
}
