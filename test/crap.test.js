import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crapScore, crapRows, run } from '../src/commands/crap.mjs';
import { parseLcov } from '../src/coverage/lcov.mjs';
import { readBaseline } from '../src/ratchet.mjs';
import { sink, tempProject } from './helpers.mjs';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const project = () => tempProject({ 'test/fixtures/sample.mjs': fixture('sample.mjs'), 'sample.lcov': fixture('sample.lcov') },
  { sources: ['test/fixtures'], crap: { baseline: 'crap-baseline.json' } });

test('crapScore: fully covered is just the complexity; uncovered is c^2 + c', () => {
  assert.equal(crapScore(5, 1), 5);
  assert.equal(crapScore(5, 0), 30);
  assert.equal(crapScore(6, 0), 42);
});

test('crapRows ranks functions by CRAP using branch-aware coverage', () => {
  const { root, config } = project();
  const rows = crapRows([config.at('test/fixtures/sample.mjs')], parseLcov(fixture('sample.lcov'), root), root);
  assert.deepEqual(rows.map((r) => r.name), ['looped', 'branchy', 'looped/anonymous', 'simple']);
  assert.equal(rows[0].crap, 42);
  assert.equal(rows.at(-1).crap, 1);
});

test('ohc crap with --lcov lists the functions and fails when one is above the threshold', async () => {
  const { config } = project();
  const s = sink();
  assert.equal(await run(['--lcov', 'sample.lcov'], { config, out: s.out }), 1);
  assert.match(s.text(), /42\.0 {2}cc {3}6 {2}cov {3}0 % {2}test\/fixtures\/sample\.mjs:9 looped/);
  assert.equal(await run(['--lcov', 'sample.lcov', '--threshold', '50'], { config, out: sink().out }), 0);
});

test('ohc crap --ratchet: a new risky function fails until the baseline accepts it', async () => {
  const { config } = project();
  const s = sink();
  assert.equal(await run(['--lcov', 'sample.lcov', '--ratchet'], { config, out: s.out }), 1);
  assert.match(s.text(), /NEW above 30: test\/fixtures\/sample\.mjs looped \(42\)/);
  assert.equal(await run(['--lcov', 'sample.lcov', '--fix-baseline'], { config, out: sink().out }), 0);
  assert.deepEqual(readBaseline(config.at('crap-baseline.json')), { 'test/fixtures/sample.mjs looped': 42 });
  assert.equal(await run(['--lcov', 'sample.lcov', '--ratchet'], { config, out: sink().out }), 0);
});

test('ohc crap --json summarizes', async () => {
  const { config } = project();
  const s = sink();
  await run(['--lcov', 'sample.lcov', '--json'], { config, out: s.out });
  assert.deepEqual(JSON.parse(s.lines.log[0]), { functions: 4, over: 1, max: 42 });
});

test('a missing lcov file is "could not measure"', async () => {
  const { config } = project();
  assert.equal(await run(['--lcov', 'nope.lcov'], { config, out: sink().out }), 2);
});
