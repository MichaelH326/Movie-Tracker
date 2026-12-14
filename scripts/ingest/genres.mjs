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
  [/histor|biograph|biopic|period|epic|costume/i, 'History'],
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
