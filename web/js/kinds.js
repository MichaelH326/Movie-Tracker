// Searches for a kind of film instead of a name: "horror movies", "90s comedies", "best films of 1994", "sci-fi".
import { norm } from './match.js';

// Genres by the names people type. The rest are typed as they're called.
const ALSO = {
  scifi: 'Science Fiction', 'sci fi': 'Science Fiction', scary: 'Horror', funny: 'Comedy', comedies: 'Comedy', romcom: 'Romantic Comedy', 'rom com': 'Romantic Comedy', romcoms: 'Romantic Comedy', 'rom coms': 'Romantic Comedy',
  'romantic comedies': 'Romantic Comedy', romantic: 'Romance', love: 'Romance', animated: 'Animation', cartoon: 'Animation', cartoons: 'Animation', kids: 'Family', children: 'Family', childrens: 'Family',
  xmas: 'Christmas', holiday: 'Christmas', superheroes: 'Superhero', musicals: 'Musical', documentaries: 'Documentary', docs: 'Documentary', mysteries: 'Mystery', historical: 'History', biography: 'Biopic', biographical: 'Biopic',
  'reality tv': 'Reality', quiz: 'Game Show', detective: 'Mystery', gangster: 'Crime', mafia: 'Crime', cowboy: 'Western', gay: 'LGBTQ+', lgbt: 'LGBTQ+', lgbtq: 'LGBTQ+', queer: 'LGBTQ+', sport: 'Sports', dramas: 'Drama', spies: 'Spy', suspense: 'Thriller', parody: 'Satire & Parody', satire: 'Satire & Parody',
};
const SPOKEN = { bollywood: 'Hindi', indian: 'Hindi', kdrama: 'Korean', kdramas: 'Korean', 'k drama': 'Korean', 'k dramas': 'Korean', mandarin: 'Chinese', cantonese: 'Chinese', iranian: 'Persian', brazilian: 'Portuguese', kollywood: 'Tamil', tollywood: 'Telugu' };
const FILMS = /^(movies?|films?|flicks?)$/, SHOWS = /^(shows?|series|tv|television|sitcoms?)$/, SMALL = /^(the|a|of|for|from|in|with|to|watch|all|time|good|great|some)$/, BEST = /^(best|top|greatest|rated|classic|classics)$/, NEW = /^(new|newest|latest|recent)$/;

// "Movies with Tom Hanks", "directed by Spielberg", "nolan's films" and "films like Inception".
const BY = /^(?:(?:the )?(?:movies|films|(?:tv )?(?:shows|series)|anything) (?:with|by|starring|directed by|written by)|starring|directed by|director) (.+)$/i;
const LIKE = /^(?:(?:movies|films|(?:tv )?(?:shows|series)|something|anything) (?:like|similar to)|similar to|more like) (.+)$/i;
const ABOUT = /^(?:the )?(?:(?:best|good|great|top) )?(?:movies|films|(?:tv )?(?:shows|series)|something|anything) (?:about|set in|set on|set during) (.+)$/i;
const OPINION = /^(?:all|any|bad|better|big|boring|cheap|cool|cult|epic|feel good|foreign|free|fun|happy|hit|indie|interesting|long|must see|my|nice|old|older|other|popular|random|sad|short|similar|trending|underrated|upcoming|weird|worst)\b/i;
const ABOUT_KIND = /^(?:the )?((?:\S+ ){0,2}(?:movies|films|shows|series|documentaries|docs|comedies|musicals|dramas|thrillers|mysteries|cartoons|anime|westerns)) (?:about|set in|set on|set during) (.+)$/i;
/** "Films about dinosaurs" and "dinosaur movies" say what the story is about: { topic, told, of }. told: only the first can't be a name.
 *  of: the kind of film they should be, as in "documentaries about space". */
export function topicOf(q) {
  const text = q.trim().replace(/\s+/g, ' '), plain = ABOUT.exec(text)?.[1], [, of = '', about = ''] = (!plain && ABOUT_KIND.exec(text)) || [], told = plain || about, topic = (told || /^(\S+(?: \S+)?) (?:movies|films)$/i.exec(text)?.[1] || '').replace(/^(?:a|an|the) /i, '');
  return norm(topic).length > 2 && (told || !OPINION.test(topic)) ? { topic, told: Boolean(told), ...(of && { of }) } : null;
}

// Words for the same thing, as descriptions put it.
const SAME = { ww2: ['World War II'], wwii: ['World War II'], ww1: ['World War I'], wwi: ['World War I'], 'world war 2': ['World War II'], 'world war 1': ['World War I'], ai: ['artificial intelligence'],
  boxing: ['boxer'], football: ['quarterback', 'footballer'], cooking: ['chef'], nyc: ['New York City'], la: ['Los Angeles'], robot: ['android'], alien: ['extraterrestrial'], robbery: ['heist'] };
// A "living space" isn't in space.
const ONLY = { space: 'outer space,astronaut,astronauts,cosmonaut,spacecraft,spaceship,space station,space exploration,spaceflight,space telescope,moon landing,NASA' }; // twelve at most
/** How a description may say it: "witches" is there as "witch", too. Separated by commas, for the catalog. */
export function wordsFor(topic) {
  const one = topic.toLowerCase().replace(/[^\p{L}\p{N} '’-]/gu, '').trim(), single = one.replace(/ies$/, 'y').replace(/(ch|sh|x|ss)es$/, '$1').replace(/([^sui])s$/, '$1');
  if (ONLY[one]) return ONLY[one];
  const many = /(ch|sh|x|ss)$/.test(single) ? `${single}es` : /[^aeiou]y$/.test(single) ? `${single.slice(0, -1)}ies` : `${single}s`;
  const words = SAME[one] || SAME[single] || [];
  return [...new Set([one, single, many, ...words, ...words.map((w) => (/[a-z]$/.test(w) ? `${w}s` : w))])].filter((w) => w.length > 2).join(',');
}

/** What a question like that is about: { who } or { like }, or {}. */
export function askedFor(q) {
  const text = q.trim().replace(/\s+/g, ' '), who = BY.exec(text)?.[1] || /^(.+?)['’]s? (?:movies|films)$/i.exec(text)?.[1], like = LIKE.exec(text)?.[1];
  return like ? { like } : who ? { who } : {};
}

/**
 * What kind of film these words ask for, or null when they're more likely a name: { genre, language, year, decade, best, fresh, tv, sure }.
 * sure: "movies" was in there, or two of the others were, so it can't well be a title. `genres` and `languages` are the catalog's names.
 */
export function kindOf(q, genres, languages = []) {
  const words = norm(q).split(' ').filter(Boolean);
  const kind = { genre: '', language: '', year: '', decade: '', best: false, fresh: false, tv: false };
  const names = new Map([...Object.entries(ALSO), ...genres.map((g) => [norm(g), g]), ...genres.map((g) => [`${norm(g)}s`, g])].filter(([, g]) => genres.includes(g)));
  const spoken = new Map([...Object.entries(SPOKEN), ...languages.map((l) => [norm(l), l])].filter(([, l]) => languages.includes(l)));
  let films = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i], [, century = '', tens] = /^(19|20)?(\d0)s$/.exec(w) || [];
    const at = !kind.genre && [3, 2, 1].find((n) => names.has(words.slice(i, i + n).join(' ')) && i + n <= words.length);
    const tongue = !kind.language && !at && [2, 1].find((n) => spoken.has(words.slice(i, i + n).join(' ')) && i + n <= words.length);
    if (tongue) {
      const said = words.slice(i, i + tongue).join(' ');
      kind.language = spoken.get(said); i += tongue - 1;
      if (/drama/.test(said)) kind.tv = films = true; // K-dramas are shows
    } else if (at) { kind.genre = names.get(words.slice(i, i + at).join(' ')); i += at - 1; }
    else if (/^(19[1-9]\d|20[0-4]\d)$/.test(w) && !kind.year) kind.year = w;
    else if (tens && !kind.decade) kind.decade = (century || (Number(tens) < 30 ? '20' : '19')) + tens;
    else if (FILMS.test(w)) films = true;
    else if (SHOWS.test(w)) kind.tv = films = true;
    else if (BEST.test(w)) kind.best = true;
    else if (NEW.test(w)) kind.fresh = true;
    else if (!SMALL.test(w)) return null;
  }
  // Only shows are sorted into those for children. "Family" is about families there: Succession, too.
  if (/^(Family|Kids)$/.test(kind.genre) && /\b(kids|children|childrens)\b/.test(words.join(' '))) kind.genre = kind.tv && genres.includes('Kids') ? 'Kids' : 'Family';
  const said = [kind.genre, kind.language, kind.year || kind.decade, kind.best || kind.fresh].filter(Boolean).length;
  if (!said || (!kind.genre && !kind.language && !kind.year && !kind.decade && !films)) return null; // "best" and "new" alone say nothing
  return { ...kind, sure: films || said > 1 };
}

// Searches for one of Kinora's own pages, which no film is called, or none that many know.
const PAGES = [
  [/^(coming soon|upcoming|(upcoming|future|unreleased) (movies|films|releases))$/, { href: '#/browse?section=upcoming', name: 'Coming soon', list: 'upcoming' }],
  [/^((movies |films |now |new |whats )?(playing )?(in|at) (the )?(theaters?|theatres?|cinemas?|movies)( now)?|now (playing|showing)|(new|latest|recent|newest) releases|just released|whats new)$/, { href: '#/browse?section=recent', name: 'New releases', list: 'recent' }],
  [/^((the )?(imdb )?top (rated|\d{2,3})( movies| films)?( of all time)?|(best|greatest|highest rated) (movies|films) (of all time|ever)|highest rated( movies| films)?)$/, { href: '#/top', name: 'Top 100', list: 'top' }],
  [/^(trending( now| movies| films)?|whats trending)$/, { name: 'Trending', list: 'trending' }], // only on Home, so no page
  [/^((popular|most popular|most watched) (movies|films)|whats popular)$/, { href: '#/browse?section=popular', name: 'Popular', list: 'popular' }],
  [/^(popular|trending|most popular|most watched) (tv )?(shows|series)$/, { href: '#/browse?section=popular&type=tv', name: 'Popular shows', list: 'popular', tv: true }],
  [/^((what|which) (movie |film )?(to|should i|should we|can i|do i) watch( next| tonight| now| today)?|something to watch|surprise me|pick for me|(pick )?(a )?random (movie|film)|(movie|film) (picker|tonight))$/, { href: '#/tonight', name: 'Pick for me' }],
];
/** The page these words name: { href, name, list }, or null. */
export const pageOf = (q) => { const text = norm(q.replace(/['’]/g, '')); return PAGES.find(([words]) => words.test(text))?.[1] || null; };

/** "Best horror films of the 1990s", as a heading. */
export function kindName({ genre, language, year, decade, best, fresh, tv }) {
  const when = year ? ` from ${year}` : decade ? ` from the ${decade}s` : '';
  const name = `${language ? `${language} ` : ''}${genre ? `${/^(LGBT|Christmas)/.test(genre) ? genre : genre.toLowerCase()} ` : ''}${tv ? 'shows' : 'films'}${when}`;
  const all = best ? `Best ${name}` : fresh ? `New ${name}` : name;
  return all[0].toUpperCase() + all.slice(1);
}
