// Catalog access: TMDB when a key is set, the built-in demo catalog otherwise.
// Everything is normalized to one media shape: { id: "movie:603", type, title, year, ... }.

import { getSettings } from './store.js';
import { SEED } from './seed.js';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';

export const isLive = () => Boolean(getSettings().tmdbKey);

const cache = new Map();

async function tmdb(path, params = {}, key = getSettings().tmdbKey) {
  const url = new URL(API + path);
  const headers = { accept: 'application/json' };
  // A v4 "API Read Access Token" is a long JWT; a v3 API key is 32 hex chars.
  if (key.length > 40) headers.authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, v);

  const cacheKey = url.toString();
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const p = fetch(url, { headers }).then(async (res) => {
    if (!res.ok) {
      cache.delete(cacheKey);
      const body = await res.json().catch(() => ({}));
      throw new Error(body.status_message || `TMDB error ${res.status}`);
    }
    return res.json();
  });
  cache.set(cacheKey, p);
  p.catch(() => cache.delete(cacheKey));
  return p;
}

export async function testKey(key) {
  await tmdb('/configuration', {}, key);
  return true;
}

let genreMaps = {};
async function genreMap(type) {
  if (genreMaps[type]) return genreMaps[type];
  const { genres } = await tmdb(`/genre/${type}/list`);
  genreMaps[type] = Object.fromEntries(genres.map((g) => [g.id, g.name]));
  return genreMaps[type];
}

function normalize(r, type, gmap = {}) {
  const t = r.media_type && r.media_type !== 'person' ? r.media_type : type;
  const date = t === 'tv' ? r.first_air_date : r.release_date;
  return {
    id: `${t}:${r.id}`,
    tmdbId: r.id,
    type: t,
    title: t === 'tv' ? r.name : r.title,
    originalTitle: t === 'tv' ? r.original_name : r.original_title,
    year: date ? Number(date.slice(0, 4)) : null,
    date: date || '',
    overview: r.overview || '',
    poster: r.poster_path ? IMG + 'w342' + r.poster_path : '',
    backdrop: r.backdrop_path ? IMG + 'w1280' + r.backdrop_path : '',
    genres: r.genres ? r.genres.map((g) => g.name) : (r.genre_ids || []).map((g) => gmap[g]).filter(Boolean),
    rating: r.vote_average ? Math.round(r.vote_average * 10) : 0,
    votes: r.vote_count || 0,
    runtime: t === 'tv' ? (r.episode_run_time?.[0] || r.last_episode_to_air?.runtime || 0) : r.runtime || 0,
    episodes: r.number_of_episodes || 0,
    seasons: r.number_of_seasons || 0,
  };
}

// ---------- demo catalog helpers ----------

function seedItems(type) {
  const showsOn = getSettings().showsEnabled;
  return SEED.filter((x) => (type ? x.type === type : showsOn || x.type === 'movie'));
}

// ---------- public API ----------

export const SECTIONS = {
  movie: [
    { key: 'trending', title: 'Trending this week', path: '/trending/movie/week' },
    { key: 'popular', title: 'Popular', path: '/movie/popular' },
    { key: 'top_rated', title: 'Top rated', path: '/movie/top_rated' },
    { key: 'upcoming', title: 'Coming soon', path: '/movie/upcoming' },
    { key: 'now_playing', title: 'In theaters', path: '/movie/now_playing' },
  ],
  tv: [
    { key: 'trending', title: 'Trending this week', path: '/trending/tv/week' },
    { key: 'popular', title: 'Popular', path: '/tv/popular' },
    { key: 'top_rated', title: 'Top rated', path: '/tv/top_rated' },
    { key: 'on_the_air', title: 'Airing now', path: '/tv/on_the_air' },
  ],
};

export async function section(type, key, page = 1) {
  if (!isLive()) {
    const items = seedItems(type);
    // Deterministic but different orderings so the demo browse page isn't one list repeated.
    const order = { trending: (a, b) => b.year - a.year, popular: () => 0, top_rated: (a, b) => a.title.localeCompare(b.title) }[key];
    return { items: order ? [...items].sort(order) : items, totalPages: 1 };
  }
  const sec = SECTIONS[type].find((s) => s.key === key);
  const [data, gmap] = await Promise.all([tmdb(sec.path, { page }), genreMap(type)]);
  return { items: data.results.map((r) => normalize(r, type, gmap)), totalPages: data.total_pages };
}

export async function search(query, { types = ['movie'] } = {}) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  if (!isLive()) {
    return SEED.filter((x) => types.includes(x.type) && (x.title.toLowerCase().includes(q) || x.director.toLowerCase().includes(q)));
  }
  const results = await Promise.all(
    types.map(async (type) => {
      const [data, gmap] = await Promise.all([tmdb(`/search/${type}`, { query: q, include_adult: false }), genreMap(type)]);
      return data.results.map((r) => normalize(r, type, gmap));
    }),
  );
  // Interleave by popularity-ish (votes) so movies and shows mix sensibly.
  return results.flat().sort((a, b) => b.votes - a.votes);
}

export async function genres(type) {
  if (!isLive()) return [...new Set(seedItems(type).flatMap((x) => x.genres))].sort().map((name) => ({ id: name, name }));
  const map = await genreMap(type);
  return Object.entries(map).map(([id, name]) => ({ id, name }));
}

export async function discover(type, { genre = '', sort = 'popularity.desc', page = 1 } = {}) {
  if (!isLive()) {
    let items = seedItems(type).filter((x) => !genre || x.genres.includes(genre));
    if (sort.startsWith('primary_release_date') || sort.startsWith('first_air_date')) items = [...items].sort((a, b) => b.year - a.year);
    if (sort.startsWith('title') || sort.startsWith('name')) items = [...items].sort((a, b) => a.title.localeCompare(b.title));
    return { items, totalPages: 1 };
  }
  const params = { page, sort_by: sort, with_genres: genre, 'vote_count.gte': sort.startsWith('vote_average') ? 300 : undefined, include_adult: false };
  const [data, gmap] = await Promise.all([tmdb(`/discover/${type}`, params), genreMap(type)]);
  return { items: data.results.map((r) => normalize(r, type, gmap)), totalPages: Math.min(data.total_pages, 500) };
}

/** Resolve an IMDb id (tt1234567) to a media id, used by the extension's IMDb button. */
export async function findByImdb(imdbId) {
  if (!isLive()) throw new Error('Opening IMDb titles needs a TMDB key. Add one in Settings.');
  const data = await tmdb(`/find/${imdbId}`, { external_source: 'imdb_id' });
  const hit = data.movie_results?.[0] ? normalize(data.movie_results[0], 'movie') : data.tv_results?.[0] ? normalize(data.tv_results[0], 'tv') : null;
  if (!hit) throw new Error(`No TMDB match for ${imdbId}`);
  return hit;
}

export async function details(id) {
  const [type, rawId] = id.split(':');
  if (rawId.startsWith('s-')) {
    const item = SEED.find((x) => x.id === id);
    if (!item) throw new Error('Not found in the demo catalog');
    const recs = SEED.filter((x) => x.id !== id && x.type === type && x.genres.some((g) => item.genres.includes(g))).slice(0, 12);
    return { ...item, cast: [], recommendations: recs, trailer: '' };
  }
  if (!isLive()) throw new Error('Add a TMDB key in Settings to view this title');

  const r = await tmdb(`/${type}/${rawId}`, { append_to_response: 'credits,videos,recommendations' });
  const media = normalize(r, type);
  const crew = r.credits?.crew || [];
  media.director = type === 'tv'
    ? (r.created_by || []).map((c) => c.name).join(', ')
    : crew.filter((c) => c.job === 'Director').map((c) => c.name).join(', ');
  media.cast = (r.credits?.cast || []).slice(0, 12).map((c) => ({
    name: c.name, character: c.character, photo: c.profile_path ? IMG + 'w185' + c.profile_path : '',
  }));
  const trailer = (r.videos?.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer');
  media.trailer = trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : '';
  media.status = r.status || '';
  media.tagline = r.tagline || '';
  media.recommendations = (r.recommendations?.results || []).slice(0, 12).map((x) => normalize(x, type));
  media.seasonList = (r.seasons || []).filter((x) => x.season_number > 0).map((x) => ({ n: x.season_number, episodes: x.episode_count, name: x.name }));
  return media;
}
