// `ohc checks`: one table per change that says what passed, what failed and what did not run, tied to the content it
// was run on. Each test takes one way a hand-over claims more than was checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sink, tempProject } from './helpers.mjs';
import { loadConfig } from '../src/config.mjs';
import { run } from '../src/commands/checks.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

function project(checks) {
  const { root, config } = tempProject({ 'code.mjs': 'one\n' }, { checks });
  git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  const ask = async (...argv) => { const s = sink(); const code = await run(argv, { config, out: s.out }); return { code, text: s.text(), rows: s.lines.log.filter((l) => l.startsWith('| ')) }; };
  return { root, ask };
}
const contentOf = (text) => text.match(/content ([0-9a-f]{12})/)?.[1];

test('a check that passes, one that fails and one that could not measure each say so, and the failure is shown', async () => {
  const { ask } = project({ run: { tests: 'exit 0', types: 'echo "x.mjs: wrong type"; exit 2', search: 'echo "no key"; exit 2 # ohc discovery' } });
  const r = await ask();
  assert.equal(r.code, 1);
  assert.ok(r.rows.includes('| tests | `exit 0` | passed | |'));
  assert.match(r.text, /\| types \| .* \| FAILED \| shown below \|/, 'only ohc says "could not measure" with a 2: the TypeScript compiler fails with it');
  assert.match(r.text, /\| search \| .* \| NOT RUN \| no key \|/);
  assert.match(r.text, /types fails:\nx\.mjs: wrong type/);
});

test('a command that passes because its tool is missing is NOT RUN, and the exit code is 2, not 0', async () => {
  const { ask } = project({ run: { tests: 'exit 0', lint: "echo 'NOT RUN: lint (ESLint is not installed)'" } });
  const r = await ask();
  assert.equal(r.code, 2);
  assert.match(r.text, /\| lint \| .* \| NOT RUN \| lint \(ESLint is not installed\) \|/);
});

test('a check run by hand is in the table as NOT RUN with when to run it, until it is asked for with --with', async () => {
  const { ask } = project({ run: { tests: 'exit 0' }, byHand: { review: { command: 'exit 0', when: 'before a person looks' } } });
  const without = await ask();
  assert.equal(without.code, 0, 'it was not promised, so it does not fail the table');
  assert.ok(without.rows.includes('| review | `exit 0` | NOT RUN | by hand: before a person looks |'));
  const asked = await ask('--with', 'review');
  assert.ok(asked.rows.includes('| review | `exit 0` | passed | |'));
  const unknown = await ask('--with', 'reveiw');
  assert.equal(unknown.code, 2);
  assert.match(unknown.text, /no check run by hand is called reveiw/);
});

test('the table is tied to the content: the same after a commit, another one after an edit, new files included', async () => {
  const { root, ask } = project({ run: { tests: 'exit 0' } });
  writeFileSync(join(root, 'code.mjs'), 'two\n');
  writeFileSync(join(root, 'new.mjs'), 'new\n');
  const before = await ask();
  assert.match(before.text, /not committed/);
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '', 'nothing was staged');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'change');
  const after = await ask();
  assert.equal(contentOf(after.text), contentOf(before.text));
  assert.equal(contentOf(after.text), git(root, 'rev-parse', 'HEAD^{tree}').slice(0, 12), 'anyone can check it with Git alone');
  assert.doesNotMatch(after.text, /not committed/);
  writeFileSync(join(root, 'new.mjs'), 'edited after the tests\n');
  assert.notEqual(contentOf((await ask()).text), contentOf(before.text));
});

test('a file that changes while the checks run makes the table worth nothing, and it says so', async () => {
  const { ask } = project({ run: { tests: 'echo changed > code.mjs' } });
  const r = await ask();
  assert.equal(r.code, 2);
  assert.match(r.text, /changed while the checks ran/);
  assert.equal(r.rows.length, 0, 'no table to paste');
});

test('without a list of checks there is nothing to say, and that is not a pass', async () => {
  const r = await project({}).ask();
  assert.equal(r.code, 2);
  assert.match(r.text, /checks\.run/);
});

test('outside Git the results are shown, and the table says it is tied to no content', async () => {
  const { config } = tempProject({}, { checks: { run: { tests: 'exit 0' } } });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0);
  assert.match(s.text(), /tied to no content/);
});

test('this repository says NOT RUN, not FAILED, when the compiler or the linter is not installed', async () => {
  const { checks } = loadConfig({ cwd: new URL('..', import.meta.url).pathname });
  const { types, lint } = checks.run;
  const { config } = tempProject({}, { checks: { run: { types, lint } } });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 2);
  assert.match(s.text(), /0 passed · 0 failed · 2 not run/);
});

test('an edit of the same size, in the same second as the last commit, still changes the content', async () => {
  const { root, ask } = project({ run: { tests: 'exit 0' } });
  writeFileSync(join(root, 'code.mjs'), 'two\n');
  await new Promise((done) => { setTimeout(done, 1100); }); // the copy of the index is made in a later second than the edit
  const { text } = await ask();
  git(root, 'add', '-A');
  assert.equal(contentOf(text), git(root, 'write-tree').slice(0, 12));
});
