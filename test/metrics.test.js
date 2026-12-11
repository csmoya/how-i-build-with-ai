import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mutationScore, run } from '../src/commands/metrics.mjs';
import { sink, tempProject } from './helpers.mjs';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

test('mutationScore: killed and timed-out over everything that could have been killed', () => {
  const report = { files: { 'a.js': { mutants: [{ status: 'Killed' }, { status: 'Timeout' }, { status: 'Survived' }, { status: 'NoCoverage' }, { status: 'Ignored' }] } } };
  assert.deepEqual(mutationScore(report), { pct: 50, mutants: 4 });
  assert.equal(mutationScore({ files: {} }), null);
});

test('ohc metrics appends one trend line with coverage, CRAP, complexity, mutation and size', async () => {
  const { config } = tempProject({
    'test/fixtures/sample.mjs': fixture('sample.mjs'), 'sample.lcov': fixture('sample.lcov'),
    'reports/mutation/mutation.json': { files: { 'x.js': { mutants: [{ status: 'Killed' }, { status: 'Survived' }] } } },
  }, { sources: ['test/fixtures'] });
  const s = sink();
  assert.equal(await run(['--lcov', 'sample.lcov'], { config, out: s.out }), 0);
  const row = JSON.parse(readFileSync(config.at('harness/metrics.jsonl'), 'utf8').trim());
  assert.equal(row.lines_pct, 30);
  assert.equal(row.branches_pct, 55.6);
  assert.equal(row.crap_over, 1);
  assert.equal(row.crap_max, 42);
  assert.equal(row.cc_max, 7);
  assert.deepEqual(row.mutation, { pct: 50, mutants: 2 });
  assert.equal(row.largest_file_lines, 21);
});

test('--dry-run prints without appending', async () => {
  const { config } = tempProject({ 'test/fixtures/sample.mjs': fixture('sample.mjs'), 'sample.lcov': fixture('sample.lcov') }, { sources: ['test/fixtures'] });
  const s = sink();
  await run(['--lcov', 'sample.lcov', '--dry-run'], { config, out: s.out });
  assert.equal(JSON.parse(s.lines.log[0]).mutation, null);
  assert.throws(() => readFileSync(config.at('harness/metrics.jsonl')));
});
