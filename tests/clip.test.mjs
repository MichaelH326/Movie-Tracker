// The films named in a video's caption or picture (web/js/clip.js), against a small catalog that answers like the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = { addEventListener() {} };
globalThis.location = { protocol: 'https:', origin: 'https://x', href: 'https://x/' };
const { namesIn, judge, videoLink, readPage, spokenIn } = await import('../web/js/clip.js');
const { norm, lead } = await import('../web/js/match.js');

const FILMS = { 'Shutter Island': 90, Inception: 94, Prisoners: 86, 'Gone Girl': 87, Up: 88, Her: 85, Home: 76, Love: 72, 'The Island': 79, Interstellar: 96,
  'The Dark Knight': 95, 'The Dark Knight Rises': 89, 'The Housemaid': 85, Whiplash: 88, 'Talk to Me': 75, 'The Prestige': 92, 'The Green Mile': 89, Watch: 66, Oldboy: 85 };
const key = (s) => lead(norm(s)).replaceAll(' ', '');
/** The names that count as films, and the maybes. */
function films(caption, lines) {
  const out = { yes: new Set(), maybe: new Set() };
  for (const name of namesIn(caption, lines)) {
    const title = Object.keys(FILMS).find((t) => key(t) === key(name.title));
    const says = title && judge(name, { title, popularity: FILMS[title] });
    if (says) out[says].add(title);
  }
  return { yes: [...out.yes].sort(), maybe: [...out.maybe].filter((t) => !out.yes.has(t)).sort() };
}

test('links from the three sites, however they were pasted', () => {
  assert.equal(videoLink('Look at this https://vm.tiktok.com/ZM123/ wow'), 'https://vm.tiktok.com/ZM123/');
  assert.equal(videoLink('instagram.com/reel/abc/?igsh=1'), 'https://instagram.com/reel/abc/?igsh=1');
  assert.equal(videoLink('https://www.facebook.com/share/r/1AbC/'), 'https://www.facebook.com/share/r/1AbC/');
  for (const other of ['https://evil.com/instagram.com/x', 'https://notinstagram.com/reel/x', 'the dark knight', '']) assert.equal(videoLink(other), '');
});

test('a numbered list, as Instagram wraps it', () => {
  const said = films('cinephile on Instagram: "3 thrillers 🤯\n\n1. Shutter Island (2010)\n2. Prisoners\n3. Gone Girl - 9/10\n4. Up\n\nFollow for more! #movies #fyp"');
  assert.deepEqual(said.yes, ['Gone Girl', 'Prisoners', 'Shutter Island', 'Up']);
});

test('names in a sentence, a list with commas, a label and hashtags', () => {
  assert.deepEqual(films('Just watched Shutter Island and it is better than Inception!').yes, ['Inception', 'Shutter Island']);
  assert.deepEqual(films('watch this weekend: whiplash, talk to me and the prestige').yes, ['Talk to Me', 'The Prestige', 'Whiplash']);
  assert.deepEqual(films('1.2M views · 34K reactions | He had no idea 😱 Movie name: The Housemaid | Movie Recaps').yes, ['The Housemaid']);
  assert.deepEqual(films('😭 #interstellar #TheDarkKnight #edit').yes, ['Interstellar', 'The Dark Knight']);
  assert.deepEqual(films('😭 #thedarkknight').yes, ['The Dark Knight']);
});

test('everyday words aren’t films', () => {
  assert.deepEqual(films('Can you believe this? Watch till the end! Tell her. Grow Up. #fyp #love #home').yes, []);
  assert.deepEqual(films('we went Home to the Island').yes, []);
});

test('words read off a picture, also over two lines', () => {
  assert.deepEqual(films('', ['TOP 3 FILMS', '1. OLDBOY', 'THE DARK', 'KNIGHT RISES', '2:45']).yes, ['Oldboy', 'The Dark Knight Rises']);
});

test('what the three sites’ pages say', () => {
  const item = { desc: 'My top 3 #movies', stickersOnItem: [{ stickerText: ['1. Up (2009)', '2. Her\n3. Oldboy'] }], video: { cover: 'https://c.example/a', subtitleInfos: [{ Format: 'webvtt', Source: 'ASR', Url: 'https://c.example/b' }] } };
  const tiktok = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ __DEFAULT_SCOPE__: { 'webapp.app-context': {}, 'webapp.video-detail': { itemInfo: { itemStruct: item } } } })}</script>`;
  assert.deepEqual(readPage(tiktok), { caption: 'My top 3 #movies', lines: ['1. Up (2009)', '2. Her', '3. Oldboy'], cover: 'https://c.example/a', speech: 'https://c.example/b' });

  const instagram = readPage('<meta property="og:title" content="A on Instagram: &quot;Movie: Up&#x1f388;&quot;" /><meta property="og:description" content="9 likes" /><meta property="og:image" content="https://c.example/a?b=1&amp;c=2" />');
  assert.deepEqual(films(instagram.caption).yes, ['Up']);
  assert.equal(instagram.cover, 'https://c.example/a?b=1&c=2');

  const facebook = readPage('<meta property="og:title" content="312K views | Shutter Island explained | Looper" /><meta property="og:description" content="Shutter Island explained" />');
  assert.deepEqual(films(facebook.caption).yes, ['Shutter Island']);
  assert.deepEqual(readPage('<title>Instagram</title>'), { caption: '', lines: [], cover: '', speech: '' });
});

test('subtitles without their times', () => {
  assert.equal(spokenIn('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nNumber one is\n\n2\n00:00:02.000 --> 00:00:04.000\nShutter Island.\n'), 'Number one is Shutter Island.');
});
