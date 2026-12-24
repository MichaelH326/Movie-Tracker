import test from 'node:test';
import assert from 'node:assert/strict';
import { characterName } from '../scripts/ingest/characters.mjs';

test('role names read as English, or are left out', () => {
  for (const [given, expected] of [
    ['Edmond Dantès', 'Edmond Dantès'], ['Le Chiffre', 'Le Chiffre'], ['himself', 'Self'], ['Himself - Witness', 'Self'], ['additional voices', 'Additional voices'],
    ['the Narrator', 'The Narrator'], ["al'Lan Mandragoran", "al'Lan Mandragoran"], ['von Trapp', 'von Trapp'],
    ['le juge', ''], ["l'inspecteur de police", ''], ['pielęgniarka', ''], ['браконьер', ''], ['清掃局員', ''], ['tbd', ''], ['http://www.wikidata.org/.well-known/genid/5', ''], ['', ''], [undefined, ''],
  ]) assert.equal(characterName(given), expected, given);
});
