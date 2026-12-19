// Git hands a hook the repository it runs for in GIT_DIR and its relatives, and a child process inherits them. A test
// that builds a repository of its own in a temporary folder would then run its commands on the real one: this
// happened on a push from a linked worktree, and left the real repository marked bare, with test branches in it.
// So the tests drop those variables before anything runs (test/clean-git-env.mjs, loaded by `npm test`), and the
// pre-push hook drops them once it knows where it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const run = (cmd, args, options = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...options });

function realRepository() {
  const real = mkdtempSync(join(tmpdir(), 'ohc-real-'));
  run('git', ['init', '-q', '-b', 'main'], { cwd: real });
  run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: real });
  return real;
}

test('npm test loads the cleaner before any test file', () => {
  const script = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.test;
  assert.match(script, /^node --import \.\/test\/clean-git-env\.mjs --test /);
});

test('a test process started inside a Git hook does not act on the repository the hook runs for', () => {
  const real = realRepository();
  const elsewhere = mkdtempSync(join(tmpdir(), 'ohc-elsewhere-'));
  const child = "const { spawnSync } = require('node:child_process'); spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: process.argv[1] }); spawnSync('git', ['branch', 'made-by-a-test'], { cwd: process.argv[1] }); spawnSync('git', ['config', 'core.bare', 'true'], { cwd: process.argv[1] });";
  const env = { ...process.env, GIT_DIR: join(real, '.git'), GIT_WORK_TREE: real, GIT_INDEX_FILE: join(real, '.git', 'index'), GIT_PREFIX: '' };
  run('node', ['--import', './test/clean-git-env.mjs', '-e', child, elsewhere], { cwd: ROOT, env });
  assert.equal(run('git', ['branch', '--list', 'made-by-a-test'], { cwd: real }).stdout.trim(), '', 'no branch appeared in the real repository');
  assert.notEqual(run('git', ['config', 'core.bare'], { cwd: real }).stdout.trim(), 'true', 'the real repository is not marked bare');
  assert.equal(run('git', ['config', 'core.bare'], { cwd: elsewhere }).stdout.trim(), 'true', 'the command ran where the test pointed it');
});

test('the pre-push hook drops what Git handed it before it runs anything', () => {
  const hook = readFileSync(join(ROOT, '.githooks/pre-push'), 'utf8');
  const at = (text) => hook.indexOf(text);
  assert.ok(at('unset $(git rev-parse --local-env-vars)') > at('cd "$(git rev-parse --show-toplevel)"'), 'after finding the top of the working tree');
  assert.ok(at('unset $(git rev-parse --local-env-vars)') < at('step lint'), 'and before the first step');
});
