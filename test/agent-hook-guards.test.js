// Two commands an agent runs that cost it the session, refused before they run: removing the worktree its own shell
// is standing in (the shell's directory is gone, and every later command fails), and a bare sleep that spends a turn
// waiting instead of running the work in the background.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { decide, emit } from '../src/agent-hook.mjs';
import { loadConfig } from '../src/config.mjs';
import { tempProject } from './helpers.mjs';

const shell = (command, cwd) => ({ cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });

function setup(agentHook = {}) {
  const { root } = tempProject({ 'src/a.mjs': 'x\n' }, { agentHook: { watch: [], gate: null, protect: [], onStop: [], ...agentHook } });
  mkdirSync(`${root}/wt/inner`, { recursive: true });
  return { root, config: loadConfig({ cwd: root }) };
}

test('removing the worktree the shell stands in is refused, with how to do it from outside', async () => {
  const { root, config } = setup();
  for (const command of [`git worktree remove ${root}/wt`, 'git worktree remove --force .', `git -C ${root} worktree remove ../wt`]) {
    const cwd = command.includes('-C') ? `${root}/wt/inner` : `${root}/wt`;
    const r = await decide(shell(command.replace('../wt', `${root}/wt`), cwd), config);
    assert.match(r.deny ?? '', /your shell is inside .*wt/, command);
    assert.match(r.deny, /cd out of it first/);
  }
});

test('removing another worktree, or this one from outside, goes ahead', async () => {
  const { root, config } = setup();
  assert.equal((await decide(shell(`git worktree remove ${root}/wt`, root), config)).deny, undefined);
  assert.equal((await decide(shell(`git worktree remove ${root}/other`, `${root}/wt`), config)).deny, undefined);
  assert.equal((await decide(shell(`cd ${root} && git worktree remove ${root}/wt`, `${root}/wt`), config)).deny, undefined, 'it leaves first');
});

test('a bare sleep is refused; sleep inside a script or a loop is not this hook\'s business', async () => {
  const { root, config } = setup();
  for (const command of ['sleep 30', 'sleep 5 && git status', '  sleep 1.5; ls']) {
    assert.match((await decide(shell(command, root), config)).deny ?? '', /run it in the background/, command);
  }
  for (const command of ['until curl -s localhost:3000; do sleep 1; done', 'echo sleep 30', 'node sleep.js']) {
    assert.equal((await decide(shell(command, root), config)).deny, undefined, command);
  }
});

test('agentHook.guards turns each guard off', async () => {
  const { root, config } = setup({ guards: [] });
  assert.equal((await decide(shell('sleep 30', root), config)).deny, undefined);
  assert.equal((await decide(shell(`git worktree remove ${root}/wt`, `${root}/wt`), config)).deny, undefined);
});

test('a refusal reaches the agent as deny in Claude Code and in Codex', () => {
  for (const agent of [undefined, 'codex']) {
    const said = [];
    emit({ code: 0, message: '', deny: 'no' }, { hook_event_name: 'PreToolUse' }, { agent, out: (m) => said.push(JSON.parse(m)), err: () => {} });
    assert.deepEqual(said, [{ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' } }]);
  }
});

// Found by a Codex review of this change (30 Dec 2026): ways round the guards, and a refusal of something harmless.
test('the guards read what a shell is asked to run, as an argument list or as text for sh -c', async () => {
  const { root, config } = setup();
  const codex = (command, cwd) => ({ cwd, hook_event_name: 'PreToolUse', tool_name: 'shell', tool_input: { command } });
  assert.match((await decide(codex(['bash', '-lc', `git worktree remove --force ${root}/wt`], `${root}/wt`), config)).deny ?? '', /your shell is inside/);
  assert.match((await decide(codex(['bash', '-lc', 'sleep 30'], root), config)).deny ?? '', /background/);
  assert.match((await decide(shell(`bash -c "git worktree remove ${root}/wt"`, `${root}/wt`), config)).deny ?? '', /your shell is inside/);
});

test('quotes are read as the shell reads them', async () => {
  const { root, config } = setup();
  assert.match((await decide(shell(`git worktree remove --force "${root}/wt"`, `${root}/wt`), config)).deny ?? '', /your shell is inside/);
  assert.equal((await decide(shell(`echo "example; git worktree remove ${root}/wt ; done"`, `${root}/wt`), config)).deny, undefined, 'quoted text is not run');
  assert.equal((await decide(shell('git commit -m "wait; sleep 30"', root), config)).deny, undefined);
});

test('a cd that may not happen does not count as leaving', async () => {
  const { root, config } = setup();
  for (const command of [`cd /does-not-exist || git worktree remove ${root}/wt`, `cd /does-not-exist; git worktree remove ${root}/wt`]) {
    assert.match((await decide(shell(command, `${root}/wt`), config)).deny ?? '', /your shell is inside/, command);
  }
});

test('a bare sleep anywhere in the line is refused', async () => {
  const { root, config } = setup();
  assert.match((await decide(shell('pwd && sleep 30', root), config)).deny ?? '', /background/);
});

test('a worktree named by the end of its path, as Git allows, is the same worktree', async () => {
  const { root } = tempProject({ 'a.txt': 'x\n' }, { agentHook: { watch: [], gate: null, protect: [], onStop: [] } });
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
  git('worktree', 'add', '-q', `${root}/side/wt`);
  const config = loadConfig({ cwd: root });
  assert.match((await decide(shell('git worktree remove --force wt', `${root}/side/wt`), config)).deny ?? '', /your shell is inside/);
});

// Found by ohc review (30 Dec 2026): a line the guards could not read threw, and the throw skipped the protected-file ask.
test('a line the guards cannot read still asks before writing to a protected check', async () => {
  const { root, config } = setup({ protect: ['harness.config.json'] });
  const r = await decide(shell('git -C; echo x > harness.config.json', root), config);
  assert.match(r.ask ?? '', /harness\.config\.json, a protected check/);
});
