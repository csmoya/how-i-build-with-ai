import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strykerProblems, globBase, run } from '../src/commands/stryker-ranges.mjs';
import { loadConfig } from '../src/config.mjs';
import { sink, tempProject } from './helpers.mjs';

const code = `export function keep(a) {
  return a;
}

export function moved(a) {
  return a + 1;
}
`;
const base = { mutate: ['src/a.mjs:1-7'], _ranges: { 'src/a.mjs:1-7': ['keep', 'moved'] }, thresholds: { break: 60 },
  commandRunner: { command: 'node --test test/a.test.js' } };
const files = { 'src/a.mjs': code, 'test/a.test.js': "import { keep } from '../src/a.mjs';\n", 'test/b.test.js': "import { moved } from '../src/a.mjs';\n" };

const problems = (cfg, extra = {}) => {
  const { root } = tempProject({ ...files, ...extra });
  return strykerProblems(cfg, { root, minBreak: 60, testDirs: ['test'] });
};

test('a range that still contains its functions passes, apart from tests missing from the command', () => {
  assert.deepEqual(problems(base), ['test/b.test.js imports moved but is not in the Stryker command']);
});

test('a function that moved out of its range is reported with where it is now', () => {
  const p = problems(base, { 'src/a.mjs': `// a new header line\n// and another\n${code}` });
  assert.ok(p.some((x) => x.includes('moved is at 7-9, outside the mutated range 1-7')), p.join('\n'));
});

test('a renamed or deleted function, a range with no _ranges entry, and a missing floor are reported', () => {
  const p = problems({ ...base, mutate: ['src/a.mjs:1-7', 'src/a.mjs:1-3'], _ranges: { 'src/a.mjs:1-7': ['gone'] }, thresholds: {} });
  assert.ok(p.some((x) => x.includes('function gone no longer exists')));
  assert.ok(p.some((x) => x.includes('src/a.mjs:1-3: missing from _ranges')));
  assert.ok(p.some((x) => x.includes('thresholds.break is unset')));
});

test('a test file in the command that does not exist is reported', () => {
  const p = problems({ ...base, commandRunner: { command: 'node --test test/a.test.js test/b.test.js test/zzz.test.js' } });
  assert.deepEqual(p, ['test/zzz.test.js is in the Stryker command and does not exist']);
});

test('globBase finds the directory of a test pattern', () => {
  assert.equal(globBase('example/test/*.test.js'), 'example/test');
  assert.equal(globBase('test/**/*.test.js'), 'test');
  assert.equal(globBase('spec/one.test.js'), 'spec');
});

// The self-test that matters: this repository's own Stryker config is still right.
test('the example Stryker config has no drifted range, a floor, and every relevant test in its command', async () => {
  const config = loadConfig({ cwd: new URL('..', import.meta.url).pathname });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0, s.text());
  assert.ok(JSON.parse(readFileSync(config.at(config.mutation.config), 'utf8')).timeoutMS >= 60000, 'short mutation timeouts hide survivors');
});

test('ohc stryker-ranges: a missing config is "could not measure"; a drifted one fails', async () => {
  const { config } = tempProject({ ...files, 'stryker.config.json': { ...base, mutate: ['src/a.mjs:1-3'], _ranges: { 'src/a.mjs:1-3': ['moved'] } } },
    { tests: ['test/*.test.js'] });
  assert.equal(await run(['--stryker', 'nope.json'], { config, out: sink().out }), 2);
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 1);
  assert.match(s.text(), /x src\/a\.mjs: moved is at 5-7, outside the mutated range 1-3/);
  assert.match(s.text(), /1 mutate entries \(1 by line range\) · floor 60 · 2 problems/);
});
