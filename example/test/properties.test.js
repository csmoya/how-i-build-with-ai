// Layer 2 for Quill: rules that must hold for any input, not just the examples someone thought of. The seeded generator
// and its shrinking are in property.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool, emptyState } from '../src/quill.mjs';
import { searchNotes, tokenize } from '../src/search.mjs';
import { forAll } from './property.mjs';

test('the generator covers the range from its first value on, so no property runs on empty input every time', () => {
  const firsts = [];
  forAll((g) => firsts.push(Math.floor(g.next() * 10)));
  assert.equal(new Set(firsts).size, 10, `first values seen: ${[...new Set(firsts)].sort().join(' ')}`);
});

test('search returns only notes from the corpus, without repeats, never more than the limit', () => {
  forAll((g, i) => {
    const notes = Array.from({ length: Math.floor(g.next() * 10) }, (_, j) => ({ id: `n${j}`, title: g.text(), body: g.text(), tags: [g.word()] }));
    const limit = 1 + Math.floor(g.next() * 6);
    const hits = searchNotes(notes, g.text(), limit);
    assert.ok(hits.length <= limit, `run ${i}`);
    assert.equal(new Set(hits.map((h) => h.id)).size, hits.length, `run ${i}`);
    for (const h of hits) assert.ok(notes.includes(h), `run ${i}`);
  });
});

test('tokenize is idempotent on its own output', () => {
  forAll((g, i) => {
    const once = tokenize(`${g.text()} ${g.pick(['ands', 'hows', 'cats', 'glass'])}`);
    assert.deepEqual(tokenize(once.join(' ')), once, `run ${i}`);
  });
});

test('a note that was added can always be found by a word of its title', () => {
  forAll((g, i) => {
    const s = emptyState();
    const title = `${g.word()} ${g.word()}`;
    const r = callTool(s, 'add_note', { title, body: g.text() || 'x' });
    const words = tokenize(title);
    if (r.isError || !words.length) return;
    const hits = callTool(s, 'find_notes', { query: words[0] }).structuredContent.hits.map((h) => h.id);
    assert.ok(hits.includes(r.structuredContent.id), `run ${i}: "${title}"`);
  });
});

// A slow search written from the documented rule alone (title 3, tag 2, body 1 per distinct query word; best first, newest
// first on a tie), sharing only tokenize with the real one. Easy to read, so easy to trust.
function slowSearch(notes, query, limit) {
  const words = [];
  for (const w of tokenize(query)) if (!words.includes(w)) words.push(w);
  const scored = [];
  for (let i = notes.length - 1; i >= 0; i--) {
    let score = 0;
    for (const w of words) {
      if (tokenize(notes[i].title).includes(w)) score += 3;
      if (tokenize(notes[i].tags.join(' ')).includes(w)) score += 2;
      if (tokenize(notes[i].body).includes(w)) score += 1;
    }
    if (score > 0) scored.push({ id: notes[i].id, score });
  }
  const ranked = [];
  while (scored.length && ranked.length < limit) {
    let best = 0;
    for (let j = 1; j < scored.length; j++) if (scored[j].score > scored[best].score) best = j;
    ranked.push(scored.splice(best, 1)[0].id);
  }
  return ranked;
}

// Notes over a small vocabulary, so queries and notes really share words and ties really happen.
const VOCABULARY = ['invoice', 'garden', 'meeting', 'budget', 'recipe', 'travel', 'notes', 'plan'];
const smallCorpus = (g) => Array.from({ length: Math.floor(g.next() * 10) }, (_, j) => ({
  id: `n${j}`, title: `${g.pick(VOCABULARY)} ${g.pick(VOCABULARY)}`, body: `${g.pick(VOCABULARY)} ${g.word()}`, tags: [g.pick(VOCABULARY)] }));

test('the search agrees with a slow one written from the rule: same notes, same order', () => {
  forAll((g, i) => {
    const notes = smallCorpus(g);
    const query = `${g.pick(VOCABULARY)} ${g.pick(VOCABULARY)} ${g.word()}`;
    const limit = 1 + Math.floor(g.next() * 6);
    assert.deepEqual(searchNotes(notes, query, limit).map((n) => n.id), slowSearch(notes, query, limit), `run ${i}: "${query}" limit ${limit}`);
  });
});

// The pair of "never more than the limit": a search that returned nothing would pass that one too.
test('with room under the limit, every note that shares a word with the query comes back and no other does', () => {
  forAll((g, i) => {
    const notes = smallCorpus(g);
    const word = g.pick(VOCABULARY);
    const [stemmed] = tokenize(word);
    const sharing = notes.filter((n) => tokenize(`${n.title} ${n.body} ${n.tags.join(' ')}`).includes(stemmed)).map((n) => n.id).sort();
    assert.deepEqual(searchNotes(notes, word, notes.length + 1).map((n) => n.id).sort(), sharing, `run ${i}: "${word}"`);
  });
});

test('a failing property is reported on the smallest input that still fails, not on the one that was drawn', () => {
  const lists = [];
  const noLongWordAfterThree = (g) => {
    const list = Array.from({ length: Math.floor(g.next() * 10) }, () => g.word());
    lists.push(list);
    assert.ok(!list.slice(3).some((w) => w.length > 4), JSON.stringify(list));
  };
  assert.throws(() => forAll(noLongWordAfterThree), (/** @type {any} */ error) => {
    assert.match(error.message, /^\["a","a","a","aaaaa"\]\n\(the smallest failing input found: run \d+ drew \d+ numbers, this one \d+\)$/);
    return true;
  });
  assert.ok(lists.some((l) => l.length > 4), 'the input that was drawn was bigger');
  assert.doesNotThrow(() => forAll((g) => assert.ok(g.next() < 1)));
});
