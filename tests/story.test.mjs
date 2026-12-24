import test from 'node:test';
import assert from 'node:assert/strict';
import { storyOf } from '../web/js/story.js';

test('a description opens with the story, not with who made it', () => {
  const made = 'Interstellar is a 2014 science fiction drama film directed by Christopher Nolan, who co-wrote the screenplay with his brother, Jonathan Nolan. It features an ensemble cast led by Matthew McConaughey, J. K. Simmons and Michael Caine. ';
  const story = 'Set in a dystopian future where Earth is suffering from blight, the film follows a group of astronauts who search for a new home.';
  assert.equal(storyOf(made + story), story);
  const role = 'The film stars Amy Adams as Louise Banks, a linguist asked by the army to talk with visitors who have arrived on Earth.';
  assert.equal(storyOf(`Arrival is a 2016 American film directed by Denis Villeneuve. ${role}`), role);
  const named = 'The film stars Amy Adams as Louise Banks. She tells the army how to communicate with extraterrestrials who have arrived on Earth.';
  assert.equal(storyOf(`Arrival is a 2016 American film directed by Denis Villeneuve. ${named}`), named, 'with who "she" is');
});

test('a description that tells no story, or starts with it, stays whole', () => {
  for (const text of [
    'Prisoners is a 2013 American crime thriller film directed by Denis Villeneuve. The film has an ensemble cast including Hugh Jackman and Paul Dano.',
    'Dunkirk is a 2017 war film directed by Christopher Nolan that depicts the Dunkirk evacuation of World War II. It features an ensemble cast.',
    'A film is directed by someone well known. In the film,…',
    'It stars J. K. Simmons.', '',
  ]) assert.equal(storyOf(text), text);
});
