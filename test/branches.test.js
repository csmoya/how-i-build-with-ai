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
import { decide, emit } from '../src/agent-hook.mjs';
import { forgeOf, fromGitHub, fromGitLab, pullRequests } from '../src/forge.mjs';
import { loadConfig } from '../src/config.mjs';

function repository(extra = {}) {
  const { root } = tempProject({ 'src/code.mjs': 'one\n' }, { agentHook: { watch: [], branches: true }, ...extra });
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  const write = (rel, text) => { mkdirSync(dirname(`${root}/${rel}`), { recursive: true }); writeFileSync(`${root}/${rel}`, text); };
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base');
  const branch = (name, file = `src/${name}.mjs`) => { git('checkout', '-qb', name, 'main'); write(file, `${name}\n`); git('add', '-A'); git('commit', '-qm', name); git('checkout', '-q', 'main'); };
  const reasons = (map) => { write('harness/open-branches.json', JSON.stringify(map)); git('add', '-A'); git('commit', '-qm', 'reasons'); };
  let prs;
  const ohc = async (...argv) => {
    const said = [];
    const code = await run(argv, { prs, config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    return { code, text: said.join('\n') };
  };
  return { root, git, write, branch, reasons, ohc, forge: (list) => { prs = () => list; }, config: () => loadConfig({ cwd: root }) };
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
  assert.match(pruned.text, /deleted merged \([0-9a-f]{7}\), squashed \([0-9a-f]{7}\)/);
  assert.match(pruned.text, /git branch <name> <commit> brings one back/);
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

// --- What the forge knows: a pull or merge request per branch -------------------------------------------------------

const pr = (branch, state, number = 7) => new Map([[branch, { number, state, url: `https://example.com/pr/${number}` }]]);

test('--prs: a branch whose request was closed without merging says so, and still needs a reason or to go', async () => {
  const { branch, forge, ohc } = repository();
  branch('turned-down');
  forge(pr('turned-down', 'closed'));
  const r = await ohc('--prs', '--today', '2026-12-19');
  assert.equal(r.code, 1);
  assert.match(r.text, /REJECTED {3}turned-down · #7 was closed without merging · 1 commit not in main/);
  assert.match(r.text, /1 closed without merging/);
});

test('--prs: an open request is shown and is not a reason by itself; with a reason the line carries both', async () => {
  const { branch, reasons, forge, ohc } = repository();
  branch('in-review');
  forge(pr('in-review', 'open', 12));
  assert.match((await ohc('--prs', '--today', '2026-12-19')).text, /NO REASON {2}in-review · 1 commit not in main · last commit \S+ · #12 open/);
  reasons({ 'in-review': { why: 'review on Monday', until: '2026-12-22', who: 'the reviewer' } });
  const r = await ohc('--prs', '--today', '2026-12-19');
  assert.equal(r.code, 0);
  assert.match(r.text, /open {7}in-review · review on Monday · until 2026-12-22 · waiting on the reviewer · 1 behind main · #12 open/);
});

test('--prs: a merged request with commits after it is not finished, and the line says the request was merged', async () => {
  const { branch, forge, ohc } = repository();
  branch('more-after');
  forge(pr('more-after', 'merged', 3));
  assert.match((await ohc('--prs', '--today', '2026-12-19')).text, /NO REASON {2}more-after · .* · #3 merged, with work after it/);
});

test('--prs when the forge cannot be read is "could not measure", not a pass; without --prs the forge is never asked', async () => {
  const { branch, forge, ohc } = repository();
  branch('x');
  forge(null);
  const r = await ohc('--prs', '--today', '2026-12-19');
  assert.equal(r.code, 2);
  assert.match(r.text, /could not read pull or merge requests/);
  assert.doesNotMatch((await ohc('--today', '2026-12-19')).text, /could not read/);
});

test('the forge is told apart by the remote, and both answers become the same three states', () => {
  assert.equal(forgeOf('https://github.com/someone/repo.git'), 'github');
  assert.equal(forgeOf('git@gitlab.com:group/repo.git'), 'gitlab');
  assert.equal(forgeOf('git@gitlab.example.org:group/repo.git'), 'gitlab');
  assert.equal(forgeOf('https://example.com/repo.git'), null);
  const hub = fromGitHub([{ number: 1, state: 'CLOSED', headRefName: 'a', url: 'u1' }, { number: 4, state: 'OPEN', headRefName: 'a', url: 'u4' }, { number: 2, state: 'MERGED', headRefName: 'b', url: 'u2' }]);
  assert.deepEqual(hub.get('a'), { number: 4, state: 'open', url: 'u4' }, 'the latest request of a branch wins');
  assert.equal(hub.get('b').state, 'merged');
  const lab = fromGitLab([{ iid: 9, state: 'opened', source_branch: 'a', web_url: 'w' }, { iid: 5, state: 'closed', source_branch: 'c', web_url: 'x' }]);
  assert.deepEqual(lab.get('a'), { number: 9, state: 'open', url: 'w' });
  assert.equal(lab.get('c').state, 'closed');
});

test('reading the forge runs its own command line tool and gives null when that fails or the remote is unknown', () => {
  const calls = [];
  const exec = (answers) => (cmd, args) => { calls.push([cmd, ...args].join(' ')); return answers[cmd] ?? null; };
  const hub = pullRequests('/r', { remote: 'https://github.com/a/b.git', exec: exec({ gh: '[{"number":1,"state":"OPEN","headRefName":"a","url":"u"}]' }) });
  assert.equal(hub.get('a').state, 'open');
  assert.match(calls[0], /^gh pr list --state all /);
  const lab = pullRequests('/r', { remote: 'git@gitlab.com:a/b.git', exec: exec({ glab: '[{"iid":1,"state":"merged","source_branch":"a","web_url":"u"}]' }) });
  assert.equal(lab.get('a').state, 'merged');
  assert.match(calls[1], /^glab mr list --all /);
  assert.equal(pullRequests('/r', { remote: 'https://github.com/a/b.git', exec: exec({}) }), null);
  assert.equal(pullRequests('/r', { remote: 'https://github.com/a/b.git', exec: exec({ gh: 'not json' }) }), null);
  assert.equal(pullRequests('/r', { remote: null, exec: exec({}) }), null);
});

// --- The notice comes back every session, and what ran out goes to the person ----------------------------------------

test('a new session says it again: once per session, not once for ever; resuming a session does not', async () => {
  const { git, branch, config, root } = repository();
  branch('feature');
  git('checkout', '-q', 'feature');
  const stop = () => decide({ cwd: root, hook_event_name: 'Stop' }, config());
  assert.equal((await stop()).code, 2);
  assert.equal((await stop()).code, 0);
  await decide({ cwd: root, hook_event_name: 'SessionStart', source: 'resume' }, config());
  assert.equal((await stop()).code, 0, 'the same session, resumed');
  await decide({ cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, config());
  assert.equal((await stop()).code, 2, 'a new session');
});

test('a session starts knowing every branch left open, not only the one it is on, and is told to pass on what ran out', async () => {
  const { git, branch, reasons, config, root } = repository();
  branch('forgotten'); branch('late'); branch('fine'); branch('done');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'done');
  reasons({ late: { why: 'waiting for legal', until: '2020-01-01', who: 'the owner' }, fine: { why: 'x', until: '2099-01-01' } });
  const start = await decide({ cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, config());
  assert.equal(start.code, 0);
  assert.match(start.context, /Branches left behind in this repository/);
  assert.match(start.context, /forgotten: 1 commit not in main and no reason on record/);
  assert.match(start.context, /late: its reason ran out on 2020-01-01 \(waiting for legal; waiting on the owner\)/);
  assert.match(start.context, /done: finished, still there/);
  assert.doesNotMatch(start.context, /fine/);
  assert.match(start.context, /Tell the person about the ones that ran out in your first reply: only they extend a date/);
  const said = [];
  assert.equal(emit(start, { hook_event_name: 'SessionStart' }, { out: (m) => said.push(m), err: (m) => said.push(m) }), 0);
  assert.equal(JSON.parse(said[0]).hookSpecificOutput.additionalContext, start.context);
});

test('nothing left behind, or agentHook.branches off: the session starts with nothing said', async () => {
  const quiet = repository();
  assert.equal((await decide({ cwd: quiet.root, hook_event_name: 'SessionStart', source: 'startup' }, quiet.config())).context, undefined);
  const off = repository({ agentHook: { watch: [] } });
  off.branch('feature');
  assert.deepEqual(await decide({ cwd: off.root, hook_event_name: 'SessionStart', source: 'startup' }, off.config()), { code: 0, message: '' });
});

test('a turn that ends on a branch whose reason ran out sends it to the person instead of asking the agent for a new date', async () => {
  const { git, branch, reasons, config, root } = repository();
  branch('late');
  reasons({ late: { why: 'waiting for legal', until: '2020-01-01' } });
  git('checkout', '-q', 'late'); git('merge', '-q', 'main');
  const r = await decide({ cwd: root, hook_event_name: 'Stop' }, config());
  assert.match(r.message, /a reason that ran out on 2020-01-01 \(waiting for legal\)/);
  assert.match(r.message, /Say so to the person in your reply and let them decide: finish it, delete it, or a new date\. Do not move the date yourself/);
});

// --- The rest of the list: worktrees, drift, limits, tasks, branches the session leaves ------------------------------

test('a merged branch whose worktree holds changes in no commit is UNSAVED, and --prune leaves it alone', async () => {
  const { git, branch, write, ohc, root } = repository();
  branch('merged');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'merged');
  git('worktree', 'add', '-q', `${root}-wt`, 'merged');
  writeFileSync(`${root}-wt/notes.txt`, 'not in any commit\n');
  const r = await ohc('--prune', '--today', '2026-12-19');
  assert.equal(r.code, 1);
  assert.match(r.text, /UNSAVED {4}merged · nothing in its commits that main does not have, but its worktree has 1 change in no commit · worktree \S+-wt/);
  assert.match(r.text, /1 with unsaved work/);
  assert.match(git('branch').stdout, /merged/);
  assert.ok(write);
});

test('a merged branch in a clean worktree goes with its worktree; a branch with work shows where it is checked out', async () => {
  const { git, branch, ohc, root } = repository();
  branch('merged'); branch('alive');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'merged');
  git('worktree', 'add', '-q', `${root}-wt`, 'merged');
  git('worktree', 'add', '-q', `${root}-alive`, 'alive');
  assert.match((await ohc('--today', '2026-12-19')).text, /NO REASON {2}alive · .* · worktree \S+-alive/);
  const r = await ohc('--prune', '--today', '2026-12-19');
  assert.match(r.text, /deleted merged \([0-9a-f]{7}\)/);
  assert.doesNotMatch(git('worktree', 'list').stdout, /-wt\b/);
  assert.match(git('worktree', 'list').stdout, /-alive/);
});

test('a branch left open shows how far the base has moved and whether it would still merge', async () => {
  const { git, branch, write, ohc } = repository();
  branch('apart', 'src/code.mjs');
  write('src/code.mjs', 'two\n'); git('commit', '-qam', 'main moves');
  write('other.txt', 'x\n'); git('add', '-A'); git('commit', '-qm', 'main moves again');
  assert.match((await ohc('--today', '2026-12-19')).text, /NO REASON {2}apart · 1 commit not in main · last commit \S+ · 2 behind main · CONFLICTS with main/);
});

test('branches.maxOpen and branches.maxDays: too many open reasons, or a date too far away, fail', async () => {
  const { branch, reasons, ohc } = repository({ branches: { maxOpen: 1, maxDays: 14 } });
  branch('a'); branch('b'); branch('c');
  reasons({ a: { why: 'x', until: '2026-12-25' }, b: { why: 'y', until: '2026-12-26' }, c: { why: 'z', until: '2027-06-01' } });
  const r = await ohc('--today', '2026-12-19');
  assert.equal(r.code, 1);
  assert.match(r.text, /TOO FAR {4}c · until 2027-06-01 is more than 14 days away/);
  assert.match(r.text, /LIMIT {6}2 branches open for a reason; the limit is 1/);
});

test('a reason can name its task; two branches on one task are reported, and branches.requireTask makes it obligatory', async () => {
  const one = repository();
  one.branch('a'); one.branch('b');
  one.reasons({ a: { why: 'x', until: '2026-12-25', task: 'T-1' }, b: { why: 'y', until: '2026-12-25', task: 'T-1' } });
  const r = await one.ohc('--today', '2026-12-19');
  assert.equal(r.code, 1);
  assert.match(r.text, /open {7}a · x · until 2026-12-25 · task T-1/);
  assert.match(r.text, /DUPLICATE {2}task T-1 is claimed by a, b/);
  const strict = repository({ branches: { requireTask: true } });
  strict.branch('a');
  strict.reasons({ a: { why: 'x', until: '2026-12-25' } });
  assert.match((await strict.ohc('--today', '2026-12-19')).text, /NO REASON {2}a/);
});

test('a branch made in this session and left behind is said at the end of the turn, also from another branch', async () => {
  const { git, branch, config, root } = repository();
  branch('before');
  await decide({ cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, config());
  branch('made-here');
  const r = await decide({ cwd: root, hook_event_name: 'Stop' }, config());
  assert.equal(r.code, 2);
  assert.match(r.message, /This session leaves the branch made-here, with 1 commit that is not in main and no reason on record/);
  assert.doesNotMatch(r.message, /before/);
  assert.equal((await decide({ cwd: root, hook_event_name: 'Stop' }, config())).code, 0);
  assert.ok(git);
});

test('a worktree whose state cannot be read is not clean, and one that holds ignored files is never removed for you', async () => {
  const { git, branch, ohc, root } = repository();
  branch('merged');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'merged');
  git('worktree', 'add', '-q', `${root}-wt`, 'merged');
  writeFileSync(`${root}-wt/.gitignore`, '.env\n'); 
  spawnSync('git', ['add', '-A'], { cwd: `${root}-wt` });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'ignore'], { cwd: `${root}-wt` });
  git('merge', '-q', 'merged');
  writeFileSync(`${root}-wt/.env`, 'SECRET=1\n');
  const r = await ohc('--prune', '--today', '2026-12-19');
  assert.match(r.text, /DELETE {5}merged · nothing in it that main does not have · worktree \S+-wt · holds 1 ignored file, so --prune leaves it: remove the worktree yourself/);
  assert.match(git('worktree', 'list').stdout, /-wt/);
  assert.doesNotMatch(r.text, /deleted merged/);
});

test('a session starts without breaking on any state a branch can be in: unsaved work and a date too far are said too', async () => {
  const { git, branch, reasons, config, root } = repository({ agentHook: { watch: [], branches: true }, branches: { maxDays: 14 } });
  branch('merged'); branch('far');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'merged');
  git('worktree', 'add', '-q', `${root}-wt`, 'merged');
  writeFileSync(`${root}-wt/notes.txt`, 'x\n');
  reasons({ far: { why: 'some day', until: '2099-01-01' } });
  const start = await decide({ cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, config());
  assert.match(start.context, /merged: finished, but its worktree holds 1 change in no commit/);
  assert.match(start.context, /far: its date, 2099-01-01, is further away than the limit allows/);
});

// Found by mutating this code: every test below failed to exist, and the fault it names went unseen.
test('a reason holds on its own last day, and the limits are limits: exactly at them is still inside', async () => {
  const { branch, reasons, ohc } = repository({ branches: { maxOpen: 2, maxDays: 14 } });
  branch('a'); branch('b');
  reasons({ a: { why: 'x', until: '2026-12-19', task: 'T-1' }, b: { why: 'y', until: '2027-01-02' } });
  const r = await ohc('--today', '2026-12-19');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /0 without a reason · 0 expired · 2 open for a reason$/m);
  assert.doesNotMatch(r.text, /LIMIT|DUPLICATE|TOO FAR|EXPIRED|unsaved|too far/);
  reasons({ a: { why: 'x', until: '2026-12-19', task: 'T-1' }, b: { why: 'y', until: '2027-01-03' } });
  assert.match((await ohc('--today', '2026-12-19')).text, /TOO FAR {4}b/);
});

test('half a reason is no reason: a blank why with a date, or a why with something that only contains a date', async () => {
  const { branch, reasons, ohc } = repository();
  branch('a'); branch('b'); branch('c'); branch('d');
  reasons({ a: { why: '   ', until: '2026-12-25' }, b: { why: 'x', until: '2026-12-25 or so' }, c: { why: 'x', until: 'by 2026-12-25' }, d: { why: 'x' } });
  const r = await ohc('--today', '2026-12-19');
  for (const name of ['a', 'b', 'c', 'd']) assert.match(r.text, new RegExp(`NO REASON {2}${name} `));
  assert.match(r.text, /4 besides main · 0 to delete · 4 without a reason · 0 expired · 0 open for a reason/);
});

test('the summary counts each state apart, and a reason whose branch is gone fails on top of a branch without one', async () => {
  const { branch, reasons, ohc } = repository();
  branch('kept'); branch('lost');
  reasons({ kept: { why: 'x', until: '2026-12-25' }, nobody: { why: 'y', until: '2026-12-25' } });
  const r = await ohc('--today', '2026-12-19');
  assert.equal(r.code, 1);
  assert.match(r.text, /2 besides main · 0 to delete · 1 without a reason · 0 expired · 1 open for a reason$/m);
  assert.match(r.text, /GONE {7}nobody/);
  assert.doesNotMatch(r.text, /^deleted /m);
  const pruned = await ohc('--prune', '--today', '2026-12-19');
  assert.doesNotMatch(pruned.text, /^deleted /m);
});

test('--prune takes the deleted branch out of the list and the count', async () => {
  const { branch, git, ohc } = repository();
  branch('done'); git('merge', '-q', '--no-ff', '-m', 'merge', 'done');
  const r = await ohc('--prune', '--today', '2026-12-19');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /Branches · 0 besides main · 0 to delete/);
  assert.match(r.text, /^deleted done \([0-9a-f]{7}\)/m);
  assert.doesNotMatch(r.text, /DELETE/);
});

test('changes in this working tree are not a worktree of the branch: a merged branch that is checked out is to delete', async () => {
  const { branch, git, write, root } = repository();
  branch('done'); git('merge', '-q', '--no-ff', '-m', 'merge', 'done'); git('checkout', '-q', 'done'); git('merge', '-q', 'main');
  write('scratch.txt', 'not committed\n');
  const [b] = inspect(loadConfig({ cwd: root }), { today: '2026-12-19' }).branches;
  assert.equal(b.state, 'delete');
  assert.equal(b.worktree, null);
});

test('--remote leaves out the base, HEAD and the branches that are here too', async () => {
  const { branch, git, root } = repository();
  branch('here');
  for (const name of ['here', 'main', 'HEAD']) git('update-ref', `refs/remotes/origin/${name}`, name === 'here' ? 'here' : 'main');
  git('update-ref', 'refs/remotes/origin/far/away', 'here');
  const found = inspect(loadConfig({ cwd: root }), { today: '2026-12-19', remote: true });
  assert.deepEqual(found.branches.map((b) => [b.name, Boolean(b.remote)]), [['here', false], ['origin/far/away', true]]);
  assert.deepEqual(found.gone, []);
});

test('the latest request of a branch is the one with the highest number, in whatever order the forge lists them', () => {
  const closed = { headRefName: 'a', number: 3, state: 'CLOSED', url: 'u3' };
  const open = { headRefName: 'a', number: 7, state: 'OPEN', url: 'u7' };
  for (const list of [[closed, open], [open, closed]]) assert.deepEqual(fromGitHub(list).get('a'), { number: 7, state: 'open', url: 'u7' });
  assert.equal(fromGitHub([{ number: 1, state: 'OPEN', url: 'u' }]).size, 0);
});
