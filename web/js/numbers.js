// Numbers in film names, the ways people type them: "godfather 2" for Part II, "harry potter 3" for one without a number
// at all, "oceans 11" for Ocean's Eleven.
import { norm } from './match.js';

const WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen'];
const ROMAN = ['', '', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
const valueOf = (w) => (/^\d{1,2}$/.test(w) ? Number(w) : Math.max(0, WORDS.indexOf(w), ROMAN.indexOf(w)));

/** A series' name down to the words that tell it apart: "the fast & furious" and "fast furious" are the same. */
export const bare = (text) => norm(text).split(' ').filter((w) => !['the', 'a', 'and', 'part', 'chapter', 'episode', 'volume', 'vol', 'movie', 'film'].includes(w)).join(' ');

// What people call them for short. Only ones that are hard to take for anything else.
const SHORT = {
  lotr: 'the lord of the rings', hp: 'harry potter', potc: 'pirates of the caribbean', mcu: 'marvel cinematic universe', marvel: 'marvel cinematic universe', dceu: 'dc extended universe', '007': 'james bond', bond: 'james bond',
  se7en: 'seven', hsm: 'high school musical', tdk: 'the dark knight', esb: 'the empire strikes back', t2: 'terminator 2', eeaao: 'everything everywhere all at once', got: 'game of thrones', hotd: 'house of the dragon',
  himym: 'how i met your mother', tbbt: 'the big bang theory', twd: 'the walking dead', snl: 'saturday night live', bcs: 'better call saul', b99: 'brooklyn nine nine', ahs: 'american horror story', atla: 'avatar the last airbender', aot: 'attack on titan',
  tng: 'star trek the next generation', ds9: 'star trek deep space nine', satc: 'sex and the city', btvs: 'buffy the vampire slayer', oitnb: 'orange is the new black', pll: 'pretty little liars', tvd: 'the vampire diaries', dbz: 'dragon ball z', iasip: "it's always sunny in philadelphia",
  rdj: 'robert downey jr', jlo: 'jennifer lopez', scarjo: 'scarlett johansson', srk: 'shah rukh khan', pta: 'paul thomas anderson',
  gbbo: 'the great british bake off', ofmd: 'our flag means death', bsg: 'battlestar galactica',
};
// Each of them has a page of their own, found by their surname.
const FAMILY = /^(?:the )?(coen|russo|wachowski|duffer|safdie|dardenne|taviani|farrelly|spierig|philippou|hughes|maysles|quay|hageman|sherman)s? ?(?:brothers|bros|sisters|siblings)?$/;
/** "himym", "lotr 2", "the coen brothers": written out, or ''. */
export function writtenOut(q) {
  const family = FAMILY.exec(norm(q))?.[1];
  if (family && family !== norm(q)) return family;
  const words = norm(q).split(' '), long = Object.hasOwn(SHORT, words[0]) && SHORT[words[0]];
  return long && (words.length === 1 || (words.length === 2 && valueOf(words[1]))) ? [long, ...words.slice(1)].join(' ') : '';
}

/** { name, n } for words that end in a number from 1 to 30, or null. */
export function numbered(q) {
  const words = norm(q).split(' '), n = valueOf(words.at(-1)), name = bare(words.slice(0, -1).join(' '));
  return n > 0 && n <= 30 && name ? { name, n } : null;
}

/** Whether a title has that number in it, after its first word. */
export const saysNumber = (title, n) => norm(title).split(' ').slice(1).some((w) => valueOf(w) === n);

/** From a series in the order it came out: the best known film with n in its title ("Episode V", "Part Two"), or else the nth.
 *  With the series' name, only titles that share a word with it count: "x-men 2" is X2, not Deadpool 2. */
export function pickNumber(films, n, name = '') {
  const theirs = name.split(' ').filter(Boolean);
  const named = films.filter((m) => saysNumber(m.title, n) && (!theirs.length || norm(m.title).split(' ').some((w) => theirs.includes(w))));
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
