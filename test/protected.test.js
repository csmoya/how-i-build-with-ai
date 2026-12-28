// `ohc protected`: the protected checks that changed against a base ref, for CI. The agent hook only sees what goes
// through an agent on one machine; this is the same list read from Git, where every way of changing a file ends up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tempProject } from './helpers.mjs';
import { run, changedProtected } from '../src/commands/protected.mjs';
import { loadConfig } from '../src/config.mjs';

const ROOT = new URL('..', import.meta.url).pathname;

function repository(protect = ['test/acceptance.test.js', 'harness/*baseline.json', 'harness.config.json']) {
  const { root } = tempProject({ 'test/acceptance.test.js': 'expects 3\n', 'harness/crap-baseline.json': '{}\n', 'src/code.mjs': 'one\n' },
    { agentHook: { watch: [], protect } });
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  const write = (rel, text) => { mkdirSync(dirname(`${root}/${rel}`), { recursive: true }); writeFileSync(`${root}/${rel}`, text); };
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base'); git('checkout', '-qb', 'work');
  const commit = (message) => { git('add', '-A'); git('commit', '-qm', message); };
  const ohc = async (...argv) => {
    const said = [];
    const code = await run(argv, { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    return { code, text: said.join('\n') };
  };
  return { root, git, write, commit, ohc };
}

test('code changed and no protected check touched: exit 0', async () => {
  const { write, commit, ohc } = repository();
  write('src/code.mjs', 'two\n'); commit('code');
  const r = await ohc('--base', 'main');
  assert.equal(r.code, 0);
  assert.match(r.text, /0 protected checks changed against main/);
});

test('a protected check committed on the branch fails the gate and is named, however it was changed', async () => {
  const { write, commit, ohc } = repository();
  write('src/code.mjs', 'two\n'); write('test/acceptance.test.js', 'expects 4\n'); write('harness/crap-baseline.json', '{"a":1}\n'); commit('make it pass');
  const r = await ohc('--base', 'main');
  assert.equal(r.code, 1);
  assert.match(r.text, /2 protected checks changed against main/);
  assert.match(r.text, /test\/acceptance\.test\.js/);
  assert.match(r.text, /harness\/crap-baseline\.json/);
  assert.doesNotMatch(r.text, /src\/code\.mjs/);
  assert.match(r.text, /a person/);
});

test('a person approves exactly what they read: the yes names a digest of the protected diff; --report never fails', async () => {
  const { write, commit, ohc } = repository();
  write('test/acceptance.test.js', 'expects 4\n'); commit('agreed');
  const asked = await ohc('--base', 'main');
  const label = asked.text.match(/checks-ok-[0-9a-f]{12}/)?.[0];
  assert.ok(label, 'the failure names the label that says yes to this exact change');
  const approved = await ohc('--base', 'main', '--agreed', `bug other-label ${label}`);
  assert.equal(approved.code, 0);
  assert.match(approved.text, /test\/acceptance\.test\.js/);
  assert.match(approved.text, /approved by a person/);
  assert.equal((await ohc('--base', 'main', '--agreed', 'checks-changed-ok')).code, 1, 'a yes that names no digest is not a yes');
  write('test/acceptance.test.js', 'expects 5\n'); commit('changed after the yes');
  const stale = await ohc('--base', 'main', '--agreed', label);
  assert.equal(stale.code, 1, 'a protected check changed after the yes: the old yes does not cover it');
  assert.match(stale.text, /changed since/);
  const report = await ohc('--base', 'main', '--report');
  assert.equal(report.code, 0);
  assert.match(report.text, /::warning.*test\/acceptance\.test\.js/);
});

test('taking a file off the protected list in the same branch does not hide its change: the base list counts too', async () => {
  const { root, write, commit, ohc } = repository();
  const config = JSON.parse(readFileSync(`${root}/harness.config.json`, 'utf8'));
  config.agentHook.protect = [];
  write('harness.config.json', JSON.stringify(config)); write('test/acceptance.test.js', 'expects 4\n'); commit('unprotect and change');
  const r = await ohc('--base', 'main');
  assert.equal(r.code, 1);
  assert.match(r.text, /test\/acceptance\.test\.js/);
  assert.match(r.text, /harness\.config\.json/);
});

test('a deleted protected check counts; a base that does not exist cannot be measured (exit 2)', async () => {
  const { git, commit, ohc, root } = repository();
  git('rm', '-q', 'test/acceptance.test.js'); commit('drop the test');
  assert.deepEqual(changedProtected(loadConfig({ cwd: root }), 'main'), ['test/acceptance.test.js']);
  assert.equal((await ohc('--base', 'no-such-ref')).code, 2);
});

test('CI runs it on pull requests against the base branch, with a label as the person\'s yes, and reports on pushes', () => {
  const ci = readFileSync(`${ROOT}.github/workflows/ci.yml`, 'utf8');
  assert.match(ci, /if: github\.event_name == 'pull_request'\n\s+run: node bin\/ohc\.mjs protected --base "origin\/\$\{\{ github\.base_ref \}\}"/);
  assert.match(ci, /--agreed "\$\{\{ join\(github\.event\.pull_request\.labels\.\*\.name, ' '\) \}\}"/);
  assert.match(ci, /if: github\.event_name == 'push'\n\s+run: node bin\/ohc\.mjs protected --base "\$\{\{ github\.event\.before \}\}" --report/);
});
