// "How was it?": the films you've watched and not rated, one at a time, a tap each. Fast start leads here, and so does
// "Watched, not rated" in the library.
import { getEntries, librarySize } from '../store.js';
import { h, poster, titleHref, metaLine, ratingScale, rate, emptyState } from '../ui.js';

const skipped = new Set(); // for this visit

/** Watched titles without a rating, the latest first. */
export const unratedTitles = () => getEntries().filter((e) => e.status === 'completed' && !e.score)
  .sort((a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || '') || b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));

// A rating changes the library, which draws the page again: the next film is simply the first one still without a rating.
export default async function rateView() {
  const all = unratedTitles(), left = all.filter((e) => !skipped.has(e.id));
  const head = h('header.page-head', h('h1', 'Rate your films'));
  if (!librarySize()) return h('div.page', head, emptyState('Add films you’ve seen first. Then you can rate them here, one after another.', h('a.btn', { href: '#/start' }, 'Add films you’ve seen')));
  if (!left.length) {
    return h('div.page', head, emptyState(all.length ? 'That’s all of them, apart from the ones you skipped.' : 'Everything you’ve watched has a rating.',
      h('a.btn', { href: '#/list?status=completed' }, 'See your library'),
      all.length > 0 && h('button.btn-ghost', { type: 'button', onclick: () => { skipped.clear(); window.dispatchEvent(new Event('kinora:redraw')); } }, 'Go through the skipped ones')));
  }
  const { media } = left[0];
  const next = left[1] && poster(left[1].media, 'lg'); // asked for early, so it's there after the tap
  const page = h('div.page.rate-page', head,
    h('section.film-head',
      h('a.film-art', { href: titleHref(media), tabIndex: -1, 'aria-hidden': 'true' }, poster(media, 'lg')),
      h('div.film-copy',
        h('h2.title', { 'aria-live': 'polite' }, media.title),
        h('p.facts', metaLine(media)),
        ratingScale(0, (score) => { document.querySelector('.toasts')?.replaceChildren(); rate(media, score); }, { label: 'How was it?' }),
        h('div.actions',
          h('button.btn-ghost', { type: 'button', dataset: { focusKey: 'skip' }, onclick: () => { skipped.add(media.id); window.dispatchEvent(new Event('kinora:redraw')); } }, 'Skip'),
          h('a.btn-text', { href: '#/list?status=completed' }, 'Done for now')))));
  if (next) page.append(h('div.rate-next', { 'aria-hidden': 'true' }, next));
  return page;
}
