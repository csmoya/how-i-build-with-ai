// `ohc branches`: every branch that is still there is either finished (and then it goes) or open for a reason someone
// wrote down. A branch nobody can explain is a task that stopped at 90 %.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tempProject } from './helpers.mjs';
import { run } from '../src/commands/branches.mjs';
import { inspect } from '../src/branches.mjs';
import { decide } from '../src/agent-hook.mjs';
import { loadConfig } from '../src/config.mjs';

function repository(extra = {}) {
  const { root } = tempProject({ 'src/code.mjs': 'one\n' }, { agentHook: { watch: [], branches: true }, ...extra });
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  const write = (rel, text) => { mkdirSync(dirname(`${root}/${rel}`), { recursive: true }); writeFileSync(`${root}/${rel}`, text); };
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base');
  const branch = (name, file = `src/${name}.mjs`) => { git('checkout', '-qb', name, 'main'); write(file, `${name}\n`); git('add', '-A'); git('commit', '-qm', name); git('checkout', '-q', 'main'); };
  const reasons = (map) => { write('harness/open-branches.json', JSON.stringify(map)); git('add', '-A'); git('commit', '-qm', 'reasons'); };
  const ohc = async (...argv) => {
    const said = [];
    const code = await run(argv, { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    return { code, text: said.join('\n') };
  };
  return { root, git, write, branch, reasons, ohc, config: () => loadConfig({ cwd: root }) };
}

test('only the base branch: nothing to say, exit 0', async () => {
  const r = await repository().ohc();
  assert.equal(r.code, 0);
  assert.match(r.text, /Branches · 0 besides main · 0 to delete · 0 without a reason/);
});

test('a branch with work that is not in the base and no reason fails, with how old it is and what to do', async () => {
  const { branch, ohc } = repository();
  branch('half-done');
  const r = await ohc('--today', '2026-12-19');
  assert.equal(r.code, 1);
  assert.match(r.text, /NO REASON {2}half-done · 1 commit not in main · last commit \d{4}-\d{2}-\d{2}/);
  assert.match(r.text, /finish it, or say why it stays open in harness\/open-branches\.json/);
});

test('a reason on record lets it live until its date; after the date it is open again', async () => {
  const { branch, reasons, ohc } = repository();
  branch('waiting');
  reasons({ waiting: { why: 'waiting for the pricing decision', until: '2026-12-31' } });
  const alive = await ohc('--today', '2026-12-19');
  assert.equal(alive.code, 0);
  assert.match(alive.text, /open {7}waiting · waiting for the pricing decision · until 2026-12-31/);
  const late = await ohc('--today', '2027-01-02');
  assert.equal(late.code, 1);
  assert.match(late.text, /EXPIRED {4}waiting · its reason ran out on 2026-12-31/);
});

test('a reason needs a why and a date: one without them is not a reason', async () => {
  const { branch, reasons, ohc } = repository();
  branch('vague');
  reasons({ vague: { why: '' } });
  assert.match((await ohc('--today', '2026-12-19')).text, /NO REASON {2}vague/);
});

test('a merged branch is to delete, also when it was squashed; --prune deletes those and nothing else', async () => {
  const { git, branch, ohc } = repository();
  branch('merged'); branch('squashed'); branch('alive');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'merged');
  git('merge', '-q', '--squash', 'squashed'); git('commit', '-qm', 'squash');
  const r = await ohc('--today', '2026-12-19');
  assert.equal(r.code, 1);
  assert.match(r.text, /DELETE {5}merged · nothing in it that main does not have/);
  assert.match(r.text, /DELETE {5}squashed/);
  assert.match(r.text, /NO REASON {2}alive/);
  const pruned = await ohc('--prune', '--today', '2026-12-19');
  assert.match(pruned.text, /deleted merged, squashed/);
  assert.deepEqual(git('branch', '--format=%(refname:short)').stdout.trim().split('\n').sort(), ['alive', 'main']);
});

test('the branch that is checked out is never deleted, and a reason for a branch that is gone is reported', async () => {
  const { git, branch, reasons, ohc } = repository();
  branch('here');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'here');
  reasons({ 'long-gone': { why: 'x', until: '2027-01-01' } });
  git('checkout', '-q', 'here'); git('merge', '-q', 'main');
  const r = await ohc('--prune', '--today', '2026-12-19');
  assert.match(r.text, /GONE {7}long-gone · its reason is still in harness\/open-branches\.json/);
  assert.match(git('branch').stdout, /\* here/);
});

test('--report lists and never fails; --remote reads the branches of origin too', async () => {
  const { branch, ohc, git, root } = repository();
  branch('half-done');
  assert.equal((await ohc('--report', '--today', '2026-12-19')).code, 0);
  git('update-ref', 'refs/remotes/origin/left-behind', 'half-done');
  git('branch', '-qD', 'half-done');
  assert.match((await ohc('--remote', '--today', '2026-12-19')).text, /NO REASON {2}origin\/left-behind/);
  assert.deepEqual(inspect(loadConfig({ cwd: root }), { today: '2026-12-19' }).branches, []);
});

test('the agent hook says it once when a turn ends on a branch with work and no reason; with a reason it says nothing', async () => {
  const { git, branch, reasons, config, root } = repository();
  branch('feature');
  git('checkout', '-q', 'feature');
  const stop = () => decide({ cwd: root, hook_event_name: 'Stop' }, config());
  const first = await stop();
  assert.equal(first.code, 2);
  assert.match(first.message, /This turn ends on the branch feature, with 1 commit that is not in main and no reason on record/);
  assert.match(first.message, /what is left to finish it.*harness\/open-branches\.json/s);
  assert.deepEqual(await stop(), { code: 0, message: '' }, 'once per branch');
  git('checkout', '-q', 'main'); branch('explained');
  reasons({ explained: { why: 'review on Monday', until: '2099-01-01' } });
  git('checkout', '-q', 'explained'); git('merge', '-q', 'main');
  assert.deepEqual(await stop(), { code: 0, message: '' });
});

test('on the base branch, or with agentHook.branches off, the hook says nothing about branches', async () => {
  const { branch, config, root, git } = repository({ agentHook: { watch: [] } });
  branch('feature');
  assert.deepEqual(await decide({ cwd: root, hook_event_name: 'Stop' }, config()), { code: 0, message: '' });
  git('checkout', '-q', 'feature');
  assert.deepEqual(await decide({ cwd: root, hook_event_name: 'Stop' }, config()), { code: 0, message: '' });
});
