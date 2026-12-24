// Trending titles from Wikipedia pageviews: the 1,000 most-viewed English Wikipedia articles on each of the last
// seven days (Wikimedia's public pageviews API, no key), summed and matched to catalog titles through
// catalog/enwiki.json. Writes web/data/trending.json; the app's "Trending now" row and home banner read it.
// Run by the deploy workflow (and daily, from the main branch). Never fails a deploy: on any error it keeps
// the previous file.
//   node scripts/trending.mjs [--days 7]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const days = Number(args[args.indexOf('--days') + 1]) || 7;
const UA = 'Kinora-trending/0.2 (https://github.com/MichaelH326/Movie-Tracker)';
const OUT = 'web/data/trending.json';
const index = JSON.parse(readFileSync('catalog/enwiki.json', 'utf8'));
// Films added since the catalog was built (scripts/fresh.mjs), when the same run fetched them.
if (existsSync('catalog/fresh-enwiki.json')) Object.assign(index, JSON.parse(readFileSync('catalog/fresh-enwiki.json', 'utf8')));

const views = new Map();
let fetched = 0;
for (let d = 1; d <= days + 2 && fetched < days; d++) {
  // Yesterday's figures can lag; walk back until `days` complete days are in.
  const day = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10).replace(/-/g, '/');
  const url = process.env.TOP_FIXTURE ? null : `https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${day}`;
  try {
    const data = url ? await (await fetch(url, { headers: { 'user-agent': UA } })).json() : JSON.parse(readFileSync(process.env.TOP_FIXTURE, 'utf8'));
    const articles = data.items?.[0]?.articles;
    if (!articles) { console.log(`  ${day}: no data yet`); continue; }
    for (const a of articles) {
      const id = index[a.article.replace(/_/g, ' ')];
      if (id) views.set(id, (views.get(id) || 0) + a.views);
    }
    fetched++;
    if (process.env.TOP_FIXTURE) break;
  } catch (e) {
    console.log(`  ${day}: ${e.message}`);
  }
}

const ranked = [...views].sort((a, b) => b[1] - a[1]);
const pick = (type) => ranked.filter(([id]) => id.startsWith(type + ':')).slice(0, 40).map(([id, v]) => ({ id, views: v }));
const out = { generatedAt: new Date().toISOString(), days: fetched, movie: pick('movie'), tv: pick('tv') };
if (fetched === 0 || out.movie.length < 8) {
  console.log(`trending: not enough data (${fetched} days, ${out.movie.length} movies); keeping ${existsSync(OUT) ? 'the previous file' : 'nothing'}`);
} else {
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`trending: ${out.movie.length} movies, ${out.tv.length} shows from ${fetched} days`);
}
