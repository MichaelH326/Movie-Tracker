import { test } from 'node:test';
import assert from 'node:assert/strict';
import { img } from '../scripts/mysql-rows.mjs';
import { aboutOther } from '../scripts/ingest/wikipedia.mjs';

test("a film's article that leads elsewhere doesn't describe the film", () => {
  assert.ok(aboutOther('Boat (2007 film)', 'David Lynch', 'American filmmaker (1946–2025)'));
  assert.ok(aboutOther('2012: Ice Age', 'The Asylum', 'American film production company'));
  assert.ok(aboutOther('The Hollywood Matador', 'List of Woody Woodpecker cartoons', '', 'This is a list of animated cartoons that star Woody Woodpecker.'));
  assert.ok(!aboutOther('David Lynch', 'David Lynch', 'American filmmaker'), 'the article asked for');
  assert.ok(!aboutOther('Kaalapani (1996 film)', 'Kaalapaani', '1996 film by Priyadarshan'), 'the film under another spelling');
  assert.ok(!aboutOther('Q', 'Urga', '', 'Urga is a 1991 Russian drama film by the director Nikita Mikhalkov.'));
});

test('thumbnails are asked for in a size Wikimedia draws', () => {
  const at = 'https://upload.wikimedia.org/wikipedia/commons/thumb/6/66/';
  assert.equal(img(`${at}M.tif/lossy-page1-400px-M.tif.jpg`), `${at}M.tif/lossy-page1-330px-M.tif.jpg`);
  assert.equal(img(`${at}12px-b.jpg/330px-12px-b.jpg`), `${at}12px-b.jpg/330px-12px-b.jpg`);
  assert.equal(img('https://thumb.wikimedia.org/wikipedia/commons/thumb/6/66/a.jpg/500px-a.jpg'), `${at}a.jpg/500px-a.jpg`);
  assert.equal(img(null), null);
});
