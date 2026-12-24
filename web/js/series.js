// Film series: which films belong together, in the order they came out. The list is a small file of our own, built from
// Wikidata (scripts/series.mjs), so it's there with any catalog.
import { savedFile } from './api.js';

let ready = null;
/** Every series, best known first: [{ id, name, films: ['movie:Q1', …] }]. Empty when the file can't be had. */
export function allSeries() {
  ready ||= savedFile('series.json').then((rows) => rows.map(([id, name, films]) => ({ id, name, films: films.map((n) => `movie:Q${n}`) })))
    .catch(() => { ready = null; return []; });
  return ready;
}
export const seriesById = async (id) => (await allSeries()).find((s) => s.id === id) || null;

/** The series a film is part of, the closest first: "The Dark Knight trilogy" says more about a film than "Batman". */
export async function seriesOf(id) {
  return (await allSeries()).filter((s) => s.films.includes(id)).sort((a, b) => (a.films.length < 3) - (b.films.length < 3) || a.films.length - b.films.length);
}
