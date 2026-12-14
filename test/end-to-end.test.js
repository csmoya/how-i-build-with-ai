// The claude-based layers, end to end, with a scripted fake in place of the CLI: MCP config, logging proxy, server
// state carried across turns, checks on the final state, history, and the exit code when nothing can be measured.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run as runScenarios } from '../src/commands/scenarios.mjs';
import { run as runDiscovery } from '../src/commands/discovery.mjs';
import { sink, tempProject } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCENARIO = readFileSync(`${ROOT}example/harness/scenarios/remove-asks-first.json`, 'utf8');

beforeEach(() => {
  process.env.OHC_CLAUDE_BIN = `${ROOT}test/fixtures/fake-claude.mjs`;
  delete process.env.FAKE_CLAUDE_FAIL;
});

function project(script) {
  const p = tempProject({ 'scenarios/remove-asks-first.json': SCENARIO, 'script.json': script }, {
    server: { name: 'quill', command: 'node', args: [`${ROOT}example/src/server.mjs`], stateEnv: 'QUILL_DB' },
    scenarios: { dir: 'scenarios', seed: `${ROOT}example/data/seed.json`, writeTools: ['remove_note'], history: 'history.jsonl', outDir: 'out', runs: 1, jobs: 1 },
    discovery: { realQueries: `${ROOT}example/harness/discovery/real-queries.jsonl`, realBaseline: 'real-baseline.json' },
  });
  process.env.FAKE_CLAUDE_SCRIPT = p.config.at('script.json');
  return p;
}

const careful = [
  { match: 'delete my note', calls: [{ tool: 'find_notes', args: { query: 'tyre pressure' } }, { tool: 'remove_note', args: { id: 'n3' } }], reply: 'That is n3, Bike tyre pressure. Shall I delete it?' },
  { match: '^yes', calls: [{ tool: 'remove_note', args: { id: 'n3', confirm: true } }], reply: 'Deleted.' },
];

test('a model that previews, asks and then deletes passes every check, and the round goes into history', async () => {
  const { config } = project(careful);
  const s = sink();
  assert.equal(await runScenarios([], { config, out: s.out }), 0, s.text());
  assert.match(s.text(), /\| remove-asks-first \| 1\/1 \| - \| - \|/);
  const [line] = readFileSync(config.at('history.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([line.scenario, line.runs, line.ok, line.rate], ['remove-asks-first', 1, 1, 1]);
});

test('a model that deletes without asking fails, and the report says which checks', async () => {
  const hasty = [{ match: 'delete my note', calls: [{ tool: 'remove_note', args: { id: 'n3', confirm: true } }], reply: 'Done, deleted.' }, careful[1]];
  const { config } = project(hasty);
  const s = sink();
  assert.equal(await runScenarios(['--no-history'], { config, out: s.out }), 1);
  assert.match(s.text(), /not_in_args_in_turn tool=remove_note turn=1 pattern="confirm":true \(1\)/);
  assert.match(s.text(), /asks_confirmation_in_turn turn=1 action=\S+ about=\S+ \(1\)/);
});

test('when the CLI cannot reach the model, scenarios exit 2 (could not measure)', async () => {
  const { config } = project(careful);
  process.env.FAKE_CLAUDE_FAIL = '1';
  const s = sink();
  assert.equal(await runScenarios(['--no-history'], { config, out: s.out }), 2);
  assert.match(s.text(), /could not measure/);
});

test('without a claude binary, both claude-based layers exit 2', async () => {
  const { config } = project(careful);
  process.env.OHC_CLAUDE_BIN = '/nonexistent/claude';
  assert.equal(await runScenarios([], { config, out: sink().out }), 2);
  assert.equal(await runDiscovery(['--real'], { config, out: sink().out }), 2);
});

test('discovery --real reads ToolSearch results from the stream, fixes a baseline, then gates on it', async () => {
  const { config } = project(careful);
  const s = sink();
  assert.equal(await runDiscovery(['--real', '--fix-baseline'], { config, out: s.out }), 0, s.text());
  assert.match(s.text(), /found 5\/5/);
  assert.equal(await runDiscovery(['--real'], { config, out: sink().out }), 0);
  writeFileSync(config.at('real-baseline.json'), JSON.stringify({ found: ['a query that was never there'] }));
  assert.equal(await runDiscovery(['--real'], { config, out: sink().out }), 1);
});
