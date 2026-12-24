// "More like this": what two titles share, where a rare kind of film says more than a common one. Two space films are
// alike, two dramas may not be. Kinds the other one has on top count against it.
// The PHP server has the same rules in web/api/lib.php (similar_*): change both.
export const WEIGHT = { Drama: 3, Comedy: 6, Thriller: 6, Romance: 7, Action: 7, Crime: 8, History: 8, Adventure: 8, Music: 9, Family: 9, Fantasy: 10, Mystery: 10, Horror: 12,
  War: 12, 'Science Fiction': 13, Animation: 14, Western: 14, Reality: 14, 'Talk Show': 14, News: 14, 'Game Show': 16, Documentary: 16 };
export const TONGUE = 16; // both in Korean, say. English is most of the catalog, so it isn't a language here
export const GROWN = 14; // a family film's likes are for families, too
export const weight = (kind) => WEIGHT[kind] || 10;

const list = (v) => (Array.isArray(v) ? v : JSON.parse(v || '[]'));
/** What the comparison needs of a title: a row of the catalog, or one of the bundled titles. tongue: the language it's in, unless that's English. */
export const traits = (t, tongue = '') => ({
  tongue,
  kinds: new Set([...list(t.genres), ...list(t.subgenres)]),
  directors: (t.director || '').split(', ').filter((d) => d.length > 2),
  leads: list(t.cast ?? t.cast_json).slice(0, 5).map((c) => c.name),
  year: t.year, popularity: t.popularity || 0, rating: t.rating || 0,
});

export function likeness(a, b) {
  let s = b.popularity * 0.6;
  for (const k of b.kinds) s += a.kinds.has(k) ? weight(k) : -0.4 * weight(k);
  const cast = b.leads.filter((n) => a.leads.includes(n)).length;
  // Elf doesn't lead to Bad Santa, but Harry Potter does to the later ones.
  if (a.kinds.has('Family') && !b.kinds.has('Family') && !b.kinds.has('Animation') && cast < 2) s -= GROWN;
  if (b.directors.some((d) => a.directors.includes(d))) s += 15;
  if (a.tongue && a.tongue === b.tongue) s += TONGUE;
  s += 2 * cast;
  if (a.rating) s -= b.rating ? Math.min(8, Math.abs(a.rating - b.rating) * 0.2) : 5; // critics liked them about as much
  return a.year && b.year ? s - Math.min(10, Math.abs(a.year - b.year) / 3) : s;
}
