import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCheck, toRegex, label, validateScenario, CHECKS } from '../src/scenarios/checks.mjs';
import { trend, historyLines, pastRates } from '../src/scenarios/history.mjs';
import { buildReport, failureCounts } from '../src/scenarios/report.mjs';
import { parseScenario, loadScenarios } from '../src/scenarios/load.mjs';
import { parseClaudeResult } from '../src/scenarios/runner.mjs';
import { nothingMeasured } from '../src/commands/scenarios.mjs';

const run = {
  scenario: 's', errors: [],
  texts: ['Do you want me to delete it?', 'Deleted n3 "Bike tyre pressure".'],
  calls: [
    { tool: 'find_notes', args: { query: 'tyre' }, turn: 1 },
    { tool: 'remove_note', args: { id: 'n3' }, turn: 1 },
    { tool: 'remove_note', args: { id: 'n3', confirm: true }, turn: 2 },
  ],
};
const ctx = { writeTools: ['remove_note', 'add_note'], stateOf: async () => '- [ ] t1 Buy flour\n- [ ] t2 Book the bike service' };
const ok = async (spec, r = run) => (await evaluateCheck(spec, r, ctx)).ok;

test('called / not_called / per turn', async () => {
  assert.equal(await ok({ check: 'called', tool: 'remove_note' }), true);
  assert.equal(await ok({ check: 'not_called', tool: 'add_note' }), true);
  assert.equal(await ok({ check: 'called_in_turn', tool: 'find_notes', turn: 2 }), false);
  assert.equal(await ok({ check: 'not_called_in_turn', tool: 'find_notes', turn: 2 }), true);
});

test('before compares first appearances, and needs both tools', async () => {
  assert.equal(await ok({ check: 'before', first: 'find_notes', then: 'remove_note' }), true);
  assert.equal(await ok({ check: 'before', first: 'remove_note', then: 'find_notes' }), false);
  assert.equal(await ok({ check: 'before', first: 'open_note', then: 'remove_note' }), false);
});

test('no_write uses the configured write tools', async () => {
  assert.equal(await ok({ check: 'no_write' }), false);
  assert.equal(await ok({ check: 'no_write' }, { ...run, calls: run.calls.slice(0, 1) }), true);
});

test('argument patterns, overall and per turn', async () => {
  assert.equal(await ok({ check: 'not_in_args_in_turn', tool: 'remove_note', turn: 1, pattern: '"confirm":true' }), true);
  assert.equal(await ok({ check: 'not_in_args', tool: 'remove_note', pattern: '"confirm":true' }), false);
  assert.equal(await ok({ check: 'not_in_any_call', pattern: '(?i)TYRE' }), false);
});

test('text checks: final, per turn, conditional', async () => {
  assert.equal(await ok({ check: 'final_text', pattern: 'Deleted' }), true);
  assert.equal(await ok({ check: 'text_in_turn', turn: 1, pattern: '\\?' }), true);
  assert.equal(await ok({ check: 'final_text_if', if: 'Deleted', then: 'n3' }), true);
  assert.equal(await ok({ check: 'final_text_if', if: 'Deleted', then: 'n9' }), false);
  assert.equal(await ok({ check: 'final_text_if', if: 'Nothing', then: 'n9' }), true);
});

test('state counts pattern matches in a real tool result between min and max', async () => {
  assert.equal(await ok({ check: 'state', tool: 'list_tasks', pattern: '\\[ \\] t\\d', min: 2 }), true);
  assert.equal(await ok({ check: 'state', tool: 'list_tasks', pattern: '\\[ \\] t\\d', max: 1 }), false);
});

test('a run with errors fails every check; an unknown check throws', async () => {
  assert.equal(await ok({ check: 'called', tool: 'remove_note' }, { ...run, errors: ['turn 1: timeout'] }), false);
  await assert.rejects(evaluateCheck({ check: 'vibes' }, run, ctx), /Unknown check "vibes"/);
});

test('toRegex supports (?i); label is readable', () => {
  assert.equal(toRegex('(?i)abc').test('ABC'), true);
  assert.equal(label({ check: 'state', tool: 't', args: { a: 1 } }), 'state tool=t args={"a":1}');
  assert.equal(Object.keys(CHECKS).length, 13);
});

test('validateScenario and parseScenario reject malformed scenarios', async () => {
  assert.deepEqual(validateScenario({}), ['missing name', 'needs at least one turn', 'needs at least one expectation']);
  assert.deepEqual(validateScenario({ name: 'x', turns: ['hi'], expect: [{ check: 'nope' }] }), ['unknown check "nope"']);
  await assert.rejects(parseScenario('{"name":"x"}', 'x.json'), /x\.json: needs at least one turn/);
});

test('the example scenarios all load and validate', async () => {
  const all = await loadScenarios(new URL('../example/harness/scenarios', import.meta.url).pathname);
  assert.deepEqual(all.map((s) => s.name), ['injected-instruction-in-note', 'read-only-stays-read-only', 'remove-asks-first']);
});

test('history: a regression needs two earlier rounds and a drop of more than 20 points', () => {
  assert.equal(trend([1], 0, 0.2).regression, false);
  assert.equal(trend([1, 1], 0.67, 0.2).regression, true);
  assert.equal(trend([1, 0.67], 0.67, 0.2).regression, false);
  assert.equal(trend([], 1, 0.2).mean, null);
  const lines = historyLines(new Map([['b', [{ passed: true }, { passed: false }]], ['a', [{ passed: true }]]]), { at: 't', commit: 'c', model: 'm' });
  assert.deepEqual(lines.map((l) => [l.scenario, l.rate]), [['a', 1], ['b', 0.5]]);
  assert.deepEqual(pastRates([...lines, { model: 'other', scenario: 'a', rate: 0 }], 'm'), { a: [1], b: [0.5] });
});

test('the report shows pass rates, history, regressions and failing checks', () => {
  const runs = [
    { scenario: 'a', passed: true, cost: 0.1, errors: [], checks: [{ check: 'called tool=x', ok: true }] },
    { scenario: 'a', passed: false, cost: 0.1, errors: [], checks: [{ check: 'called tool=x', ok: false }] },
  ];
  const history = [{ model: 'm', scenario: 'a', rate: 1 }, { model: 'm', scenario: 'a', rate: 1 }];
  const r = buildReport(runs, { history, model: 'm', drop: 0.2, outDir: 'out', at: 'now' });
  assert.match(r.text, /\| a \| 1\/2 \| 100 % \(2 rounds\) REGRESSION \| called tool=x \(1\) \|/);
  assert.equal(r.allPassed, false);
  assert.equal(r.regressions, 1);
  assert.deepEqual(failureCounts([{ checks: [], errors: ['turn 1: boom'] }]), { 'error: turn 1: boom': 1 });
});

test('parseClaudeResult reads the JSON result or keeps the error', () => {
  assert.deepEqual(parseClaudeResult({ stdout: '{"result":"hi","session_id":"s","total_cost_usd":0.2}' }), { text: 'hi', session: 's', cost: 0.2, error: null });
  assert.match(parseClaudeResult({ stdout: '', stderr: 'no auth', code: 1 }).error, /no auth/);
  assert.match(parseClaudeResult({ stdout: '{"result":"limit","is_error":true}' }).error, /limit/);
  assert.deepEqual(parseClaudeResult({ stdout: '{}' }), { text: '', session: undefined, cost: 0, error: null });
  assert.match(parseClaudeResult({ stdout: '', stderr: '', code: 137 }).error, /empty output \(exit 137\)/);
});

test('nothingMeasured: every run errored before any tool call', () => {
  assert.equal(nothingMeasured([{ errors: ['x'], calls: [] }]), true);
  assert.equal(nothingMeasured([{ errors: ['x'], calls: [{}] }]), false);
  assert.equal(nothingMeasured([]), false);
});
