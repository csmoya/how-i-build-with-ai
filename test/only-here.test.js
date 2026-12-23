// `ohc only-here`: the work that would be lost if this computer broke tonight. Each test takes one way of keeping work
// on a single disk and sees it reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tempProject } from './helpers.mjs';
import { run } from '../src/commands/only-here.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'ohc-only-here-')));
const URL_WITH_KEY = 'https://user:s3cretkey@example.com/acme/notes.git';

// A repository pushed to a remote with a web address. `insteadOf` sends that address to a folder, so no test uses the network.
function pushed() {
  const { root } = tempProject({ 'code.mjs': 'one\n' });
  const far = join(temp(), 'far.git');
  git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  git(root, 'init', '-q', '--bare', '-b', 'main', far);
  git(root, 'remote', 'add', 'origin', URL_WITH_KEY);
  git(root, 'config', `url.${far}.insteadOf`, URL_WITH_KEY);
  git(root, 'push', '-q', 'origin', 'main');
  return { root, far };
}
const commit = (root, name) => { writeFileSync(join(root, name), name); git(root, 'add', name); git(root, 'commit', '-qm', name); };
async function ohc(root, ...argv) {
  const said = [];
  const code = await run(argv, { config: { root }, out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
  return { code, text: said.join('\n') };
}

test('everything pushed: exit 0', async () => {
  const { root } = pushed();
  const r = await ohc(root);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /Only here · 1 repository · nothing/);
});

test('a repository with no remote fails, however clean it is', async () => {
  const { root } = pushed();
  git(root, 'remote', 'remove', 'origin');
  const r = await ohc(root);
  assert.equal(r.code, 1);
  assert.match(r.text, /NO REMOTE {2}.* · 1 commit/);
});

test('a remote that is a folder of this computer is not a copy anywhere else', async () => {
  const { root, far } = pushed();
  git(root, 'remote', 'set-url', 'origin', far);
  assert.match((await ohc(root)).text, /NO REMOTE/);
  git(root, 'remote', 'set-url', 'origin', `file://${far}`);
  assert.match((await ohc(root)).text, /NO REMOTE/);
});

test('commits no remote has are reported per branch, the base included', async () => {
  const { root } = pushed();
  commit(root, 'on-main');
  git(root, 'checkout', '-qb', 'feature'); commit(root, 'on-feature');
  const r = await ohc(root);
  assert.equal(r.code, 1);
  assert.match(r.text, /UNPUSHED {3}.* · main · 1 commit$/m);
  assert.match(r.text, /UNPUSHED {3}.* · feature · 2 commits$/m);
});

test('a branch deleted from the remote is only here again, although Git still remembers it as pushed', async () => {
  const { root, far } = pushed();
  git(root, 'checkout', '-qb', 'feature'); commit(root, 'work'); git(root, 'push', '-q', 'origin', 'feature');
  assert.equal((await ohc(root)).code, 0);
  git(far, 'branch', '-qD', 'feature');
  assert.match((await ohc(root)).text, /UNPUSHED {3}.* · feature · 1 commit$/m);
  assert.ok(git(root, 'rev-parse', 'refs/remotes/origin/feature'), 'reading must not delete what Git remembers');
});

test('a remote that moved ahead of this clone still counts as holding the branch', async () => {
  const { root, far } = pushed();
  const other = temp();
  git(other, 'clone', '-q', far, 'c'); commit(join(other, 'c'), 'later'); git(join(other, 'c'), 'push', '-q', 'origin', 'main');
  assert.equal((await ohc(root)).code, 0);
});

test('changes in no commit are reported in every worktree, and commits on no branch too', async () => {
  const { root } = pushed();
  const linked = join(temp(), 'linked');
  git(root, 'worktree', 'add', '-q', '--detach', linked);
  commit(linked, 'on-no-branch');
  mkdirSync(join(linked, 'new')); writeFileSync(join(linked, 'new/a'), 'a'); writeFileSync(join(linked, 'new/b'), 'b');
  const r = await ohc(root);
  assert.match(r.text, new RegExp(`UNSAVED {4}${linked} · 2 files`));
  assert.match(r.text, new RegExp(`UNPUSHED {3}${linked} · no branch · 1 commit`));
});

test('a stash is only here', async () => {
  const { root } = pushed();
  writeFileSync(join(root, 'code.mjs'), 'two\n'); git(root, 'stash', '-q');
  assert.match((await ohc(root)).text, /STASH {6}.* · 1 entry/);
});

test('a remote that cannot be read is exit 2, never a pass, and the key in its address is not printed', async () => {
  const { root, far } = pushed();
  git(root, 'config', '--unset', `url.${far}.insteadOf`);
  git(root, 'config', 'url./nowhere/.insteadOf', 'https://user:s3cretkey@example.com/');
  const r = await ohc(root);
  assert.equal(r.code, 2);
  assert.match(r.text, /UNREAD {5}.* · origin/);
  assert.doesNotMatch(r.text, /s3cretkey/);
});

test('several folders at once: one outside Git is reported, and two worktrees of a repository are read once', async () => {
  const { root } = pushed();
  const plain = temp(), linked = join(temp(), 'linked');
  git(root, 'worktree', 'add', '-q', '--detach', linked);
  commit(root, 'local');
  const r = await ohc(root, root, linked, plain);
  assert.equal(r.code, 1);
  assert.match(r.text, new RegExp(`NOT IN GIT ${plain}`));
  assert.equal(r.text.match(/UNPUSHED/g).length, 1);
  assert.match(r.text, /Only here · 1 repository /);
});

test('a folder inside another repository is not a repository of its own', async () => {
  const { root } = pushed();
  mkdirSync(join(root, 'inner'));
  assert.match((await ohc(root, join(root, 'inner'))).text, /NOT IN GIT .*inner/);
});

test('outside Git there is nothing to measure: exit 2', async () => {
  assert.equal((await ohc(temp())).code, 2);
});
