// Polite HTTP for ingestion: identifying User-Agent, per-host pacing, retries with backoff,
// and Retry-After support. Every source we use asks for this in its API policy.

const CONTACT = process.env.REELTRACK_CONTACT || 'https://github.com/MichaelH326/Movie-Tracker';
export const USER_AGENT = `Reeltrack-ingest/0.2 (${CONTACT}) node/${process.versions.node}`;

// Minimum gap between requests per host, in ms.
const PACE = {
  'query.wikidata.org': 1000,   // WDQS: keep well under the 60s/min query-time budget
  'en.wikipedia.org': 250,      // Action API: rate-limited per IP for anonymous clients
  'en.wikipedia.org/rest': 40,  // REST summaries are edge-cached; Wikimedia allows far more than 25/s
  'api.tvmaze.com': 550,        // TVmaze: 20 calls / 10 s per IP
  'api.themoviedb.org': 50,     // TMDB: ~50 requests/s allowed; stay well under
};
const last = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pace(host) {
  const gap = PACE[host] ?? 250;
  const wait = (last.get(host) || 0) + gap - Date.now();
  last.set(host, Date.now() + Math.max(0, wait));
  if (wait > 0) await sleep(wait);
}

export async function getJSON(url, { method = 'GET', body, headers = {}, retries = 5, paceKey } = {}) {
  const host = paceKey || new URL(url).hostname;
  for (let attempt = 0; ; attempt++) {
    await pace(host);
    let res;
    try {
      res = await fetch(url, {
        method, body,
        headers: { 'user-agent': USER_AGENT, 'api-user-agent': USER_AGENT, accept: 'application/json', ...headers },
        signal: AbortSignal.timeout(90_000),
      });
    } catch (err) {
      if (attempt >= retries) throw err;
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const ra = Number(res.headers.get('retry-after'));
      await sleep(ra > 0 ? ra * 1000 : 2000 * 2 ** attempt);
      continue;
    }
    throw new Error(`${res.status} ${res.statusText} for ${url.slice(0, 160)}`);
  }
}

export function sparql(query) {
  return getJSON('https://query.wikidata.org/sparql', {
    retries: 3,
    method: 'POST',
    body: new URLSearchParams({ query }),
    headers: { accept: 'application/sparql-results+json', 'content-type': 'application/x-www-form-urlencoded' },
  }).then((r) => r.results.bindings);
}

export const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
