import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aboutOther } from '../scripts/ingest/wikipedia.mjs';

test("a film's article that leads elsewhere doesn't describe the film", () => {
  assert.ok(aboutOther('Boat (2007 film)', 'David Lynch', 'American filmmaker (1946–2025)'));
  assert.ok(aboutOther('2012: Ice Age', 'The Asylum', 'American film production company'));
  assert.ok(aboutOther('The Hollywood Matador', 'List of Woody Woodpecker cartoons', '', 'This is a list of animated cartoons that star Woody Woodpecker.'));
  assert.ok(!aboutOther('David Lynch', 'David Lynch', 'American filmmaker'), 'the article asked for');
  assert.ok(!aboutOther('Kaalapani (1996 film)', 'Kaalapaani', '1996 film by Priyadarshan'), 'the film under another spelling');
  assert.ok(!aboutOther('Q', 'Urga', '', 'Urga is a 1991 Russian drama film by the director Nikita Mikhalkov.'));
});
