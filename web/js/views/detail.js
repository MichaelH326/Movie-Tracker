import { getEntry, getSettings, statusLabel } from '../store.js';
import { h, icon, poster, runtime, entryEditor, quickStatus, shelf, formatScore, progressBar, plusOne } from '../ui.js';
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
  ].filter(Boolean);

  const hero = h('section.hero', media.backdrop ? { style: { '--backdrop': `url("${media.backdrop}")` } } : null,
    h('div.hero-inner',
      poster(media, 'lg'),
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
          media.rating ? h('div.rating', h('strong', (media.rating / 10).toFixed(1)), h('span.muted', ` TMDB · ${media.votes.toLocaleString()} votes`)) : null,
          media.trailer && h('a.btn-ghost', { href: media.trailer, target: '_blank', rel: 'noopener' }, icon('play'), 'Trailer')))));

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
  return page;
}
