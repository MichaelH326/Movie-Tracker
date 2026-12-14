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

/**
 * Re-derive genres from the stored raw source labels (no network). Also uses the one-line description and
 * the first sentence of the summary, because Wikidata often marks animation and documentaries through the
 * film's type ("animated feature film") rather than its genre.
 */
export function refineGenres(db) {
  const rows = db.prepare("SELECT id, genres_raw, description, overview FROM titles WHERE type = 'movie' AND genres_raw IS NOT NULL").all();
  const upd = db.prepare('UPDATE titles SET genres = ? WHERE id = ?');
  const del = db.prepare('DELETE FROM title_genres WHERE title_id = ?');
  const ins = db.prepare('INSERT OR IGNORE INTO title_genres (title_id, genre) VALUES (?, ?)');
  db.exec('BEGIN');
  for (const r of rows) {
    const raw = JSON.parse(r.genres_raw || '[]');
    const lead = `${r.description || ''} ${(r.overview || '').split('. ')[0]}`;
    if (/\banimated\b|\banimation\b/i.test(lead)) raw.unshift('animated film');
    if (/\bdocumentary\b/i.test(lead)) raw.unshift('documentary film');
    const genres = normalizeGenres(raw);
    upd.run(JSON.stringify(genres), r.id);
    del.run(r.id);
    for (const g of genres) ins.run(r.id, g);
  }
  db.exec('COMMIT');
  return rows.length;
}
