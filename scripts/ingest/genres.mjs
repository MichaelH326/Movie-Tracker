// Map fine-grained source genres ("neo-noir", "heist film", "Science-Fiction") to one small,
// consistent set used for browsing and stats.
export const GENRES = [
  'Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy',
  'History', 'Horror', 'Music', 'Mystery', 'Romance', 'Science Fiction', 'Thriller', 'War', 'Western',
];

const RULES = [
  [/science.?fiction|sci-?fi|cyberpunk|space opera|dystop|post-apocalyp|time travel/i, 'Science Fiction'],
  [/action|martial arts|superhero|disaster|spy|wuxia|kung fu|swashbuckler/i, 'Action'],
  [/adventure|swashbuckler|travel/i, 'Adventure'],
  [/anim|anime|cartoon/i, 'Animation'],
  [/comed|parody|satir|slapstick|sitcom|mockumentary/i, 'Comedy'],
  [/crime|gangster|heist|noir|mafia|police|detective|legal|caper/i, 'Crime'],
  [/documentar|docuseries|nature/i, 'Documentary'],
  [/drama|melodrama|tragedy|medical/i, 'Drama'],
  [/family|children/i, 'Family'],
  [/fantasy|fairy|sword and sorcery|supernatural/i, 'Fantasy'],
  [/histor|biograph|biopic|period piece|period drama|costume drama/i, 'History'],
  [/horror|slasher|zombie|vampire|monster|splatter|werewolf/i, 'Horror'],
  [/music/i, 'Music'],
  [/myster|whodunit/i, 'Mystery'],
  [/roman/i, 'Romance'],
  [/thriller|suspense|psychological|espionage/i, 'Thriller'],
  [/\bwar\b|military|anti-war/i, 'War'],
  [/western/i, 'Western'],
];

// Most distinctive first: when a title has many genres, keep the ones that say the most about it.
const PRIORITY = ['Animation', 'Documentary', 'Science Fiction', 'Horror', 'Western', 'War', 'Fantasy', 'Music',
  'Crime', 'Mystery', 'Thriller', 'Romance', 'Comedy', 'Action', 'Adventure', 'Family', 'History', 'Drama'];

export function normalizeGenres(labels, max = 4) {
  const hits = new Map();
  for (const l of labels) for (const [re, g] of RULES) if (re.test(l)) hits.set(g, (hits.get(g) || 0) + 1);
  return [...hits.keys()]
    .sort((a, b) => hits.get(b) - hits.get(a) || PRIORITY.indexOf(a) - PRIORITY.indexOf(b))
    .slice(0, max);
}

// TVmaze says what sort of show it is apart from its genres, so The Simpsons is only "Comedy, Family" there, and The Great
// British Bake Off nothing at all.
const SHOW_KINDS = { Animation: 'Animation', Documentary: 'Documentary', Reality: 'Reality', 'Game Show': 'Game Show', 'Panel Show': 'Game Show', 'Talk Show': 'Talk Show', News: 'News' };
export const SHOW_GENRES = [...new Set(Object.values(SHOW_KINDS))].filter((g) => !GENRES.includes(g));
export const showGenres = (genres, subtype) => [...new Set([SHOW_KINDS[subtype], ...genres].filter(Boolean))].slice(0, 5);

/** The same for the shows a database already has. */
export function refineShows(db) {
  const upd = db.prepare('UPDATE titles SET genres = ? WHERE id = ?'), ins = db.prepare('INSERT OR IGNORE INTO title_genres (title_id, genre) VALUES (?, ?)');
  let n = 0;
  db.exec('BEGIN');
  for (const r of db.prepare("SELECT id, genres, subtype FROM titles WHERE type = 'tv' AND subtype IS NOT NULL").all()) {
    const genres = JSON.stringify(showGenres(JSON.parse(r.genres || '[]'), r.subtype));
    if (genres === r.genres) continue;
    upd.run(genres, r.id); n++;
    for (const g of JSON.parse(genres)) ins.run(r.id, g);
  }
  db.exec('COMMIT');
  return n;
}

/** What a summary's first sentence calls the film: "is a 1979 science fiction horror film directed by" → the two genres, in that order. */
export function leadGenres(overview = '') {
  const [, words = ''] = (overview || '').slice(0, 700).match(/\b(?:is|was) (?:an? |the )?(?=\d{4}|[A-Za-z])(.{0,220}?)(?=\b(?:films?|movie|directed|written|co-|produced|based|starring|about|that|which|who|from|by)\b|[.;]|$)/i) || [];
  // "Psychological" says thriller only as a source's label: American Beauty is a "psychological drama".
  const text = words.replace(/psychological/gi, '').replace(/\bperiod\b/gi, 'period piece');
  return RULES.map(([re, g]) => [text.search(re), g]).filter(([at]) => at >= 0).sort((x, y) => x[0] - y[0]).map(([, g]) => g);
}

// Wikidata lists every genre anyone ever gave a film: Monsters, Inc. as horror, Terminator 2 as comedy. Next to what the
// summary calls a film, only
// the ones that rarely mislead are added, or that go with it.
const MILD = new Set(['Drama', 'Adventure', 'Family', 'Fantasy', 'Romance', 'Mystery', 'History', 'Science Fiction', 'Thriller']);
const BESIDE = { Action: ['Science Fiction', 'Adventure'], War: ['History', 'Drama', 'Romance'], Crime: ['Drama', 'Thriller', 'Action'], Comedy: ['Science Fiction', 'Adventure'] };
export function genresOf(lead, listed) {
  if (!lead.length) return listed.slice(0, 4);
  const more = listed.filter((g) => !lead.includes(g) && (MILD.has(g) || (lead.length === 1 || g !== 'Comedy') && BESIDE[g]?.includes(lead[0]))).slice(0, Math.max(0, 3 - lead.length));
  const family = listed.includes('Family') ? ['Family'] : [];
  return [...new Set([...lead.slice(0, 4), ...more, ...family])].slice(0, 5);
}

/**
 * Settle films' genres (no network): what their summaries call them, then the source's labels. Also uses the one-line
 * description, because Wikidata often marks animation and documentaries through the film's type ("animated feature film")
 * rather than its genre. A database made from the export has no labels; there the genres it has stand in for them.
 */
export function refineGenres(db) {
  const rows = db.prepare("SELECT id, genres, genres_raw, description, overview FROM titles WHERE type = 'movie'").all();
  const upd = db.prepare('UPDATE titles SET genres = ? WHERE id = ?');
  const del = db.prepare(`DELETE FROM title_genres WHERE title_id = ? AND genre IN (${GENRES.map(() => '?').join(',')})`);
  const ins = db.prepare('INSERT OR IGNORE INTO title_genres (title_id, genre) VALUES (?, ?)');
  db.exec('BEGIN');
  for (const r of rows) {
    const about = `${r.description || ''} ${(r.overview || '').split('. ')[0]}`;
    const kinds = [/\banimated\b|\banimation\b/i.test(about) && 'animated film', /\bdocumentary\b/i.test(about) && 'documentary film'].filter(Boolean);
    const listed = r.genres_raw ? normalizeGenres([...kinds, ...JSON.parse(r.genres_raw)]) : [...new Set([...normalizeGenres(kinds), ...JSON.parse(r.genres || '[]')])];
    const lead = leadGenres(r.overview);
    const genres = genresOf(lead.length ? [...new Set([...normalizeGenres(kinds), ...lead])] : lead, listed);
    upd.run(JSON.stringify(genres), r.id);
    del.run(r.id, ...GENRES);
    for (const g of genres) ins.run(r.id, g);
  }
  db.exec('COMMIT');
  return rows.length;
}

// ---------- subgenres ----------
// A second, finer layer for browsing (AniList-style): curated from the source labels (Wikidata film genres, TVmaze
// show genres). Broad genres above stay the small set shown on cards; subgenres sit beside them in title_genres so
// browsing by either works the same everywhere, and in titles.subgenres for title pages.
export const SUBGENRES = [
  ['Anime', /\banime\b/i],
  ['Superhero', /superhero/i],
  ['Martial Arts', /martial arts|kung fu|wuxia|ninja|samurai|girls with guns/i],
  ['Heist', /heist|caper/i],
  ['Noir', /\bnoir\b|giallo/i],
  ['Spy', /\bspy\b|espionage/i],
  ['Biopic', /biograph|biopic/i],
  ['Musical', /musical/i],
  ['Sports', /\bsports?\b|boxing|football|baseball|basketball|hockey|wrestling/i],
  ['Coming-of-Age', /coming-of-age/i],
  ['Teen', /\bteen\b/i],
  ['Romantic Comedy', /romantic comedy|screwball/i],
  ['Black Comedy', /black comedy|dark comedy|tragicomedy/i],
  ['Satire & Parody', /satir|parody|mockumentary|spoof/i],
  ['Buddy', /\bbuddy\b/i],
  ['Psychological', /psychological/i],
  ['Political', /political|propaganda/i],
  ['Legal', /\btrial film\b|\blegal\b/i],
  ['Medical', /\bmedical\b/i],
  ['Slasher', /slasher|splatter/i],
  ['Supernatural', /supernatural|\bghost|occult|satanic|haunt/i],
  ['Zombie', /zombie/i],
  ['Vampire', /vampire/i],
  ['Monster', /monster|kaiju|creature|werewolf|natural horror/i],
  ['Found Footage', /found footage/i],
  ['Dystopian', /dystop|apocalyp/i],
  ['Cyberpunk', /cyberpunk|biopunk/i],
  ['Space', /space opera|alien invasion|\bspace\b/i],
  ['Time Travel', /time.?travel/i],
  ['Disaster', /disaster/i],
  ['Survival', /survival/i],
  ['Epic', /\bepic\b|sword-and-sandal/i],
  ['Period Piece', /period (drama|piece)|costume drama|historical drama|medieval/i],
  ['Fairy Tale', /fairy tale|sword and sorcery|dark fantasy/i],
  ['Pirates', /pirate|swashbuckler/i],
  ['Prison', /prison/i],
  ['Road Movie', /road movie/i],
  ['Christmas', /christmas/i],
  ['Silent', /silent film/i],
  ['LGBTQ+', /LGBT/i],
  ['Food', /^food$/i],
  ['Nature', /^nature$/i],
  ['Travel', /^travel$/i],
  ['Kids', /^children$/i], // TVmaze's; its "Family" is about families: Succession, Shameless
];
export const SUBGENRE_NAMES = SUBGENRES.map(([name]) => name);

export function subgenresOf(labels, max = 6) {
  const out = [];
  for (const [name, re] of SUBGENRES) if (labels.some((l) => re.test(l))) out.push(name);
  return out.slice(0, max);
}

// A few labels are given too freely, so the film's genres or its summary have to agree.
const NEEDS = { 'Black Comedy': ['Comedy'], 'Romantic Comedy': ['Comedy', 'Romance'], 'Satire & Parody': ['Comedy'], Musical: ['Music'], Slasher: ['Horror', 'Thriller'], Noir: ['Crime', 'Thriller', 'Mystery', 'Drama'] };
const SAID = { Superhero: /superhero|supervillain|comics?\b|marvel|\bdc\b/i, 'Martial Arts': /martial|kung|karate|judo|samurai|ninja|wuxia|sword|swords|fighter|assassin/i };
// "LGBTQ-related" on Wikidata covers any film with a gay character in it, or a joke about one, and The Silence of the Lambs
// for its murderer. These well-known ones aren't what someone looking through that genre is after.
const ASIDE = new Set([
  5890, 72450, 128924, 130142, 133654, 135156, 137584, 163038, 217685, 221594, 244975, 257630, 274748, 277457, 313874, 315732, 334179, 340138, 426517, 464252, 469839, 474093, 483852, 509799, 537762, 552036,
  572903, 577581, 591556, 605453, 607910, 631103, 651060, 656118, 678306, 679023, 740020, 749688, 753899, 754745, 814778, 830295, 836622, 843612, 883773, 908473, 931165, 933798, 979196, 980308, 1075918,
  1111228, 1129534, 1132535, 1141912, 1165050, 1166161, 1193347, 1212768, 1421593, 1423849, 1473878, 1505923, 4752758, 7765993, 13423790, 14369911, 15929448, 16619265, 17030810, 18149188, 18811608, 19614711,
  20899742, 21450480, 25431158, 27480769, 39075006, 42726338, 43184957, 104409060, 111684978,
].map((n) => `movie:Q${n}`));
const fits = (r) => {
  const genres = JSON.parse(r.genres || '[]');
  return (s) => !(s === 'LGBTQ+' && ASIDE.has(r.id)) && (NEEDS[s] || []).every((g, i, all) => (s === 'Romantic Comedy' ? genres.includes(g) : i > 0 || all.some((x) => genres.includes(x))))
    && (!SAID[s] || !r.overview || r.type !== 'movie' || SAID[s].test(r.overview));
};

/** Wikidata calls few films anime outright: Totoro is an "animated film" in Japanese. */
export const isAnime = (r) => /"Animation"/.test(r.genres || '')
  && (JSON.parse(r.extra || '{}').languages?.[0] === 'Japanese' || /\banime\b|\bJapanese (\w+ )*animated\b/i.test((r.overview || '').slice(0, 200)));

// The language a film or show is mostly in, for "Korean films". English is most of the catalog, so it's left out.
// They're rows in title_genres like the others, but aren't among a title's own genres.
export const LANGUAGES = ['Hindi', 'French', 'Japanese', 'Russian', 'Italian', 'Spanish', 'German', 'Korean', 'Chinese', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali',
  'Swedish', 'Polish', 'Danish', 'Norwegian', 'Finnish', 'Icelandic', 'Dutch', 'Portuguese', 'Persian', 'Arabic', 'Hebrew',
  'Turkish', 'Greek', 'Thai', 'Indonesian', 'Czech', 'Hungarian', 'Romanian', 'Serbian', 'Ukrainian'];
const SPELLED = { Mandarin: 'Chinese', Cantonese: 'Chinese', 'Standard Chinese': 'Chinese', Putonghua: 'Chinese', 'Yue Chinese': 'Chinese', 'Standard Taiwanese Mandarin': 'Chinese',
  'Modern Greek': 'Greek', Bangla: 'Bengali', 'Brazilian Portuguese': 'Portuguese', Farsi: 'Persian' };
export function languageOf(r) {
  const { languages = [], countries = [] } = JSON.parse(r.extra || '{}');
  if (languages.includes('English') && countries.some((c) => /^(United|Australia)/.test(c))) return null; // Ratatouille lists French first, The Godfather Italian
  const all = (languages.length ? languages : [r.language]).map((l) => SPELLED[l] || l).filter((l) => LANGUAGES.includes(l));
  // They're in no order, so what its article calls it comes first: "Irréversible is a 2002 French art thriller film".
  const said = / (?:is|was) an? ([^.]{0,80})/.exec(r.overview || '')?.[1] || '';
  return all.find((l) => said.includes(l)) || all[0] || null;
}

/** Store subgenres for every title (titles.subgenres and title_genres). Run after refineGenres. Without labels, those it has are kept if they fit. */
export function deriveSubgenres(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(titles)').all().map((c) => c.name));
  if (!cols.has('subgenres')) db.exec('ALTER TABLE titles ADD COLUMN subgenres TEXT');
  const upd = db.prepare('UPDATE titles SET subgenres = ? WHERE id = ?');
  const ins = db.prepare('INSERT OR IGNORE INTO title_genres (title_id, genre) VALUES (?, ?)');
  const ours = [...SUBGENRE_NAMES, ...LANGUAGES];
  const clear = db.prepare(`DELETE FROM title_genres WHERE genre IN (${ours.map(() => '?').join(',')})`);
  let tagged = 0;
  db.exec('BEGIN');
  clear.run(...ours);
  for (const r of db.prepare('SELECT id, type, genres, genres_raw, overview, subgenres, extra, subtype, language FROM titles').all()) {
    const all = r.genres_raw ? subgenresOf(JSON.parse(r.genres_raw)) : JSON.parse(r.subgenres || '[]');
    const subs = r.type === 'movie' ? all.filter(fits(r)) : all;
    if (isAnime(r) && !subs.includes('Anime')) subs.unshift('Anime');
    if (r.subtype === 'Sports' && !subs.includes('Sports')) subs.unshift('Sports');
    upd.run(subs.length ? JSON.stringify(subs) : null, r.id);
    for (const s of subs) ins.run(r.id, s);
    const spoken = languageOf(r);
    if (spoken) ins.run(r.id, spoken);
    if (subs.length) tagged++;
  }
  db.exec('COMMIT');
  return tagged;
}
