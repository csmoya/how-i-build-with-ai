import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mutantIndex, testsFor, plan } from '../src/commands/mutation-batches.mjs';
import { tempProject } from './helpers.mjs';

// The marker is built from two pieces so this file does not carry it as a literal: the index reads every code file.
const mark = (id) => `stryMutAct_${'9fa48'}("${id}")`;
const OHC = new URL('../bin/ohc.mjs', import.meta.url).pathname;
const TESTS = ['test/a.test.js', 'test/b.test.js', 'test/other.test.js'];

function project(extra = {}) {
  return tempProject({
    'src/a.mjs': `export const a = () => ${mark(1)} ? 0 : ${mark(2)} ? 1 : 2;\n`,
    'src/lib/b.mjs': `export const b = () => ${mark(3)} ? 0 : 3;\n`,
    'src/plain.mjs': 'export const c = 1;\n',
    'test/a.test.js': "import { a } from '../src/a.mjs';\n",
    'test/b.test.js': 'import { b } from "../src/lib/b.mjs";\n',
    'test/other.test.js': "import { c } from '../src/plain.mjs';\n",
    ...extra,
  });
}

test('mutantIndex: each mutant id with the file it is in; code that is not instrumented does not appear', () => {
  assert.deepEqual(mutantIndex(project().root), { 1: 'src/a.mjs', 2: 'src/a.mjs', 3: 'src/lib/b.mjs' });
});

test('testsFor: the tests that import that file, by resolved path and with either quote', () => {
  const { root } = project();
  assert.deepEqual(testsFor('src/a.mjs', TESTS, root), ['test/a.test.js']);
  assert.deepEqual(testsFor('src/lib/b.mjs', TESTS, root), ['test/b.test.js']);
  assert.deepEqual(testsFor('src/missing.mjs', TESTS, root), []);
});

test('plan: the tests of the file first, then all the others, none repeated and none lost', () => {
  const { root } = project();
  assert.deepEqual(plan(TESTS, 'src/a.mjs', root), [['test/a.test.js'], ['test/b.test.js', 'test/other.test.js']]);
  assert.deepEqual(plan(TESTS, null, root), [TESTS], 'no mutant (the initial run): the whole list at once');
  assert.deepEqual(plan(TESTS, 'src/missing.mjs', root), [TESTS], 'no test imports it: the whole list');
  assert.deepEqual(plan(['test/a.test.js'], 'src/a.mjs', root), [['test/a.test.js']], 'all of them import it: one batch');
  assert.deepEqual(plan(TESTS, 'src/a.mjs', root, { 'src/a.mjs': ['test/other.test.js', 'test/unlisted.test.js'] }),
    [['test/other.test.js'], ['test/a.test.js', 'test/b.test.js']], 'a first batch set by hand wins, and only with tests that are in the list');
  for (const file of ['src/a.mjs', 'src/lib/b.mjs', null]) assert.deepEqual(plan(TESTS, file, root).flat().sort(), [...TESTS].sort(), String(file));
});

test('the real command: a kill stops after the first batch, a survivor goes through every test', () => {
  // a.test.js fails under mutant 1; other.test.js leaves a trace each time it runs.
  const { root } = project({
    'src/a.mjs': `globalThis.stryMutAct_${'9fa48'} = () => false;\nexport const a = () => ${mark(1)} ? 0 : ${mark(2)} ? 1 : 2;\n`,
    'test/a.test.js': "import { test } from 'node:test';\nimport '../src/a.mjs';\n" +
      "test('a', () => { if (process.env.__STRYKER_ACTIVE_MUTANT__ === '1') throw new Error('killed'); });\n",
    'test/other.test.js': "import { test } from 'node:test';\nimport { appendFileSync } from 'node:fs';\n" +
      "test('other', () => { appendFileSync('ran.txt', 'other\\n'); });\n",
  });
  const exit = (id) => {
    try { execFileSync(process.execPath, [OHC, 'mutation-batches', ...TESTS], { cwd: root, stdio: 'pipe', env: { ...process.env, __STRYKER_ACTIVE_MUTANT__: id } }); return 0; }
    catch (e) { return e.status; }
  };
  const ran = () => { try { return readFileSync(`${root}/ran.txt`, 'utf8').trim().split('\n').length; } catch { return 0; } };
  assert.equal(exit('1'), 1, 'killed');
  assert.equal(ran(), 0, 'the second batch did not run');
  assert.equal(exit('2'), 0, 'survivor');
  assert.equal(ran(), 1, 'the survivor went through the second batch too');
  assert.ok(JSON.parse(readFileSync(`${root}/.ohc-mutants.json`, 'utf8'))['1'], 'the index stays in the sandbox for the next mutant');
});

test('no test files is "could not measure"', () => {
  const { root } = project();
  try { execFileSync(process.execPath, [OHC, 'mutation-batches'], { cwd: root, stdio: 'pipe' }); assert.fail('should exit 2'); }
  catch (e) { assert.equal(e.status, 2); }
});
