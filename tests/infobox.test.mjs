import test from 'node:test';
import assert from 'node:assert/strict';
import { dayIn, minutesIn, namesIn, secondsMeant, settled, yearSaid } from '../scripts/ingest/infobox.mjs';

test('running times are read from the ways Wikipedia writes them', () => {
  for (const [text, minutes] of [
    ['180 minutes<ref name="BBFC">{{cite web|title=Oppenheimer (15)|length=12 minutes}}</ref>', 180], ['{{Duration|h=2|m=28}}', 148], ['{{duration|m=95}}', 95], ['{{duration|1|44|0}}', 104],
    ['2 hours 12 minutes', 132], ['2 hours', 120], ['1h 40m', 100], ['{{Plainlist|\n* 117 minutes (theatrical)\n* 142 minutes (director\'s cut)\n}}', 117], ['95&nbsp;min.', 95],
    ['90–95 minutes', 90], ['', 0], ['unknown', 0], ['8 reels', 0], ['12000 minutes', 0],
  ]) assert.equal(minutesIn(text), minutes, text);
});

test('a short film of 635 minutes was measured in seconds', () => {
  const is = (runtime, overview) => secondsMeant({ runtime, overview });
  assert.ok(is(635, 'Big Buck Bunny is a 2008 animated comedy short film by the Blender Institute.'));
  assert.ok(!is(566, 'Shoah is a 1985 French documentary film about the Holocaust.'));
  assert.ok(!is(210, 'It is a 2011 anthology film consisting of ten short films.'));
  assert.ok(!is(25, 'La Jetée is a 1962 French short film.'));
});

test('names are read from the lists Wikipedia writes', () => {
  for (const [text, names] of [
    ['{{Plainlist|\n* [[Gael García Bernal]]\n* [[Vicky Krieps]]<ref>{{cite web|title=A, B}}</ref>\n* [[Alex Wolff (actor)|Alex Wolff]]\n}}', ['Gael García Bernal', 'Vicky Krieps', 'Alex Wolff']],
    ['{{ubl|[[James Franco]]|Amy Sedaris}}', ['James Franco', 'Amy Sedaris']], ['[[Lü Yanting]]<br />Joseph Cao<br/>Han Mo', ['Lü Yanting', 'Joseph Cao', 'Han Mo']],
    ['[[Eric André]] (voice)', ['Eric André']], ['<!-- per poster -->', []], ['', []], ['* 12 residents', []],
  ]) assert.deepEqual(namesIn(text), names, text);
});

test('the first release day of several', () => {
  for (const [text, day] of [
    ['{{Film date|1982|6|25}}', '1982-06-25'], ['{{Film date|df=y|2022|07|25|[[Fantasia Festival|Fantasia]]|2023|1|13|United States|ref1=<ref>{{cite web|date=2020}}</ref>}}', '2022-07-25'],
    ['{{Start date|1957|04|10}}', '1957-04-10'], ['{{Film date|1946}}', ''], ['1946', ''], ['', ''],
  ]) assert.equal(dayIn(text), day, text);
});

test('the article settles when a film came out', () => {
  assert.equal(yearSaid('My Left Foot: The Story of Christy Brown is a 1989 biographical film.'), 1989);
  assert.equal(yearSaid('Arrival is a film set in 1989.'), 0);
  assert.deepEqual(settled({ year: 1982, date: '1982' }, 1982, '1982-06-25'), { year: 1982, date: '1982-06-25' });
  assert.deepEqual(settled({ year: 2003, date: '2003' }, 2004, '2004-01-19'), { year: 2004, date: '2004-01-19' });
  assert.deepEqual(settled({ year: 1979, date: '1979-04-07' }, 1989, ''), { year: 1989, date: '1989' });
  assert.deepEqual(settled({ year: 1950, date: '1950' }, 0, '1949-02-03'), { year: 1949, date: '1949-02-03' });
  assert.equal(settled({ year: 1975, date: '1975' }, 0, '1999-02-04'), null, 'a release much later is another one');
  assert.equal(settled({ year: 1999, date: '1999-03-31' }, 1999, '1999-03-24'), null);
});
