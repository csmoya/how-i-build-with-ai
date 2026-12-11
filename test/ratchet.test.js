import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worstByKey, compareToBaseline, readBaseline, writeBaseline, describeComparison } from '../src/ratchet.mjs';

test('worstByKey keeps the worst value per key, rounded to one decimal', () => {
  const rows = [{ k: 'a', v: 31.04 }, { k: 'a', v: 40.26 }, { k: 'b', v: 12 }];
  assert.deepEqual(worstByKey(rows, (r) => r.k, (r) => r.v), { a: 40.3, b: 12 });
});

test('compareToBaseline: new entries and worse entries fail; improved ones are reported', () => {
  const r = compareToBaseline({ a: 40, b: 50, c: 31 }, { a: 40, b: 45, d: 33 });
  assert.deepEqual(r.added, [['c', 31]]);
  assert.deepEqual(r.worse, [['b', 45, 50]]);
  assert.deepEqual(r.improved, ['d']);
  assert.equal(r.failed, true);
  assert.deepEqual(describeComparison(r, 30), ['NEW above 30: c (31)', 'WORSE: b (45 -> 50)']);
});

test('slack absorbs small noise', () => {
  assert.equal(compareToBaseline({ a: 40.4 }, { a: 40 }, 0.5).failed, false);
  assert.equal(compareToBaseline({ a: 40.6 }, { a: 40 }, 0.5).failed, true);
});

test('baselines round-trip, sorted; a missing baseline is empty', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ohc-')), 'b.json');
  assert.deepEqual(readBaseline(path), {});
  writeBaseline(path, 30, { z: 1, a: 2 });
  assert.deepEqual(Object.keys(readBaseline(path)), ['a', 'z']);
});
