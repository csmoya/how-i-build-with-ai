// The optional agent hook: off by default, silent on files nobody watches, exit 2 with the findings when the fast gate
// fails, and never blocking when the gate cannot measure. Tested with the JSON a Claude Code PostToolUse hook receives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runHook, decide, editedPath, editedPaths, disabled, FAST_GATES } from '../src/agent-hook.mjs';
import { loadConfig } from '../src/config.mjs';
import { TOOLS } from '../example/src/tools.mjs';
import { tempProject } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const edit = (file, cwd = ROOT) => JSON.stringify({ cwd, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file } });

// A project whose tool list is a file, so a test can break it without touching the example.
function project(tools, watch = ['tools.json']) {
  return tempProject({ 'tools.json': { tools } }, {
    server: { name: 'quill' }, agentHook: { watch, gate: 'discovery' },
    discovery: { toolsFile: 'tools.json', queries: `${ROOT}example/harness/discovery/queries.jsonl`, baseline: `${ROOT}example/harness/discovery/baseline.json` } });
}

const tidier = TOOLS.map((t) => (t.name === 'add_note' ? { ...t, description: 'Save a new note to Quill.', _meta: { 'anthropic/searchHint': 'save note' } } : t));

test('off unless asked: OHC_AGENT_HOOK=off returns 0 without reading anything', async () => {
  assert.equal(disabled({ OHC_AGENT_HOOK: 'off' }), true);
  assert.equal(disabled({}), false);
  const { config, root } = project(tidier);
  assert.equal(await runHook({ stdin: edit(`${root}/tools.json`), env: { OHC_AGENT_HOOK: 'OFF' }, config, err: () => assert.fail('printed') }), 0);
});

test('an edit to a file nobody watches runs nothing', async () => {
  const { config, root } = project(tidier);
  assert.deepEqual(await decide(JSON.parse(edit(`${root}/notes.md`)), config), { code: 0, message: '' });
  assert.deepEqual(await decide({}, config), { code: 0, message: '' });
  assert.equal(editedPath({ cwd: '/a', tool_input: { file_path: 'b/c.js' } }), '/a/b/c.js');
});

test('an edit to a watched file that loses a query exits 2 and hands the loss back on stderr', async () => {
  const { config, root } = project(tidier);
  const said = [];
  assert.equal(await runHook({ stdin: edit('tools.json', root), env: {}, config, err: (m) => said.push(m) }), 2);
  assert.match(said.join('\n'), /ohc discovery failed after the edit to .*tools\.json/);
  assert.match(said.join('\n'), /lost: "write this down" -> no tool at all/);
});

test('a Codex patch edit: the watched file is found among the patch headers and the loss is handed back', async () => {
  const { config, root } = project(tidier);
  const patch = (files) => JSON.stringify({ cwd: root, hook_event_name: 'PostToolUse', tool_name: 'apply_patch',
    tool_input: { command: ['*** Begin Patch', ...files.map((f) => `*** Update File: ${f}\n@@\n-a\n+b`), '*** End Patch'].join('\n') } });
  assert.deepEqual(editedPaths(JSON.parse(patch(['notes.md', 'tools.json']))), [`${root}/notes.md`, `${root}/tools.json`]);
  assert.deepEqual(editedPaths({ cwd: '/a', tool_input: '*** Add File: b.js\n+x' }), ['/a/b.js']);
  assert.deepEqual(await decide(JSON.parse(patch(['notes.md'])), config), { code: 0, message: '' });
  const said = [];
  assert.equal(await runHook({ stdin: patch(['notes.md', 'tools.json']), env: {}, config, err: (m) => said.push(m) }), 2);
  assert.match(said.join('\n'), /lost: "write this down" -> no tool at all/);
});

test('a passing gate is silent; a gate that cannot measure never blocks; only fast gates run', async () => {
  const { config, root } = project(TOOLS);
  assert.deepEqual(await decide(JSON.parse(edit(`${root}/tools.json`)), config), { code: 0, message: '' });
  const blind = { ...config, discovery: { ...config.discovery, baseline: `${root}/missing.json` } };
  assert.match((await decide(JSON.parse(edit(`${root}/tools.json`)), blind)).message, /could not measure; not blocking/);
  const slow = { ...config, agentHook: { ...config.agentHook, gate: 'scenarios' } };
  assert.deepEqual(await decide(JSON.parse(edit(`${root}/tools.json`)), slow), { code: 0, message: 'ohc agent hook: "scenarios" is not a fast gate; nothing was run.' });
  assert.equal(FAST_GATES.includes('scenarios'), false);
});

test('bin/agent-hook.mjs on this repo: stdin in, exit code out, and the example tool contract passes', () => {
  const config = loadConfig({ cwd: ROOT });
  assert.ok(config.agentHook.watch.includes('example/src/tools.mjs'));
  const hook = (input, env = {}) => spawnSync(process.execPath, [`${ROOT}bin/agent-hook.mjs`], { input, cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(hook(edit(`${ROOT}example/src/tools.mjs`)).status, 0);
  assert.equal(hook(edit(`${ROOT}README.md`)).status, 0);
  assert.equal(hook('not json').status, 0);
  assert.equal(hook(edit(`${ROOT}example/src/tools.mjs`), { OHC_AGENT_HOOK: 'off' }).status, 0);
});
