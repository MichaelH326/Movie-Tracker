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
const FILMS = /^(movies?|films?|flicks?)$/, SHOWS = /^(shows?|series|tv|television|sitcoms?)$/, SMALL = /^(the|a|of|from|in|with|to|watch|all|time|good|great|some)$/, BEST = /^(best|top|greatest|rated|classic|classics)$/, NEW = /^(new|newest|latest|recent)$/;

// "Movies with Tom Hanks", "directed by Spielberg", "nolan's films" and "films like Inception".
const BY = /^(?:(?:the )?(?:movies|films|shows|anything) (?:with|by|starring|directed by|written by)|starring|directed by|director) (.+)$/i;
const LIKE = /^(?:(?:movies|films|shows|series|something|anything) (?:like|similar to)|similar to|more like) (.+)$/i;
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
  const said = [kind.genre, kind.language, kind.year || kind.decade, kind.best || kind.fresh].filter(Boolean).length;
  if (!said || (!kind.genre && !kind.language && !kind.year && !kind.decade && !films)) return null; // "best" and "new" alone say nothing
  return { ...kind, sure: films || said > 1 };
}

/** "Best horror films of the 1990s", as a heading. */
export function kindName({ genre, language, year, decade, best, fresh, tv }) {
  const when = year ? ` from ${year}` : decade ? ` from the ${decade}s` : '';
  const name = `${language ? `${language} ` : ''}${genre ? `${genre} ` : ''}${tv ? 'shows' : 'films'}${when}`;
  const all = best ? `Best ${name}` : fresh ? `New ${name}` : name;
  return all[0].toUpperCase() + all.slice(1);
}
