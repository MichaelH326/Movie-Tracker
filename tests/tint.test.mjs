import test from 'node:test';
import assert from 'node:assert/strict';
import { keyOf, oklch, tintOf } from '../web/js/tint.js';
import ready from '../web/js/tints.js';

test('a poster has one color key at every size', () => {
  const full = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Alien_poster.jpg';
  const small = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Alien_poster.jpg/330px-Alien_poster.jpg';
  assert.equal(keyOf(full), keyOf(small));
  assert.notEqual(keyOf(full), keyOf(full.replace('Alien', 'Aliens')));
});

test('the strongest color wins, and a gray picture has none', () => {
  const px = (...colors) => colors.flatMap(([r, g, b, n]) => Array.from({ length: n }, () => [r, g, b, 255])).flat();
  const [hue, chroma] = tintOf(px([20, 20, 20, 80], [200, 30, 30, 15], [40, 60, 200, 5]));
  assert.ok(Math.abs(hue - oklch(200, 30, 30).h) < 2);
  assert.ok(chroma > 0.1);
  assert.deepEqual(tintOf(px([0, 0, 0, 50], [128, 128, 128, 50], [255, 255, 255, 50])), [0, 0]);
});

test('the colors read ahead of time are all usable', () => {
  for (const [key, [hue, chroma]] of ready) assert.ok(/^[0-9a-z]+$/.test(key) && hue >= 0 && hue <= 360 && chroma >= 0 && chroma < 0.4, key);
});
