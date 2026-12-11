// Layer 2 for Quill: rules that must hold for any input, not just the examples someone thought of. A seeded generator
// keeps it dependency-free and reproducible; fast-check does the same job with shrinking if you prefer a library.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool, emptyState } from '../src/quill.mjs';
import { searchNotes, tokenize } from '../src/search.mjs';

const RUNS = Number(process.env.PROPERTY_RUNS ?? 200);

function generator(seed) {
  let x = seed >>> 0 || 1;
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 2 ** 32; };
  const pick = (list) => list[Math.floor(next() * list.length)];
  const ALPHABET = 'abcdefghijklmnopqrstuvwxyz ÁéÑ-_.,!?0123456789\n\t';
  const word = () => Array.from({ length: 1 + Math.floor(next() * 9) }, () => pick(ALPHABET)).join('');
  return { next, pick, word, text: () => Array.from({ length: Math.floor(next() * 8) }, word).join(' ') };
}

const forAll = (property) => { for (let i = 1; i <= RUNS; i++) property(generator(i), i); };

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
