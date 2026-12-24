// Finds the catalog title behind a page's clues, or admits that it can't tell.
import { norm } from '../../web/js/match.js';

const plain = (s) => norm(s).replace(/^(the|a|an) (?=.)/, '').replaceAll(' ', '');

/** How well a title's length agrees with the video's: 1 it does, -1 it can't be, 0 no telling. Free sites add breaks, and streams drop credits. */
export function lengthFit(media, minutes) {
  if (!media.runtime || !minutes) return 0;
  const r = minutes / media.runtime;
  if (media.type === 'tv') return r > 0.65 && r < 1.35 ? 1 : r > 2.5 || r < 0.35 ? -1 : 0;
  return r > 0.9 && r < 1.12 ? 1 : r < 0.7 || r > 1.5 ? -1 : 0;
}

/**
 * clues: from readClues(). search(text) gives catalog titles, best first. minutes: how long the video is.
 * Returns { media, options, sure }: media is the guess to confirm, or null for no idea; options are others it might be.
 * sure: the name, the length and the year (or for a show, the episode) all agree, and with no other title.
 */
export async function pick(clues, search, minutes) {
  const options = new Map();
  for (const name of clues.names.slice(0, 6)) {
    const items = await search(name.text);
    const same = items.filter((m) => plain(m.title) === plain(name.text) || (m.originalTitle && plain(m.originalTitle) === plain(name.text)));
    // "Dune 2021": the year is part of the words, and search has read it as one.
    const dated = same.length ? null : name.text.match(/^(.+?)\s+\(?((?:19|20)\d\d)\)?$/);
    const year = name.year || Number(dated?.[2]) || 0;
    const exact = dated ? items.filter((m) => plain(m.title) === plain(dated[1]) && Math.abs(m.year - year) <= 1) : same;
    const scored = exact.map((m) => {
      const fit = lengthFit(m, minutes);
      const yearFit = !year || !m.year ? 0 : Math.abs(m.year - year) <= 1 ? 1 : -1;
      const typeFit = !clues.type ? 0 : clues.type === m.type ? 1 : -1;
      // Small hints, for titles that share a name: "Company" isn't "The Company", a show has the season that's playing,
      // and something this long without an episode number is more often a film.
      const hint = (norm(m.title) === norm(name.text) ? 1.5 : 0) - (clues.s > 1 && m.seasons && m.seasons < clues.s ? 4 : 0) + (!clues.e && minutes >= 75 && m.type === 'movie' ? 2 : 0);
      const all = fit === 1 && typeFit >= 0 && (m.type === 'movie' ? yearFit === 1 && !clues.e : yearFit >= 0 && clues.e > 0);
      return { m, fit, yearFit, typeFit, all, score: fit * 4 + yearFit * 5 + typeFit * 4 + hint + (m.popularity || 0) / 30 };
    }).sort((a, b) => b.score - a.score);
    for (const { m } of scored) options.set(m.id, m);
    // A film called "Home" isn't playing just because a page has that heading: weak clues need the length or year to agree.
    const oneWord = !norm(name.text).replace(/^(the|a|an) (?=.)/, '').includes(' ');
    const need = name.sure === 2 ? 0 : name.sure === 1 && !oneWord ? 0 : 1;
    const agrees = (x) => x.fit + x.yearFit + (clues.e && x.m.type === 'tv' ? 1 : 0);
    const top = scored.find((x) => x.yearFit >= 0 && x.typeFit >= 0 && x.fit >= 0
      && agrees(x) >= need + (need && (x.m.popularity || 0) < 40 ? 1 : 0)); // and a film few have heard of needs both
    // Two shows of one name can both fit; two films from about the same year as well.
    const sure = Boolean(top?.all) && scored.filter((x) => x.typeFit >= 0 && x.fit >= 0 && (x.m.type === 'movie' ? x.yearFit === 1 : x.yearFit >= 0 && clues.e > 0)).length === 1;
    if (top) return { media: top.m, sure, options: [...options.values()].filter((m) => m !== top.m).slice(0, 6) };
    if (name.sure && options.size < 6) for (const m of items.slice(0, 4)) options.set(m.id, m);
  }
  return { media: null, sure: false, options: [...options.values()].slice(0, 6) };
}
