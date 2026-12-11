import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caseMetrics, aggregate, gate } from '../src/retrieval/metrics.mjs';
import { run } from '../src/commands/retrieval.mjs';
import { loadConfig } from '../src/config.mjs';
import { sink, tempProject } from './helpers.mjs';

test('hit rate is not recall: one of four expected results is a hit and a recall of 0.25', () => {
  const m = caseMetrics(['a', 'b', 'c', 'd'], ['a', 'x', 'y', 'z', 'w', 'b']);
  assert.equal(m.hit5, true);
  assert.equal(m.recall5, 0.25);
  assert.equal(m.recall10, 0.5);
  assert.equal(m.rr, 1);
});

test('rank, reciprocal rank, precision@1 and zero results', () => {
  assert.deepEqual(caseMetrics(['b'], ['a', 'b']), { rank: 1, hit5: true, recall5: 1, recall10: 1, rr: 0.5, p1: false, zero: false });
  assert.equal(caseMetrics(['b'], []).zero, true);
  assert.equal(caseMetrics([], ['a']).recall5, 0);
});

test('aggregate reports the multi-result queries apart, where hit and recall diverge', () => {
  const rows = [{ expected: 1, ...caseMetrics(['a'], ['a']) }, { expected: 4, ...caseMetrics(['a', 'b', 'c', 'd'], ['a']) }];
  const m = aggregate(rows);
  assert.equal(m.hit_5, 1);
  assert.equal(m.recall_5, 0.625);
  assert.equal(m.multi_hit_5, 1);
  assert.equal(m.multi_recall_5, 0.25);
  assert.equal(aggregate([]).hit_5, 0);
});

test('the gate: a drop beyond tolerance fails, a rise in zero results fails, counts are ignored', () => {
  const base = { recall_5: 0.8, zero_result_rate: 0.1, cases: 10 };
  assert.deepEqual(gate({ recall_5: 0.79, zero_result_rate: 0.1, cases: 3 }, base), []);
  assert.deepEqual(gate({ recall_5: 0.77, zero_result_rate: 0.13, cases: 10 }, base), [
    'recall_5: 0.77 against 0.8 in the baseline', 'zero_result_rate: 0.13 against 0.1 in the baseline']);
});

test('ohc retrieval on the example passes its gate through the adapter', async () => {
  const config = loadConfig({ cwd: new URL('..', import.meta.url).pathname });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0, s.text());
  assert.match(s.text(), /multi_recall_5 +86\.7 %/);
});

test('ohc retrieval from a results file: baseline, then a regression fails', async () => {
  const golden = '{"id":"q1","query":"x","expected":["a","b"]}\n{"id":"q2","query":"y","expected":["c"]}\n';
  const { config, root } = tempProject({ 'g.jsonl': golden, 'good.jsonl': '{"id":"q1","results":["a","b"]}\n{"id":"q2","results":["c"]}\n',
    'bad.jsonl': '{"id":"q1","results":["a"]}\n{"id":"q2","results":[]}\n' }, { retrieval: { golden: 'g.jsonl', baseline: 'base.json' } });
  assert.equal(await run(['--results', 'good.jsonl'], { config, out: sink().out }), 2);
  assert.equal(await run(['--results', 'good.jsonl', '--write-baseline'], { config, out: sink().out }), 0);
  assert.equal(JSON.parse(readFileSync(`${root}/base.json`, 'utf8')).recall_5, 1);
  const s = sink();
  assert.equal(await run(['--results', 'bad.jsonl'], { config, out: s.out }), 1);
  assert.match(s.text(), /recall_5: 0\.25 against 1/);
  assert.equal(await run(['--results', 'bad.jsonl', '--no-gate', '--json'], { config, out: sink().out }), 0);
});

test('no results source is "could not measure"', async () => {
  const { config } = tempProject({ 'g.jsonl': '' }, { retrieval: { golden: 'g.jsonl' } });
  assert.equal(await run([], { config, out: sink().out }), 2);
});
