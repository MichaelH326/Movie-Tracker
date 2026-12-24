// The page behind a shared link, for the Node server: the same as web/api/open.php, where it's described.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const SHARED_LINK = /^\/(film\/[A-Za-z0-9]+|poll\/[A-Z0-9]+|list|match|puzzle)\/?$/;

/** path: "film/Q1", "list", "poll/CODE", "match" or "puzzle". titles(ids) gives rows in that order; poll(code) a poll or null. */
export function openPage(path, query, { titles, poll }) {
  let title = 'Kinora', about = 'Keep track of the movies you watch.', image = '', to = '/';
  const first = (ids) => {
    const rows = titles(ids);
    return [rows.slice(0, 5).map((r) => r.title).join(', '), rows.find((r) => r.poster)?.poster || ''];
  };
  const film = path.match(/^film\/(Q|tvm)(\d{1,12})$/), vote = path.match(/^poll\/([0-9A-HJKMNP-TV-Z]{8})$/);
  if (film) {
    const id = `${film[1] === 'Q' ? 'movie:Q' : 'tv:tvm'}${film[2]}`, [r] = titles([id]);
    to = `/#/title/${id}`;
    if (r) { title = r.title + (r.year ? ` (${r.year})` : ''); about = r.overview || r.description || ''; image = r.poster || ''; }
  } else if (path === 'list') {
    const name = (query.get('n') || '').trim().slice(0, 60), f = (query.get('f') || '').split('.').filter((x) => /^t?\d{1,12}$/.test(x)).slice(0, 100).join('.');
    const ids = f ? f.split('.').map((x) => (x[0] === 't' ? `tv:tvm${x.slice(1)}` : `movie:Q${x}`)) : [];
    to = `/#/shared?n=${encodeURIComponent(name)}&f=${f}`;
    let names;
    [names, image] = first(ids);
    title = name || 'A list of films';
    about = `${ids.length} ${ids.length === 1 ? 'title' : 'titles'}: ${names}`;
  } else if (vote) {
    to = `/#/poll/${vote[1]}`;
    const p = poll(vote[1]);
    if (p) {
      let names;
      [names, image] = first(p.films);
      title = `${p.name}: vote on what to watch`;
      about = names;
    }
  } else if (path === 'puzzle') {
    to = '/#/puzzle';
    title = 'Guess today’s film';
    about = 'One blurred poster, six guesses. A new film every day.';
  } else if (path === 'match') {
    const name = (query.get('n') || '').trim().slice(0, 30), r = (query.get('r') || '').split('.').filter((x) => /^[1-9a][0-9a-z]{1,8}$/.test(x)).slice(0, 250).join('.');
    to = `/#/match?n=${encodeURIComponent(name)}&r=${r}`;
    title = name ? `Do you and ${name} like the same films?` : 'Do we like the same films?';
    about = 'Compare your film ratings on Kinora. No account needed.';
  }
  if (about.length > 200) about = `${about.slice(0, 199)}…`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><meta name="robots" content="noindex"><meta name="description" content="${esc(about)}">`
    + `<meta property="og:site_name" content="Kinora"><meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}">${image ? `<meta property="og:image" content="${esc(image)}">` : ''}`
    + `<meta name="twitter:card" content="summary"><style>body{background:#0e0e10;color:#fff;font:16px sans-serif;padding:24px}a{color:inherit}</style><script>location.replace(${JSON.stringify(to).replace(/</g, '\\u003c')})</script></head>`
    + `<body><a href="${esc(to)}">${esc(title)} on Kinora</a></body></html>`;
}
