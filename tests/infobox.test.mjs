import test from 'node:test';
import assert from 'node:assert/strict';
import { minutesIn } from '../scripts/ingest/infobox.mjs';

test('running times are read from the ways Wikipedia writes them', () => {
  for (const [text, minutes] of [
    ['180 minutes<ref name="BBFC">{{cite web|title=Oppenheimer (15)|length=12 minutes}}</ref>', 180], ['{{Duration|h=2|m=28}}', 148], ['{{duration|m=95}}', 95], ['{{duration|1|44|0}}', 104],
    ['2 hours 12 minutes', 132], ['2 hours', 120], ['1h 40m', 100], ['{{Plainlist|\n* 117 minutes (theatrical)\n* 142 minutes (director\'s cut)\n}}', 117], ['95&nbsp;min.', 95],
    ['90–95 minutes', 90], ['', 0], ['unknown', 0], ['8 reels', 0], ['12000 minutes', 0],
  ]) assert.equal(minutesIn(text), minutes, text);
});
