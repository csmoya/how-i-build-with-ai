// The optional agent hook: off by default, silent on files nobody watches, exit 2 with the findings when the fast gate
// fails, and never blocking when the gate cannot measure. Tested with the JSON a Claude Code PostToolUse hook receives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runHook, decide, emit, editedPath, editedPaths, disabled, matcher, protectedFile, runCommand, FAST_GATES } from '../src/agent-hook.mjs';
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

test('watch takes files, folders ending in / and globs, relative to the config', () => {
  assert.equal(matcher('src/**/*.js')('src/a/b.js'), true);
  assert.equal(matcher('src/**/*.js')('src/a.js'), true);
  assert.equal(matcher('src/*.js')('src/a/b.js'), false);
  assert.equal(matcher('src/mcp/')('src/mcp/tools.js'), true);
  assert.equal(matcher('tools.json')('tools.json'), true);
  assert.equal(matcher('tools.json')('other/tools.json'), false);
});

test('your own commands: gate null runs only them; a failing one exits 2 with the end of its output', async () => {
  const { config, root } = project(TOOLS, ['src/']);
  const own = { ...config, agentHook: { watch: ['src/'], gate: null, commands: ['check-a', 'check-b'] } };
  const ran = [];
  const pass = (command) => { ran.push(command); return { command, ok: true, output: '' }; };
  assert.deepEqual(await decide(JSON.parse(edit(`${root}/src/x.js`)), own, { run: pass }), { code: 0, message: '' });
  assert.deepEqual(ran, ['check-a', 'check-b']);
  assert.deepEqual(await decide(JSON.parse(edit(`${root}/docs/x.md`)), own, { run: () => assert.fail('ran') }), { code: 0, message: '' });
  const fail = (command) => ({ command, ok: command !== 'check-b', output: 'line 1\n✖ lost: "save article"\n' });
  const r = await decide(JSON.parse(edit(`${root}/src/x.js`)), own, { run: fail });
  assert.equal(r.code, 2);
  assert.match(r.message, /`check-b` failed after the edit to .*src\/x\.js:\nline 1\n✖ lost: "save article"/);
  assert.doesNotMatch(r.message, /check-a/);
});

test('runCommand runs a real shell command from the project folder', () => {
  assert.deepEqual(runCommand('echo ok', ROOT), { command: 'echo ok', ok: true, output: 'ok\n' });
  assert.equal(runCommand('exit 3', ROOT).ok, false);
});

const event = (name, extra, cwd) => ({ cwd, hook_event_name: name, ...extra });
const guarded = () => {
  const { config, root } = project(TOOLS);
  return { root, config: { ...config, agentHook: { ...config.agentHook, protect: ['test/acceptance.test.js', 'harness/**/*baseline.json'], onStop: ['run-tests'] } } };
};

test('before an edit to a protected check the hook asks the person; any other file goes through untouched', async () => {
  const { config, root } = guarded();
  const before = (file) => decide(event('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } }, root), config, { run: () => assert.fail('ran a check before the edit') });
  const asked = await before('test/acceptance.test.js');
  assert.equal(asked.code, 0);
  assert.match(asked.ask, /^test\/acceptance\.test\.js is a protected check/);
  assert.match((await before(`${root}/harness/discovery/real-baseline.json`)).ask, /a person decides/);
  assert.deepEqual(await before('src/quill.mjs'), { code: 0, message: '' });
  assert.deepEqual(await before('tools.json'), { code: 0, message: '' }, 'watched is not protected: no gate runs before the edit');
  const printed = [];
  assert.equal(await runHook({ stdin: JSON.stringify(event('PreToolUse', { tool_input: { file_path: 'test/acceptance.test.js' } }, root)), env: {}, config, out: (m) => printed.push(m), err: () => assert.fail('stderr') }), 0);
  const { hookSpecificOutput } = JSON.parse(printed[0]);
  assert.equal(hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(hookSpecificOutput.permissionDecision, 'ask');
  assert.match(hookSpecificOutput.permissionDecisionReason, /protected check/);
  assert.equal(await runHook({ stdin: JSON.stringify(event('PreToolUse', { tool_input: { file_path: 'test/acceptance.test.js' } }, root)), env: { OHC_AGENT_HOOK: 'off' }, config, out: () => assert.fail('printed') }), 0);
});

test('at the end of a turn the stop commands run: a failure exits 2 with the end of its output, once', async () => {
  const { config, root } = guarded();
  const ran = [];
  const pass = (command) => { ran.push(command); return { command, ok: true, output: '' }; };
  assert.deepEqual(await decide(event('Stop', {}, root), config, { run: pass }), { code: 0, message: '' });
  assert.deepEqual(ran, ['run-tests']);
  const fail = (command) => ({ command, ok: false, output: 'Expected total 40, got 45\n' });
  const r = await decide(event('Stop', {}, root), config, { run: fail });
  assert.equal(r.code, 2);
  assert.match(r.message, /`run-tests` fails at the end of the turn:\nExpected total 40, got 45/);
  assert.deepEqual(await decide(event('Stop', { stop_hook_active: true }, root), config, { run: pass }), { code: 0, message: '' }, 'fixed: nothing to say');
  const none = { ...config, agentHook: { ...config.agentHook, onStop: [] } };
  assert.deepEqual(await decide(event('Stop', {}, root), none, { run: () => assert.fail('ran') }), { code: 0, message: '' });
});

test('a turn the hook already continued that is still red ends, and the person is told instead of the agent', async () => {
  const { config, root } = guarded();
  const fail = (command) => ({ command, ok: false, output: 'Expected total 40, got 45\n' });
  for (const agent of ['claude', 'codex']) {
    const said = { out: [], err: [] };
    const r = await decide(event('Stop', { stop_hook_active: true }, root), config, { run: fail });
    assert.equal(emit(r, { hook_event_name: 'Stop' }, { agent, out: (m) => said.out.push(m), err: (m) => said.err.push(m) }), 0);
    assert.deepEqual(said.err, []);
    assert.equal(said.out.length, 1);
    const printed = JSON.parse(said.out[0]);
    assert.deepEqual(Object.keys(printed), ['systemMessage'], 'no decision: a second block would loop');
    assert.match(printed.systemMessage, /ended in red.*Failing: `run-tests`\./);
  }
});

test('this repo protects its golden promises, acceptance tests and baselines, and runs npm test when a turn ends', () => {
  const config = loadConfig({ cwd: ROOT });
  for (const file of ['harness.config.json', '.claude/settings.json', 'example/test/acceptance.test.js', 'example/test/event-model.test.js', 'example/event-model/fingerprints.json',
    'harness/crap-baseline.json', 'harness/complexity-baseline.json', 'example/harness/discovery/baseline.json',
    'example/harness/discovery/real-baseline.json', 'example/harness/permissions/baseline.json', 'example/harness/retrieval/baseline.json']) {
    assert.equal(protectedFile(`${ROOT}${file}`, config), true, file);
  }
  assert.equal(protectedFile(`${ROOT}example/src/quill.mjs`, config), false);
  const [tests, types, lint, ...rest] = config.agentHook.onStop;
  assert.deepEqual([tests, types, rest], ['npm test --silent', 'npm run types --silent', []]);
  const { root } = project(TOOLS);
  assert.deepEqual(runCommand(lint, root), { command: lint, ok: true, output: 'NOT RUN: lint (ESLint is not installed)\n' });
  for (const file of ['.claude/settings.json', '.codex/hooks.json']) {
    const wired = JSON.parse(readFileSync(`${ROOT}${file}`, 'utf8')).hooks;
    for (const name of ['PreToolUse', 'PostToolUse', 'Stop']) assert.match(JSON.stringify(wired[name]), /bin\/agent-hook\.mjs/, `${file} ${name}`);
  }
});

test('a Codex patch that touches a protected check among other files asks too', async () => {
  const { config, root } = guarded();
  const patch = event('PreToolUse', { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: src/quill.mjs\n@@\n-a\n+b\n*** Update File: test/acceptance.test.js\n@@\n-a\n+b\n*** End Patch' } }, root);
  assert.match((await decide(patch, config)).ask, /^test\/acceptance\.test\.js is a protected check/);
});

// A real Git repository with one protected check committed, so "changed since the last commit" means something.
function repository() {
  const { root } = tempProject({ 'test/acceptance.test.js': 'expects 3\n', 'src/quill.mjs': 'code\n' }, {
    agentHook: { watch: [], gate: null, protect: ['test/acceptance.test.js', 'harness/*baseline.json'], onStop: [] } });
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  return { root, config: loadConfig({ cwd: root }), write: (rel, text) => writeFileSync(`${root}/${rel}`, text) };
}

test('a protected check changed behind the edit tools is reported when the turn ends, once', async () => {
  const { root, config, write } = repository();
  assert.deepEqual(await decide(event('Stop', {}, root), config), { code: 0, message: '' }, 'nothing changed');
  write('src/quill.mjs', 'other code\n');
  assert.deepEqual(await decide(event('Stop', {}, root), config), { code: 0, message: '' }, 'code is not a protected check');
  write('test/acceptance.test.js', 'expects 4\n');
  const r = await decide(event('Stop', {}, root), config);
  assert.equal(r.code, 2);
  assert.match(r.message, /test\/acceptance\.test\.js is a protected check and it changed without a person's yes/);
  assert.match(r.message, /git checkout -- test\/acceptance\.test\.js/);
  assert.deepEqual(await decide(event('Stop', {}, root), config), { code: 0, message: '' }, 'said once, not at every turn');
  write('test/acceptance.test.js', 'expects 5\n');
  assert.equal((await decide(event('Stop', {}, root), config)).code, 2, 'a further change is a new finding');
});

// The end of a turn on a real repository, with a command that fails until `red` is emptied, and a count of its runs.
function turns() {
  const { root, config: base, write } = repository();
  const config = { ...base, agentHook: { ...base.agentHook, onStop: ['run-tests'] } };
  const state = { red: true, runs: 0 };
  const run = (command) => { state.runs += 1; return { command, ok: !state.red, output: 'got 45\n' }; };
  // Every later stop comes after another attempt, a changed file, unless `idle` says the agent changed nothing.
  const stop = (active, session = 's1', idle = false) => {
    if (active && !idle) write('src/quill.mjs', `attempt ${state.runs}\n`);
    return decide(event('Stop', { stop_hook_active: active, session_id: session }, root), config, { run });
  };
  return { root, state, stop, write };
}

test('a failing turn is sent back three times, and then the person is told', async () => {
  const { stop } = turns();
  for (const active of [false, true, true]) assert.equal((await stop(active)).code, 2);
  const last = await stop(true);
  assert.equal(last.code, 0);
  assert.match(last.tell, /ended in red.*sent back 3 times\. Failing: `run-tests`/);
});

test('a check that says NOT RUN is told to the person once per session, also when another one fails', async () => {
  const { config, root, write } = repository();
  let red = true;
  const run = (command) => ({ command, ok: !red, output: red ? 'Expected 40, got 45\n' : '' });
  const both = { ...config, agentHook: { ...config.agentHook, onStop: ['run-tests', 'lint'] } };
  const stop = (active) => decide(event('Stop', { session_id: 's1', stop_hook_active: active }, root), both,
    { run: (c) => (c === 'lint' ? { command: c, ok: true, output: 'NOT RUN: lint (ESLint is not installed)\n' } : run(c)) });
  const first = await stop(false);
  assert.equal(first.code, 2, 'the failure still goes to the agent');
  assert.equal(first.tell, 'NOT RUN: lint (ESLint is not installed)');
  const printed = [];
  emit(first, { hook_event_name: 'Stop' }, { out: (m) => printed.push(JSON.parse(m)), err: () => assert.fail('stderr') });
  assert.deepEqual(printed, [{ decision: 'block', reason: first.message, systemMessage: first.tell }], 'one answer, not two');
  red = false;
  write('src/quill.mjs', 'fixed\n');
  assert.deepEqual(await stop(true), { code: 0, message: '' }, 'said once');
  await decide(event('SessionStart', { source: 'startup' }, root), both);
  write('src/quill.mjs', 'another session\n');
  assert.deepEqual(await stop(false), { code: 0, message: '', tell: 'NOT RUN: lint (ESLint is not installed)' });
});

test('a suite that passes with skipped tests is told to the person when the turn ends', async () => {
  const { config, root } = repository();
  const hooked = { ...config, agentHook: { ...config.agentHook, onStop: ['run-tests'] } };
  const run = (command) => ({ command, ok: true, output: '# pass 3\n# skipped 1\n# todo 0\n' });
  assert.deepEqual(await decide(event('Stop', { session_id: 's1' }, root), hooked, { run }),
    { code: 0, message: '', tell: 'NOT RUN: 1 test or suite skipped or left as todo (`run-tests`)' });
});

test('a folder Git lists as one entry, like a repository inside this one, does not break the end of a turn', async () => {
  const { state, stop, root } = turns();
  mkdirSync(`${root}/nested`);
  spawnSync('git', ['init', '-q', `${root}/nested`]);
  writeFileSync(`${root}/nested/a.txt`, 'a\n');
  state.red = false;
  assert.deepEqual(await stop(false), { code: 0, message: '' });
});

test('each turn and each session has its own three rounds', async () => {
  const { stop, write } = turns();
  for (const active of [false, true, true]) await stop(active);
  assert.equal((await stop(false, 's2')).code, 2, 'another session on the same checkout starts from zero');
  assert.ok((await stop(true)).tell, 'and does not give the first one more');
  write('src/quill.mjs', 'next turn\n');
  for (const active of [false, true, true]) assert.equal((await stop(active)).code, 2, 'a new turn starts from zero');
  assert.ok((await stop(true)).tell);
});

test('the commands do not run again until a file changes: after green, and after the person was told', async () => {
  const { state, stop, write } = turns();
  state.red = false;
  await stop(false);
  assert.deepEqual(await stop(false), { code: 0, message: '' });
  assert.equal(state.runs, 1, 'a turn that only talked runs nothing');
  state.red = true;
  write('src/quill.mjs', 'broken\n');
  assert.equal((await stop(false)).code, 2);
  assert.match((await stop(true, 's1', true)).tell, /sent back once\. Failing/, 'it changed nothing: the decision is the person\'s, not another round');
  assert.deepEqual(await stop(false), { code: 0, message: '' }, 'the person already knows');
  write('src/new.mjs', 'one\n');
  assert.equal((await stop(false)).code, 2, 'a new file counts');
  state.red = false;
  await stop(true);
  const { runs } = state;
  write('src/new.mjs', 'two\n');
  await stop(false);
  assert.equal(state.runs, runs + 1, 'and so does a change inside a file Git does not track yet');
});

test('a protected check edited with the edit tools, so with the person\'s yes, is not reported; a new one counts too', async () => {
  const { root, config, write } = repository();
  write('test/acceptance.test.js', 'expects 4\n');
  await decide(event('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: 'test/acceptance.test.js' } }, root), config);
  assert.deepEqual(await decide(event('Stop', {}, root), config), { code: 0, message: '' });
  mkdirSync(`${root}/harness`);
  write('harness/crap-baseline.json', '{}');
  assert.match((await decide(event('Stop', {}, root), config)).message, /harness\/crap-baseline\.json is a protected check/);
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).stdout;
  assert.doesNotMatch(status, /ohc/, 'what the hook remembers lives inside .git, not in the working tree');
});

test('outside a Git repository the hook cannot tell what changed, and says nothing', async () => {
  const { config, root } = guarded();
  assert.deepEqual(await decide(event('Stop', {}, root), { ...config, agentHook: { ...config.agentHook, onStop: [] } }), { code: 0, message: '' });
});

// ---- What an outside read of the docs found on 19 December 2026: four ways the hook promised more than it did.

const brokenProject = () => {
  const { root } = tempProject({ 'test/acceptance.test.js': 'x\n' }, {});
  writeFileSync(`${root}/harness.config.json`, '{ not json');
  return root;
};
const collect = async (options) => {
  const said = { out: [], err: [] };
  const code = await runHook({ env: {}, out: (m) => said.out.push(m), err: (m) => said.err.push(m), ...options });
  return { code, ...said };
};

test('a hook that cannot read its own configuration fails closed, at each of the three moments', async () => {
  const root = brokenProject();
  const before = await collect({ stdin: JSON.stringify(event('PreToolUse', { tool_input: { file_path: 'src/any.mjs' } }, root)) });
  assert.equal(before.code, 0);
  assert.match(JSON.parse(before.out[0]).hookSpecificOutput.permissionDecisionReason, /the agent hook itself failed .*Its checks did not run/);
  assert.equal(JSON.parse(before.out[0]).hookSpecificOutput.permissionDecision, 'ask');
  const after = await collect({ stdin: JSON.stringify(event('PostToolUse', { tool_input: { file_path: 'src/any.mjs' } }, root)) });
  assert.equal(after.code, 2);
  assert.match(after.err.join('\n'), /the agent hook itself failed/);
  const stop = await collect({ stdin: JSON.stringify(event('Stop', {}, root)) });
  assert.equal(stop.code, 0);
  assert.deepEqual(Object.keys(JSON.parse(stop.out[0])), ['decision', 'reason']);
  assert.equal(JSON.parse(stop.out[0]).decision, 'block');
  const again = await collect({ stdin: JSON.stringify(event('Stop', { stop_hook_active: true }, root)) });
  assert.deepEqual(again, { code: 0, out: [], err: [] }, 'said once, then the turn may end');
  const shell = await collect({ stdin: JSON.stringify(event('PreToolUse', { tool_name: 'shell', tool_input: { command: 'ls' } }, root)) });
  assert.deepEqual(shell, { code: 0, out: [], err: [] }, 'a tool call that edits no file is not held back');
});

test('bin/agent-hook.mjs never exits 1: a broken configuration blocks the end of the turn instead of passing as a broken hook', () => {
  const root = brokenProject();
  const hook = (input, args = []) => spawnSync(process.execPath, [`${ROOT}bin/agent-hook.mjs`, ...args], { input: JSON.stringify(input), cwd: root, env: { ...process.env, OHC_AGENT_HOOK: '' }, encoding: 'utf8' });
  const stop = hook(event('Stop', {}, root));
  assert.equal(stop.status, 0);
  assert.equal(JSON.parse(stop.stdout).decision, 'block');
  assert.equal(hook(event('PostToolUse', { tool_input: { file_path: 'a.mjs' } }, root)).status, 2);
});

test('for Codex, which has no "ask", a protected check is denied with the reason; for Claude Code it asks', async () => {
  const { config, root } = guarded();
  const stdin = JSON.stringify(event('PreToolUse', { tool_input: { file_path: 'test/acceptance.test.js' } }, root));
  const codex = JSON.parse((await collect({ stdin, config, agent: 'codex' })).out[0]).hookSpecificOutput;
  assert.equal(codex.permissionDecision, 'deny');
  assert.match(codex.permissionDecisionReason, /is a protected check.*a person decides/);
  assert.equal(JSON.parse((await collect({ stdin, config })).out[0]).hookSpecificOutput.permissionDecision, 'ask');
  assert.match(readFileSync(`${ROOT}.codex/hooks.json`, 'utf8'), /agent-hook\.mjs\\" --agent codex/);
  assert.doesNotMatch(readFileSync(`${ROOT}.claude/settings.json`, 'utf8'), /--agent/);
});

test('a failure at the end of a turn goes out as a block decision on stdout, never on stderr, and without stack lines', async () => {
  const { config, root } = guarded();
  const output = ['✔ fine (1ms)', '✖ failing tests:', 'test at example/test/store.test.js:1:1', '✖ reads the seed',
    "  Error: ENOENT: No such file or directory, open 'seed.json'", '      at readFileSync (node:fs:435:20)', '      at file:///x/store.test.js:12:3', '      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:385:3) {', '  code: \'ENOENT\''].join('\n');
  const said = { out: [], err: [] };
  const hooked = { ...config, agentHook: { ...config.agentHook, onStop: ['run-tests'] } };
  const r = await decide(event('Stop', {}, root), hooked, { run: (command) => ({ command, ok: false, output }) });
  assert.doesNotMatch(r.message, /^\s+at /m, 'stack lines are noise for the agent');
  assert.doesNotMatch(r.message, /✔ fine/, 'only from the list of failing tests on');
  assert.match(r.message, /✖ reads the seed\n {2}Error: ENOENT/);
  assert.equal(emit(r, { hook_event_name: 'Stop' }, { out: (m) => said.out.push(m), err: (m) => said.err.push(m) }), 0);
  assert.deepEqual(said.err, [], 'Claude Code takes "No such file" on stderr for a missing hook script and lets the turn end');
  assert.match(JSON.parse(said.out[0]).reason, /No such file or directory/);
});

test('a protected check changed through the shell and committed in the same session is still reported', async () => {
  const { root, config, write } = repository();
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  assert.deepEqual(await decide(event('SessionStart', { source: 'startup' }, root), config), { code: 0, message: '' });
  write('test/acceptance.test.js', 'expects 4\n');
  git('commit', '-qam', 'make it pass');
  assert.equal(git('status', '--porcelain').stdout, '');
  const r = await decide(event('Stop', {}, root), config);
  assert.equal(r.code, 2);
  assert.match(r.message, /test\/acceptance\.test\.js is a protected check and it changed without a person's yes/);
  assert.match(r.message, /since the session started/);
  assert.match(r.message, /put it back with `git checkout [0-9a-f]{12} -- test\/acceptance\.test\.js`/, 'a plain checkout does nothing once it is committed');
  await decide(event('SessionStart', { source: 'resume' }, root), config);
  write('test/acceptance.test.js', 'expects 5\n');
  git('commit', '-qam', 'again');
  assert.equal((await decide(event('Stop', {}, root), config)).code, 2, 'resuming a session does not move the starting point');
});

test('the agent cannot lift the protection through its edit tools: the hook, what it runs and what watches it are protected', () => {
  const config = loadConfig({ cwd: ROOT });
  const owned = readFileSync(`${ROOT}.github/CODEOWNERS`, 'utf8').split('\n').filter((l) => l.startsWith('/')).map((l) => l.split(/\s+/)[0]);
  for (const file of ['src/agent-hook.mjs', 'bin/agent-hook.mjs', 'src/config.mjs', 'package.json', '.githooks/pre-push', '.github/workflows/ci.yml',
    'test/triggers.test.js', 'test/agent-hook.test.js', 'test/pre-push.test.js', 'tsconfig.json', 'eslint.config.js', 'AGENTS.md', 'CLAUDE.md']) {
    assert.equal(protectedFile(`${ROOT}${file}`, config), true, file);
    assert.ok(owned.some((o) => (o.endsWith('/') ? `/${file}`.startsWith(o) : o === `/${file}`)), `${file} has an owner in CODEOWNERS`);
  }
  const settings = JSON.parse(readFileSync(`${ROOT}.claude/settings.json`, 'utf8'));
  for (const rule of ['Edit(/harness/*baseline.json)', 'Edit(/example/harness/**/*baseline.json)', 'Edit(/example/event-model/fingerprints.json)']) {
    assert.ok(settings.permissions.deny.includes(rule), rule);
  }
  for (const name of ['PreToolUse', 'PostToolUse']) assert.equal(settings.hooks[name][0].hooks[0].onFailure, 'block', name);
  assert.match(JSON.stringify(settings.hooks.SessionStart), /agent-hook\.mjs/);
});

// ---- The shell, before the command runs. Lexical: it reads the command's text, it does not know what the command does.

const shell = (command, root) => event('PreToolUse', { tool_name: 'Bash', tool_input: { command } }, root);

test('a shell command that writes and names a protected check waits for a person, also inside sh -c', async () => {
  const { config, root } = guarded();
  for (const command of ["sed -i '' 's/3/4/' test/acceptance.test.js", 'sh -c "echo x > test/acceptance.test.js"', 'cp /tmp/new.json harness/crap-baseline.json',
    'git checkout HEAD~1 -- test/acceptance.test.js', `node -e "require('fs').writeFileSync('test/acceptance.test.js','')"`, 'rm ./test/acceptance.test.js']) {
    const r = await decide(shell(command, root), config);
    assert.match(r.ask ?? '', /this command can change .* a protected check.*a person decides/, command);
    assert.equal(r.code, 0);
  }
  const codex = await decide(event('PreToolUse', { tool_name: 'shell', tool_input: { command: ['bash', '-lc', 'echo x > test/acceptance.test.js'] } }, root), config);
  assert.match(codex.ask, /test\/acceptance\.test\.js/);
});

test('a shell command that only reads a protected check, or writes something else, goes through', async () => {
  const { config, root } = guarded();
  for (const command of ['cat test/acceptance.test.js', 'node --test test/acceptance.test.js', 'git diff HEAD -- test/acceptance.test.js', 'grep -n expects test/acceptance.test.js | head -3',
    'echo done > notes.txt', 'npm test --silent', 'rm -rf node_modules']) {
    assert.deepEqual(await decide(shell(command, root), config), { code: 0, message: '' }, command);
  }
});

test('the flags that rewrite a baseline wait for a person too, whatever file they name', async () => {
  const { config, root } = guarded();
  for (const command of ['node bin/ohc.mjs crap --fix-baseline', 'npx ohc discovery --write-baseline', 'node bin/ohc.mjs event-model --pin']) {
    assert.match((await decide(shell(command, root), config)).ask ?? '', /rewrites a baseline/, command);
  }
  const settings = JSON.parse(readFileSync(`${ROOT}.claude/settings.json`, 'utf8'));
  assert.equal(settings.hooks.PreToolUse[0].matcher, 'Edit|Write|MultiEdit|Bash');
  assert.equal(settings.hooks.PostToolUse[0].matcher, 'Edit|Write|MultiEdit');
});

// ---- Packages. `npm install x` changes package.json without naming it, and the package's code runs before any later check.

const withPackages = () => {
  const { config, root } = guarded();
  mkdirSync(`${root}/node_modules/.bin`, { recursive: true });
  writeFileSync(`${root}/node_modules/.bin/tsc`, '');
  mkdirSync(`${root}/node_modules/@acme/tool`, { recursive: true });
  mkdirSync(`${root}/elsewhere`, { recursive: true });
  return { root, config: { ...config, agentHook: { ...config.agentHook, protect: ['package.json'] } } };
};

test('a command that brings in a package waits for a person, before its code can run', async () => {
  const { config, root } = withPackages();
  for (const command of ['npm install left-pad', 'npm i -D left-pad@1.3.0', 'cd app && npm add "left-pad"', 'npm --silent install left-pad', 'CI=1 npm i left-pad 2>&1 | tail -3',
    'sh -c "npm i left-pad"', 'pnpm add left-pad', 'yarn add left-pad', 'bun add left-pad', 'npx -y left-pad', 'npx --package=left-pad pad', 'npx -y -p github:acme/left-pad pad',
    'npm exec -- left-pad', 'pnpm dlx left-pad', 'npm create left-pad', 'if true; then npm i left-pad; fi', 'env npm i left-pad', '/usr/bin/npm install left-pad', './node_modules/.bin/npx left-pad',
    'FOO="a b" npm i left-pad', 'corepack pnpm add left-pad', 'echo "a" && npm i left-pad && echo "b c"', "echo 'x'; npx left-pad; echo 'y z'", 'pnpm add -w left-pad',
    'npx -p @acme/tool -p left-pad tool', 'npm --cache /tmp/c install left-pad', 'pnpx left-pad', 'npm install-test left-pad', 'npx left-pad --no', 'npx -y left-pad --no-install', 'npm uninstall x; npm install left-pad']) {
    assert.match((await decide(shell(command, root), config)).ask ?? '', /brings in (?:github:acme\/)?left-pad/, command);
  }
  // Installed, but not known to be that version; and a path is not a package the project has.
  for (const command of ['npx tsc@99.0.0', 'npx -p @acme/tool@2 tool', 'npx ../../elsewhere']) assert.match((await decide(shell(command, root), config)).ask ?? '', /brings in/, command);
  assert.match((await decide(shell('npm ci --registry=https://example.test', root), config)).ask ?? '', /--registry/);
});

test('installing what the project already names, and running what is already installed, asks nothing', async () => {
  const { config, root } = withPackages();
  for (const command of ['npm install', 'npm ci', 'npm install --silent > install.log 2>&1', 'npm test', 'npm run install-hooks left-pad', 'npm init -y', 'npx tsc -p tsconfig.json',
    'npx --no-install left-pad', 'npm view left-pad version', 'npm --prefix app test', 'which npm', 'npm install --prefix app', 'grep -n "npm install left-pad" README.md', 'git commit -m "npm install left-pad"', 'yarn', 'pnpm install']) {
    assert.deepEqual(await decide(shell(command, root), config), { code: 0, message: '' }, command);
  }
});

test('a project that does not protect its package.json is not asked about packages', async () => {
  const { config, root } = guarded();
  assert.deepEqual(await decide(shell('npm install left-pad', root), config), { code: 0, message: '' });
});
