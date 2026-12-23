// Taste match: your ratings in a link, compared with a friend's on the friend's own device. Nothing is stored on the
// server. Someone who hasn't rated enough of the same films answers a few quick questions first.
import { getEntries, getEntry, formatScore } from '../store.js';
import { h, icon, poster, emptyState, openDialog } from '../ui.js';
import { titles } from '../api.js';
import { shareLink, matchLink, readMatch } from '../share.js';
import { captioned } from './series.js';

const ENOUGH = 5; // films both have rated, before a match says anything
const ASK = 15;   // the most questions
const LOVED = 80, APART = 30;
const ANSWERS = [['Loved it', 90], ['It was fine', 60], ['Not for me', 30]];
const given = new Map(); // answers to the questions, 0 for "haven't seen it"; for this visit only, not added to the library

const mine = () => new Map([...[...given].filter(([, s]) => s), ...getEntries({ type: 'movie' }).filter((e) => e.score).map((e) => [e.id, e.score])]);

/** How alike two sets of ratings are: { shared: [[id, mine, theirs]], percent }. Two points apart on average is about 70%. */
export function compare(a, b) {
  const shared = [...a].filter(([id]) => b.has(id)).map(([id, s]) => [id, s, b.get(id)]);
  const apart = shared.reduce((n, [, x, y]) => n + Math.abs(x - y), 0) / (shared.length || 1);
  return { shared, percent: Math.max(0, Math.round(100 - apart * 1.5)) };
}

function send(ratings) {
  const name = h('input', { type: 'text', maxLength: 30, required: true, autocomplete: 'given-name', placeholder: 'So your friend knows who it’s from' });
  const close = openDialog({ label: 'Send my ratings' }, h('form.sheet-form', { onsubmit: (e) => {
    e.preventDefault();
    const who = name.value.trim();
    shareLink(`Do you and ${who} like the same films?`, matchLink(who, ratings)); // before closing: phones only share from inside the tap
    close();
  } },
  h('label.field', h('span.field-label', 'Your name'), name),
  h('p.muted.small', 'The link holds your name and film ratings, and nothing else. Anyone who has it can see them.'),
  h('button.btn', { type: 'submit' }, 'Send')));
  name.focus();
}

export default async function match({ query }) {
  const { name, ratings } = readMatch(query);
  if (!ratings.size) return invite(Boolean(query.r));
  const them = name || 'your friend', They = name || 'Your friend';
  const box = h('div.match');
  const own = mine();
  if ([...ratings].every(([id, s]) => Math.round((own.get(id) || 0) / 10) * 10 === s) && !given.size) {
    return h('div.page', h('header.page-head', h('h1', 'This is your link')), emptyState('Send it to a friend. When they open it, they see how well your tastes match.', h('button.btn', { type: 'button', onclick: () => shareLink('Do we like the same films?', matchLink(name, ratings)) }, 'Send it')));
  }
  const films = new Map((await titles([...ratings.keys()])).map((m) => [m.id, m]));
  // The best known first, since those are the likeliest to have been seen by both.
  const queue = [...films.values()].filter((m) => m.poster && !own.has(m.id) && !given.has(m.id)).sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, ASK);
  const title = h('h1', `You and ${them}`);

  function draw() {
    const { shared, percent } = compare(mine(), ratings);
    const next = queue[0];
    if (shared.length < ENOUGH && next) box.replaceChildren(question(next, shared.length));
    else box.replaceChildren(...result(shared.filter(([id]) => films.has(id)), percent));
  }

  function question(m, have) {
    const answer = (s) => () => { given.set(m.id, s); queue.shift(); draw(); };
    return h('section.match-ask',
      h('p.muted', have ? `${ENOUGH - have} more to go. What did you think of this one?` : `What did you think of this one? ${They} has rated it too.`),
      h('div.film-art', poster(m, 'lg')),
      h('h2.title', m.title), h('p.facts', String(m.year || '')),
      h('div.match-answers', ANSWERS.map(([label, s]) => h('button.btn-ghost', { type: 'button', onclick: answer(s) }, label))),
      h('button.btn-text', { type: 'button', onclick: answer(0) }, 'Haven’t seen it'));
  }

  function result(shared, percent) {
    const row = (label, list, caption) => list.length > 0 && h('section.shelf', h('header.shelf-head', h('h2', label)), h('div.grid.captioned', list.slice(0, 12).map(([id, a, b]) => captioned(films.get(id), caption(a, b, films.get(id))))));
    const both = shared.filter(([, a, b]) => a >= LOVED && b >= LOVED).sort((x, y) => y[1] + y[2] - x[1] - x[2]);
    const apart = shared.filter(([, a, b]) => Math.abs(a - b) >= APART).sort((x, y) => Math.abs(y[1] - y[2]) - Math.abs(x[1] - x[2]));
    const tips = [...ratings].filter(([id, s]) => s >= LOVED && films.has(id) && !mine().has(id) && getEntry(id)?.status !== 'completed').sort((a, b) => b[1] - a[1]).map(([id, s]) => [id, 0, s]);
    return [
      shared.length >= ENOUGH
        ? h('section.match-score', h('p.y-big', `${percent}%`), h('p.muted', `match, from ${shared.length} films you’ve both rated`))
        : h('p.muted', `You haven’t rated enough of the same films yet to say how well you match.`),
      h('div.actions.match-actions', mine().size > 0 && h('button.btn', { type: 'button', onclick: () => send(mine()) }, icon('share'), 'Send mine back'),
        !mine().size && h('a.btn', { href: '#/start' }, 'Add films you’ve seen')),
      row('You both love', both, (a, b, m) => m.year),
      row('You disagree', apart, (a, b) => `You ${formatScore(a)}, ${name || 'they'} ${formatScore(b)}`),
      row(`${They} loves, and you haven’t seen`, tips, (a, b, m) => m.year),
    ].filter(Boolean);
  }

  draw();
  return h('div.page', h('header.page-head', title), box);
}

function invite(broken = false) {
  const ratings = mine();
  if (broken) return h('div.page', h('header.page-head', h('h1', 'Taste match')), emptyState('This link isn’t complete. Ask your friend to send it again.', h('a.btn-ghost', { href: '#/match' }, 'Compare your own taste')));
  return h('div.page', h('header.page-head', h('h1', 'Taste match')),
    ratings.size >= ENOUGH
      ? emptyState('Send a friend your film ratings. They see which films you both love and where you disagree, and can send theirs back.', h('button.btn', { type: 'button', onclick: () => send(ratings) }, icon('share'), 'Send my ratings'))
      : emptyState(`Rate at least ${ENOUGH} films, and you can compare your taste with a friend’s.`, h('a.btn', { href: ratings.size || getEntries({ type: 'movie' }).some((e) => e.status === 'completed') ? '#/rate' : '#/start' }, 'Rate films you’ve seen')));
}
