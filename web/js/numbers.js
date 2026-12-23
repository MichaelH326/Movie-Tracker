// Numbers in film names, the ways people type them: "godfather 2" for Part II, "harry potter 3" for one without a number
// at all, "oceans 11" for Ocean's Eleven.
import { norm } from './match.js';

const WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen'];
const ROMAN = ['', '', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
const valueOf = (w) => (/^\d{1,2}$/.test(w) ? Number(w) : Math.max(0, WORDS.indexOf(w), ROMAN.indexOf(w)));

/** A series' name down to the words that tell it apart: "the fast & furious" and "fast furious" are the same. */
export const bare = (text) => norm(text).split(' ').filter((w) => !['the', 'a', 'and', 'part', 'chapter', 'episode', 'volume', 'vol', 'movie', 'film'].includes(w)).join(' ');

/** { name, n } for words that end in a number from 1 to 30, or null. */
export function numbered(q) {
  const words = norm(q).split(' '), n = valueOf(words.at(-1)), name = bare(words.slice(0, -1).join(' '));
  return n > 0 && n <= 30 && name ? { name, n } : null;
}

/** Whether a title has that number in it, after its first word. */
export const saysNumber = (title, n) => norm(title).split(' ').slice(1).some((w) => valueOf(w) === n);

/** From a series in the order it came out: the best known film with n in its title ("Episode V", "Part Two"), or else the nth. */
export function pickNumber(films, n) {
  const named = films.filter((m) => saysNumber(m.title, n));
  return named.sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0] || films[n - 1] || null;
}

/** The same search in other words, or '': a number written out or in digits, or without "movies" at the end. */
export function otherWording(q) {
  const words = norm(q).split(' ');
  if (words.length > 1 && /^(movies?|films?)$/.test(words.at(-1))) return words.slice(0, -1).join(' ');
  let changed = false;
  const other = words.map((w) => {
    const to = /^\d{1,2}$/.test(w) ? WORDS[Number(w)] : WORDS.indexOf(w) > 0 ? String(WORDS.indexOf(w)) : '';
    if (to) changed = true;
    return to || w;
  });
  return changed ? other.join(' ') : '';
}
