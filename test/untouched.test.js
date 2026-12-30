// ohc untouched: a test run that writes into the repository passes on the machine that wrote it and fails, or hides a
// change, on the next one. The command runs, and the working tree is measured before and after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tempProject } from './helpers.mjs';
import { run } from '../src/commands/untouched.mjs';
import { loadConfig } from '../src/config.mjs';

function repo() {
  const { root } = tempProject({ 'fixtures/note.md': 'a note\n' }, {});
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
  return root;
}

async function untouched(root, ...argv) {
  const said = [];
  const code = await run(argv, { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
  return { code, text: said.join('\n') };
}

const node = (code) => ['--', process.execPath, '-e', code];

test('a command that leaves the tree as it found it passes, with its own exit code', async () => {
  const root = repo();
  assert.deepEqual(await untouched(root, ...node('1')), { code: 0, text: '' });
  assert.equal((await untouched(root, ...node('process.exit(3)'))).code, 3, 'a failing command fails, with its code');
});

test('a command that changes a tracked file, or leaves a new one, fails and names them', async () => {
  const root = repo();
  const r = await untouched(root, ...node("require('fs').writeFileSync('fixtures/note.md', 'changed'); require('fs').writeFileSync('left.txt', 'x')"));
  assert.equal(r.code, 1);
  assert.match(r.text, /changed the working tree/);
  assert.match(r.text, /fixtures\/note\.md/);
  assert.match(r.text, /left\.txt/);
});

test('changes that were there before the command are not its fault', async () => {
  const root = repo();
  writeFileSync(`${root}/fixtures/note.md`, 'edited by a person, not committed\n');
  writeFileSync(`${root}/draft.txt`, 'mine\n');
  assert.equal((await untouched(root, ...node('1'))).code, 0);
});

test('without a command, or outside Git, it says so and runs nothing', async () => {
  const root = repo();
  const none = await untouched(root);
  assert.equal(none.code, 2);
  assert.match(none.text, /ohc untouched -- <command>/);
  const { root: plain } = tempProject({}, {});
  const outside = await untouched(plain, ...node("require('fs').writeFileSync('x', 'y')"));
  assert.equal(outside.code, 2);
  assert.match(outside.text, /not a Git repository/);
});


test('flags after -- belong to the command, --config included', async () => {
  const { main } = await import('../src/cli.mjs');
  const root = repo();
  const said = [];
  const cwd = process.cwd();
  process.chdir(root);
  try {
    const code = await main(['untouched', '--', process.execPath, '-e', '1', '--', '--config', 'eslint.config.js'], { log: (m) => said.push(m), error: (m) => said.push(m) });
    assert.equal(code, 0, said.join('\n'));
  } finally { process.chdir(cwd); }
});
