// What runs where, said once and checked. Every gate in `npm run gates` must run before a push (with the Git hook
// installed) and in CI, either as its own step or through a named test inside `npm test`, which both run. Covering a
// gate through npm test is deliberate: running the same matrix twice per push buys nothing. Delete a step, rename the
// test, or add a gate without wiring it, and this file fails, so the trigger table in README.md cannot go stale quietly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config.mjs';

const ROOT = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');
const pkg = JSON.parse(read('package.json'));
const prePush = read('.githooks/pre-push');
const ci = read('.github/workflows/ci.yml');
const readme = read('README.md');

// Gates that npm test covers with a test that runs the command on the example's own config.
export const VIA_NPM_TEST = {
  permissions: { file: 'test/permissions.test.js', test: 'ohc permissions on the example passes its gate' },
};

const gates = pkg.scripts.gates.split('&&').map((s) => s.trim());
const nameOf = (command) => command.split(/\s+/)[2];
const prePushSteps = prePush.split('\n').filter((l) => /^\s*step /.test(l)).map((l) => l.trim());
const ciRuns = ci.split('\n').filter((l) => /^\s*run: /.test(l)).map((l) => l.trim().slice(5));

test('npm run gates is a list of ohc commands', () => {
  assert.ok(gates.length >= 7);
  for (const g of gates) assert.match(g, /^node bin\/ohc\.mjs [a-z-]+/);
});

test('before a push and in CI, every gate runs as a step or through a named test in npm test', () => {
  assert.ok(prePushSteps.some((s) => s === 'step tests npm test --silent'), 'pre-push runs npm test');
  assert.ok(ciRuns.includes('npm test'), 'CI runs npm test');
  for (const g of gates) {
    const via = VIA_NPM_TEST[nameOf(g)];
    if (via) {
      assert.ok(read(via.file).includes(`test('${via.test}'`), `${via.file} still has "${via.test}"`);
      assert.ok(!prePushSteps.some((s) => s.endsWith(g)), `${g} runs twice before a push`);
      assert.ok(!ciRuns.includes(g), `${g} runs twice in CI`);
    } else {
      assert.ok(prePushSteps.some((s) => s.endsWith(g)), `pre-push runs ${g}`);
      assert.ok(ciRuns.includes(g), `CI runs ${g}`);
    }
  }
});

test('npm test runs the files that carry the golden promises and the covered gates', () => {
  const config = loadConfig({ cwd: new URL('.', ROOT).pathname });
  assert.equal(config.eventModel.goldenTests, 'example/test/event-model.test.js');
  assert.match(pkg.scripts.test, /"example\/test\/\*\.test\.js"/);
  assert.match(pkg.scripts.test, /"test\/\*\.test\.js"/);
});

test('what costs money or needs a person never runs on its own', () => {
  assert.doesNotMatch(prePush, /ohc\.mjs scenarios/, 'no paid QA before a push');
  assert.match(ci, /if: github\.event_name == 'workflow_dispatch' && inputs\.scenarios\n\s+run: \|\n\s+set \+e\n\s+node bin\/ohc\.mjs scenarios/);
  assert.match(prePush, /discovery --real --if-changed/, 'the real discovery run only when the tools changed');
  for (const text of [prePush, ci]) {
    assert.doesNotMatch(text, /agent-hook/, 'the agent hook is opt-in, never wired into Git or CI');
    assert.doesNotMatch(text, /--examine|--approve|ohc\.mjs cases/, 'examiner, approvals and cases are run by a person');
  }
});

test('private terms are looked for before a push and in the table, never in CI, where the local list is not', () => {
  const { checks } = loadConfig({ cwd: new URL('.', ROOT).pathname });
  assert.match(prePush, /node bin\/ohc\.mjs private /);
  assert.equal(checks.run.private, 'node bin/ohc.mjs private');
  assert.doesNotMatch(ci, /ohc\.mjs private/);
  assert.ok(!gates.some((g) => nameOf(g) === 'private'), 'npm run gates would fail where there is no list');
});

test('the trigger table in README.md names every gate', () => {
  const table = readme.slice(readme.indexOf('## When each check runs'));
  assert.ok(table.length < readme.length, 'README has a "When each check runs" section');
  for (const g of gates) assert.ok(table.includes(`ohc ${nameOf(g)}`), `README trigger table names ohc ${nameOf(g)}`);
});

test('the table of `ohc checks` covers every gate and everything that runs when a turn ends', () => {
  const { checks, agentHook } = loadConfig({ cwd: new URL('.', ROOT).pathname });
  const listed = Object.values(checks.run);
  for (const command of [...gates, ...agentHook.onStop]) assert.ok(listed.some((l) => l.includes(command)), `checks.run has ${command}`);
  for (const [name, c] of Object.entries(checks.byHand)) assert.ok(c.command && c.when, `${name} says what to run and when`);
});
