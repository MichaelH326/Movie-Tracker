import { getEntry, getSettings, statusLabel } from '../store.js';
import { h, icon, poster, runtime, entryEditor, quickStatus, shelf, formatScore, progressBar, plusOne, paletteFor } from '../ui.js';
import { details } from '../api.js';

export default async function detail({ params: [id] }) {
  const media = await details(id);
  const entry = getEntry(id);
  const isTv = media.type === 'tv';

  if (isTv && !getSettings().showsEnabled) {
    return h('div.page', h('div.notice', h('div', h('strong', 'Shows are turned off.'), ' Turn them on in Settings to track ', media.title, '.'),
      h('a.btn.small', { href: '#/settings' }, 'Settings')));
  }

  const facts = [
    media.year,
    isTv ? (media.seasons ? `${media.seasons} season${media.seasons > 1 ? 's' : ''}` : null) : (media.runtime ? runtime(media.runtime) : null),
    isTv && media.episodes ? `${media.episodes} episodes` : null,
    isTv && media.runtime ? `${media.runtime}m episodes` : null,
    isTv && media.network,
    media.awards ? `${media.awards} award${media.awards > 1 ? 's' : ''}` : null,
  ].filter(Boolean);

  const links = Object.entries(media.links || {}).filter(([, url]) => url);
  const LINK_NAMES = { imdb: 'IMDb', wikipedia: 'Wikipedia', wikidata: 'Wikidata', tvmaze: 'TVmaze' };

  const [pbg, pac] = paletteFor(media);
  const hero = h('section.hero', { style: { '--hero-bg': pbg, '--hero-ac': pac, ...(media.backdrop ? { '--backdrop': `url("${media.backdrop}")` } : {}) } },
    h('div.hero-inner',
      h('figure.hero-poster', poster(media, 'lg'), media.posterCredit && h('figcaption.small.muted', 'Image: ', media.posterCredit)),
      h('div.hero-body',
        h('div.eyebrow', isTv ? 'TV show' : 'Movie', media.status ? ` · ${media.status}` : ''),
        h('h1.hero-title', media.title),
        media.originalTitle && media.originalTitle !== media.title && h('div.muted', media.originalTitle),
        h('div.facts', facts.join(' · ')),
        h('div.tags', media.genres.map((g) => h('a.tag', { href: `#/browse?type=${media.type}&genre=${encodeURIComponent(g)}` }, g))),
        media.tagline && h('p.tagline', media.tagline),
        h('p.overview', media.overview || 'No overview available.'),
        media.director && h('div.credit', h('span.muted', isTv ? 'Created by ' : 'Directed by '), media.director),
        h('div.hero-actions',
          media.rating ? h('div.rating', h('strong', (media.rating / 10).toFixed(1)), h('span.muted', ` ${media.ratingSource || 'TMDB'}`, media.votes ? ` · ${media.votes.toLocaleString()} votes` : '')) : null,
          media.trailer && h('a.btn-ghost', { href: media.trailer, target: '_blank', rel: 'noopener' }, icon('play'), 'Trailer'),
          links.length > 0 && h('div.ext-links', links.map(([k, url]) => h('a', { href: url, target: '_blank', rel: 'noopener' }, LINK_NAMES[k] || k, icon('ext'))))))));

  const yourEntry = h('section.panel.your-entry',
    h('header.panel-head',
      h('h2', entry ? 'Your entry' : 'Add to your library'),
      entry && h('div.entry-summary',
        h('span.badge', statusLabel(entry.status, media.type)),
        entry.score ? h('span', 'Score ', h('strong', formatScore(entry.score))) : null,
        isTv && h('span.entry-progress', progressBar(entry), plusOne(entry)))),
    quickStatus(media),
    h('details.more-fields', entry ? { open: true } : null, h('summary', 'Score, dates and notes'), entryEditor(media)));

  const body = h('div.detail-body', yourEntry);

  if (media.seasonList?.length) {
    body.append(h('section.panel', h('h2', 'Seasons'),
      h('ol.seasons', media.seasonList.map((s) => h('li', h('span', s.name), h('span.muted', `${s.episodes} eps`))))));
  }
  if (media.cast?.length) {
    body.append(h('section.panel', h('h2', 'Cast'),
      h('ul.cast', media.cast.map((c) => h('li',
        c.photo ? h('img', { src: c.photo, alt: '', loading: 'lazy' }) : h('span.avatar', c.name[0]),
        h('div', h('div', c.name), h('div.muted.small', c.character)))))));
  }

  const page = h('div.detail', hero, h('div.page', body));
  if (media.recommendations?.length) page.lastChild.append(shelf(isTv ? 'Similar shows' : 'Similar movies', media.recommendations));
  // Attribution: every source this record was built from, with its license (CC BY-SA requires this).
  if (media.sources?.length) {
    page.lastChild.append(h('footer.sources',
      h('span.muted', 'Data: '),
      media.sources.map((s, i) => [i ? ' · ' : '',
        h('a', { href: s.sourceUrl || s.url, target: '_blank', rel: 'noopener' }, s.name),
        h('span.muted', ` (${s.license})`)])));
  }
  return page;
}
