// Layer 1 for Quill's search: tokenizing and ranking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, scoreNote, searchNotes } from '../src/search.mjs';

const notes = [
  { id: 'a', title: 'Bread hydration', body: 'water over flour', tags: ['baking'] },
  { id: 'b', title: 'Bike tyres', body: 'pressure before rides', tags: ['bike'] },
  { id: 'c', title: 'Starter', body: 'feed the bread starter', tags: [] },
];

test('tokenize lowercases, strips accents and plurals, drops stopwords and short words', () => {
  assert.deepEqual(tokenize('The Café TYRES and an ox'), ['cafe', 'tyre']);
  assert.deepEqual(tokenize('glass'), ['glass']);
  assert.deepEqual(tokenize(undefined), []);
});

test('a title word outweighs a tag word, which outweighs a body word', () => {
  assert.equal(scoreNote(notes[0], ['bread']), 3);
  assert.equal(scoreNote(notes[0], ['baking']), 2);
  assert.equal(scoreNote(notes[0], ['water']), 1);
  assert.equal(scoreNote(notes[0], ['bread', 'water', 'baking']), 6);
});

test('searchNotes ranks by score, then newest first, and respects the limit', () => {
  assert.deepEqual(searchNotes(notes, 'bread').map((n) => n.id), ['a', 'c']);
  assert.deepEqual(searchNotes(notes, 'bread', 1).map((n) => n.id), ['a']);
  assert.deepEqual(searchNotes(notes, 'nothing here'), []);
});

test('ties keep the newest note first', () => {
  const tied = [{ id: 'old', title: 'x', body: 'kettle', tags: [] }, { id: 'new', title: 'y', body: 'kettle', tags: [] }];
  assert.deepEqual(searchNotes(tied, 'kettle').map((n) => n.id), ['new', 'old']);
});
