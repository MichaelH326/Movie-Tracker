// TV shows from TVmaze (data licensed CC BY-SA 4.0).
//   1. Walk the show index (/shows?page=N, 250 shows per page) and keep the most-followed shows.
//   2. For the top shows, fetch episodes and cast in one embedded request each.

import { getJSON, log } from './http.mjs';
import { normalizeGenres, showGenres } from './genres.mjs';
import { UNSUGGESTED } from './views.mjs';
import { upsertTitle, recordSource, transaction } from '../../server/db.mjs';

const API = 'https://api.tvmaze.com';
const stripHtml = (html) => (html || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

/** The Boys and Three Women are "Adult" on TVmaze, too, but next to a genre that says more. */
export const onlyAdult = (genres = []) => genres.includes('Adult') && genres.every((g) => ['Adult', 'Anime', 'Romance', 'Medical'].includes(g));

function baseRow(s) {
  const genres = showGenres(normalizeGenres(s.genres || []), s.type);
  const premiered = s.premiered || null;
  return {
    id: `tv:tvm${s.id}`,
    type: 'tv',
    title: s.name,
    year: premiered ? Number(premiered.slice(0, 4)) : null,
    date: premiered,
    runtime: s.averageRuntime || s.runtime || null,
    overview: stripHtml(s.summary) || null,
    genres,
    genres_raw: s.genres || [],
    poster: s.image?.medium || null,
    backdrop: null,
    status: s.status || null,
    subtype: s.type || null,
    language: s.language || null,
    network: s.network?.name || s.webChannel?.name || null,
    rating: s.rating?.average ? Math.round(s.rating.average * 10) : null,
    popularity: Math.min(s.weight ?? 0, onlyAdult(s.genres) ? UNSUGGESTED : 100), // found by name, but not suggested
    imdb_id: s.externals?.imdb || null,
    tvmaze_id: s.id,
    extra: {
      ended: s.ended || null,
      schedule: s.schedule?.days?.length ? { days: s.schedule.days, time: s.schedule.time || '' } : null,
      website: s.officialSite || null,
      countries: [s.network?.country?.name || s.webChannel?.country?.name].filter(Boolean),
      languages: [s.language].filter(Boolean),
      studios: [s.network?.name, s.webChannel?.name].filter(Boolean),
      format: s.type || null,
      tags: s.genres || [],
      score: s.rating?.average ? Math.round(s.rating.average * 10) : null,
      staff: [], altTitles: [], watch: s.webChannel?.officialSite ? [{ name: s.webChannel.name, url: s.webChannel.officialSite }] : [],
    },
  };
}

/** Pass 1: the index. Returns the kept shows, most popular first. */
export async function listShows({ minWeight = 70, maxPages = 400 } = {}) {
  const kept = [];
  for (let page = 0; page < maxPages; page++) {
    const shows = await getJSON(`${API}/shows?page=${page}`);
    if (!shows || !shows.length) break; // 404 = past the last page
    for (const s of shows) if ((s.weight ?? 0) >= minWeight && s.name) kept.push(s);
    if (page % 20 === 0) log(`tvmaze index page ${page}: kept ${kept.length}`);
  }
  return kept.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
}

/** The days the episodes still to come are on, soonest first: the app doesn't count those as there to watch. */
export const ahead = (eps, today = new Date().toISOString().slice(0, 10)) => eps.map((e) => e.airdate || '').filter((d) => d >= today).sort().slice(0, 60);

/** One show with its episodes, cast, crew and other names. */
export const wholeShow = (id) => getJSON(`${API}/shows/${id}?embed[]=episodes&embed[]=cast&embed[]=crew&embed[]=akas`);

/** Pass 2: write shows; fetch episodes and cast for the top `detailLimit`. */
export async function ingestShows(db, shows, { detailLimit = 1000 } = {}) {
  let i = 0;
  for (const s of shows) {
    const row = baseRow(s);
    if (i < detailLimit) {
      const full = s._embedded ? s : await wholeShow(s.id).catch(() => null);
      const eps = (full?._embedded?.episodes || []).filter((e) => e.type === 'regular' || !e.type);
      if (eps.length) {
        const seasons = new Map();
        for (const e of eps) seasons.set(e.season, (seasons.get(e.season) || 0) + 1);
        row.episodes = eps.length;
        // TVmaze counts specials: Breaking Bad would have ended with the film six years later.
        row.extra.ahead = ahead(eps);
        if (row.extra.ended) row.extra.ended = eps.map((e) => e.airdate || '').sort().at(-1) || row.extra.ended;
        row.seasons = seasons.size;
        row.seasonList = [...seasons].sort((a, b) => a[0] - b[0]).map(([n, count]) => ({ n, episodes: count, name: `Season ${n}` }));
      }
      row.episodeList = eps.map((e) => ({ s: e.season, e: e.number, name: e.name, date: e.airdate || '', runtime: e.runtime || null, rating: e.rating?.average || null }));
      const crew = full?._embedded?.crew || [];
      row.extra.staff = crew.filter((c) => c.type !== 'Creator').slice(0, 20).map((c) => ({ name: c.person?.name, role: c.type })).filter((c) => c.name);
      row.extra.altTitles = [...new Set((full?._embedded?.akas || []).map((a) => a.name).filter((n) => n && n !== s.name))].slice(0, 8);
      row.cast = (full?._embedded?.cast || []).slice(0, 24).map((c) => ({
        name: c.person?.name, character: c.character?.name || '', photo: c.person?.image?.medium || '', characterPhoto: c.character?.image?.medium || '',
        ...(c.voice ? { voice: true } : {}),
      })).filter((c) => c.name);
      const creators = (full?._embedded?.crew || []).filter((c) => c.type === 'Creator').map((c) => c.person?.name);
      row.director = [...new Set(creators)].join(', ') || null;
    }
    transaction(db, () => {
      upsertTitle(db, row);
      recordSource(db, row.id, 'tvmaze', s.id, s.url || `https://www.tvmaze.com/shows/${s.id}`);
    });
    i++;
    if (i % 100 === 0) log(`tvmaze shows: ${i}/${shows.length}`);
  }
  log(`tvmaze shows: done (${i})`);
}
