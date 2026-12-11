import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { selectMutate, run } from '../src/commands/mutation-changed.mjs';
import { sink, tempProject } from './helpers.mjs';

test('selectMutate keeps whole files and line ranges whose file changed', () => {
  const mutate = ['src/a.js', 'src/b.js:10-40', 'src/c.js'];
  assert.deepEqual(selectMutate(mutate, new Set(['src/b.js', 'src/c.js', 'README.md'])), ['src/b.js:10-40', 'src/c.js']);
  assert.deepEqual(selectMutate(mutate, new Set()), []);
});

function gitProject() {
  const p = tempProject({ 'src/a.js': 'export const a = 1;\n', 'src/b.js': 'export const b = 1;\n', 'stryker.config.json': { mutate: ['src/a.js', 'src/b.js'] } },
    { mutation: { base: 'main' } });
  const git = (...args) => execFileSync('git', args, { cwd: p.root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'empty');
  git('add', '.');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'base');
  return p;
}

test('nothing changed against the base: nothing to mutate', async () => {
  const { config } = gitProject();
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0);
  assert.match(s.text(), /Nothing that is mutated has changed against main/);
});

test('an uncommitted change selects that file only (dry run)', async () => {
  const { config, root } = gitProject();
  writeFileSync(`${root}/src/b.js`, 'export const b = 2;\n');
  const s = sink();
  assert.equal(await run(['--dry-run'], { config, out: s.out }), 0);
  assert.match(s.text(), /Mutating src\/b\.js$/m);
});

test('a bad base ref is "could not measure"', async () => {
  const { config } = gitProject();
  assert.equal(await run(['--base', 'no-such-ref'], { config, out: sink().out }), 2);
});

test('a new file git does not track yet counts as changed', async () => {
  const { config, root } = gitProject();
  const { readFileSync } = await import('node:fs');
  writeFileSync(`${root}/stryker.config.json`, JSON.stringify({ mutate: ['src/a.js', 'src/new.js'] }));
  writeFileSync(`${root}/src/new.js`, 'export const n = 1;\n');
  const s = sink();
  await run(['--dry-run'], { config, out: s.out });
  assert.match(s.text(), /Mutating src\/new\.js$/m);
  assert.ok(readFileSync(`${root}/src/new.js`, 'utf8'));
});
