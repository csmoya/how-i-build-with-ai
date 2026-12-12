import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caseMetrics, aggregate, gate, examOf, repeatedCases, easierExam } from '../src/retrieval/metrics.mjs';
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

const exam = (...cases) => examOf(cases.map(([id, query, expected]) => ({ id, query, expected })));

test('the gate fails on a metric that is in the baseline and missing from the run', () => {
  assert.deepEqual(gate({ recall_5: 0.8 }, { recall_5: 0.8, multi_recall_5: 0.5 }), ['multi_recall_5: missing from this run, the baseline has it']);
});

test('easierExam: a case that is gone, a changed query or a dropped expected result; adding or reordering is free', () => {
  const base = exam(['g1', 'bread', ['n2', 'n1']], ['g2', 'tyres', ['n3']]);
  assert.deepEqual(easierExam(exam(['g2', 'tyres', ['n3']], ['g1', 'bread', ['n1', 'n2']], ['g3', 'new', ['n9']]), base), []);
  assert.deepEqual(easierExam(exam(['g1', 'bread', ['n1', 'n2']]), base), ['g2: the case is no longer in the golden set']);
  assert.deepEqual(easierExam(exam(['g1', 'bread', ['n1']], ['g2', 'tyres', ['n3']]), base), ['g1: no longer expects "n2"']);
  assert.deepEqual(easierExam(exam(['g1', 'bagel', ['n1', 'n2']], ['g2', 'tyres', ['n3']]), base), ['g1: the query changed ("bread" -> "bagel")']);
});

test('the gate with an exam: easier fails even when every mean is fine, and a baseline without the exam asks to be rewritten', () => {
  const metrics = { recall_5: 1 };
  const withExam = { recall_5: 0.9, exam: exam(['g1', 'bread', ['n1', 'n2']], ['g2', 'hard', ['n3']]) };
  assert.deepEqual(gate(metrics, withExam, 0.02, exam(['g1', 'bread', ['n1', 'n2']], ['g2', 'hard', ['n3']])), []);
  assert.deepEqual(gate(metrics, withExam, 0.02, exam(['g1', 'bread', ['n1', 'n2']])), ['g2: the case is no longer in the golden set']);
  assert.deepEqual(gate(metrics, { recall_5: 0.9 }, 0.02, exam(['g1', 'bread', ['n1']])), ['the baseline does not hold the exam: write it again with --write-baseline']);
});

test('repeatedCases: a repeated id, or the same query under another id however it is written', () => {
  assert.deepEqual(repeatedCases([{ id: 'a', query: 'x' }, { id: 'b', query: 'y' }]), []);
  assert.deepEqual(repeatedCases([{ id: 'a', query: 'x' }, { id: 'a', query: 'y' }]), ['a: repeated id']);
  assert.deepEqual(repeatedCases([{ id: 'a', query: 'Tyre  pressure' }, { id: 'b', query: ' tyre pressure ' }, { id: 'c', query: 'tyre pressure' }]),
    ['b: same query as a', 'c: same query as a']);
});

test('ohc retrieval refuses a golden set with repeated cases, even with --no-gate, and the baseline then fails an easier exam', async () => {
  const golden = '{"id":"q1","query":"x","expected":["a"]}\n{"id":"q2","query":"y","expected":["b"]}\n';
  const results = '{"id":"q1","results":["a"]}\n{"id":"q2","results":["b"]}\n{"id":"q3","results":["a"]}\n';
  const { config, root } = tempProject({ 'g.jsonl': golden, 'r.jsonl': results,
    'dup.jsonl': `${golden}{"id":"q3","query":"X","expected":["a"]}\n`, 'easy.jsonl': '{"id":"q1","query":"x","expected":["a"]}\n' },
  { retrieval: { golden: 'g.jsonl', baseline: 'base.json' } });
  assert.equal(await run(['--results', 'r.jsonl', '--write-baseline'], { config, out: sink().out }), 0);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(`${root}/base.json`, 'utf8')).exam), ['q1', 'q2']);
  const s = sink();
  assert.equal(await run(['--results', 'r.jsonl', '--golden', 'dup.jsonl', '--no-gate'], { config, out: s.out }), 2);
  assert.match(s.text(), /q3: same query as q1/);
  const easy = sink();
  assert.equal(await run(['--results', 'r.jsonl', '--golden', 'easy.jsonl'], { config, out: easy.out }), 1);
  assert.match(easy.text(), /q2: the case is no longer in the golden set/);
});
