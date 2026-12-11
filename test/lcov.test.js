import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseLcov, lcovTotals, rangeCoverage } from '../src/coverage/lcov.mjs';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const text = readFileSync(new URL('./fixtures/sample.lcov', import.meta.url), 'utf8');
const record = parseLcov(text, ROOT).get(resolve(ROOT, 'test/fixtures/sample.mjs'));

test('parseLcov keys records by absolute path and reads DA and BRDA ("-" is 0 hits)', () => {
  assert.equal(record.lines.get(2), 3);
  assert.equal(record.lines.get(7), 0);
  assert.deepEqual(record.branches.at(-1), [9, 0]);
});

test('lcovTotals sums the summary lines', () => {
  assert.deepEqual(lcovTotals(text), { linesFound: 20, linesHit: 6, branchesFound: 9, branchesHit: 5 });
});

test('a fully covered range is 1; a file with no record is 0', () => {
  assert.equal(rangeCoverage(record, 1, 3), 1);
  assert.equal(rangeCoverage(undefined, 1, 3), 0);
});

test('with branches, coverage is the lower of line and branch coverage', () => {
  // lines 4-8: 3 of 5 hit (0.6); branches: 4 of 7 hit (0.571)
  assert.equal(rangeCoverage(record, 4, 8), 4 / 7);
});

test('the long-line trap: every line hit, a branch never taken, so coverage is not 100 %', () => {
  const longLine = parseLcov('SF:x.js\nDA:1,1\nDA:2,1\nBRDA:1,0,0,1\nBRDA:2,1,0,1\nBRDA:2,2,0,0\nend_of_record\n', '/').get('/x.js');
  assert.equal(rangeCoverage(longLine, 1, 2), 2 / 3);
});
