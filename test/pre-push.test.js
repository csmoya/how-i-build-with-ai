// The pre-push hook's last line is what a person reads. It may say "all green" only when everything ran. The real
// script runs here on a small repository whose `ohc` is a stub, so each case decides what is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../.githooks/pre-push', import.meta.url));

function push({ installed, realDiscovery, privateTerms = 0, tests = 'true', locale = process.env.LC_ALL ?? '' }) {
  const root = mkdtempSync(join(tmpdir(), 'ohc-pre-push-'));
  spawnSync('git', ['init', '-q', root]);
  mkdirSync(join(root, 'bin'));
  mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
  cpSync(HOOK, join(root, 'pre-push'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { test: tests, types: 'true' } }));
  // The stand-in for ohc: `untouched -- <command>` runs the command, as the real one does, so its output reaches the log.
  writeFileSync(join(root, 'bin/ohc.mjs'), `import { spawnSync } from 'node:child_process';
if (process.argv[2] === 'untouched') { const [c, ...a] = process.argv.slice(4); process.exit(spawnSync(c, a, { stdio: 'inherit' }).status); }
process.exit(process.argv.includes('--real') ? ${realDiscovery} : process.argv[2] === 'private' ? (process.argv.slice(3).join(' ') === '--remote origin 1111' ? ${privateTerms} : 9) : 0);\n`);
  for (const name of installed) {
    writeFileSync(join(root, 'node_modules/.bin', name), '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin', name), 0o755);
  }
  const r = spawnSync('sh', ['pre-push', 'origin', 'https://example.com/x.git'], { cwd: root, encoding: 'utf8', input: 'refs/heads/x 1111 refs/heads/x 2222\n', env: { ...process.env, TMPDIR: root, LC_ALL: locale } });
  return { code: r.status, last: r.stderr.trimEnd().split('\n').at(-1) };
}

test('pre-push says all green when every check ran', () => {
  assert.deepEqual(push({ installed: ['eslint', 'tsc'], realDiscovery: 0 }), { code: 0, last: 'pre-push: all green.' });
});

test('pre-push names what did not run instead of saying all green, and lets the push through', () => {
  const discovery = push({ installed: ['eslint', 'tsc'], realDiscovery: 2 });
  assert.equal(discovery.code, 0);
  assert.equal(discovery.last, 'pre-push: what ran is green. NOT RUN: real discovery (could not measure).');
  const all = push({ installed: [], realDiscovery: 2 });
  assert.equal(all.code, 0);
  assert.equal(all.last, 'pre-push: what ran is green. NOT RUN: lint (ESLint is not installed), types (TypeScript is not installed), real discovery (could not measure).');
});

test('pre-push does not say all green over skipped tests', () => {
  const all = { installed: ['eslint', 'tsc'], realDiscovery: 0 };
  for (const mark of ['#', 'ℹ']) {
    assert.equal(push({ ...all, tests: `printf '${mark} skipped 1\\n${mark} todo 2\\n'` }).last, 'pre-push: what ran is green. NOT RUN: 3 tests or suites (skipped or left as todo).');
  }
  assert.equal(push({ ...all, tests: "printf '# skipped 0\\n# todo 0\\n'" }).last, 'pre-push: all green.');
});

test('pre-push sees a suite the real runner skipped, with and without color', () => {
  const code = "const { test, describe, it } = require('node:test'); test('ok', () => {}); describe.skip('s', () => { it('x', () => {}); });";
  for (const how of ['--test-reporter=tap', '--test-reporter=spec', 'color']) {
    const flags = how === 'color' ? '--test-reporter=spec' : how;
    const tests = `echo "${code}" > s.test.cjs && env -u NODE_TEST_CONTEXT ${how === 'color' ? 'FORCE_COLOR=1' : ''} node --test ${flags} s.test.cjs`;
    assert.equal(push({ installed: ['eslint', 'tsc'], realDiscovery: 0, tests }).last, 'pre-push: what ran is green. NOT RUN: 1 tests or suites (skipped or left as todo).', how);
  }
});

test('pre-push reads the tests whatever bytes they print, and a NOT RUN line of theirs', () => {
  const all = { installed: ['eslint', 'tsc'], realDiscovery: 0 };
  for (const locale of ['en_US.UTF-8', 'C']) {
    const r = push({ ...all, tests: "printf '\\377\\376 bad\\n# skipped 1\\n'", locale });
    assert.deepEqual(r, { code: 0, last: 'pre-push: what ran is green. NOT RUN: 1 tests or suites (skipped or left as todo).' }, locale);
  }
  assert.equal(push({ ...all, tests: 'echo NOT RUN: the browser tests' }).last, 'pre-push: what ran is green. NOT RUN: tests (the browser tests).');
});

test('pre-push blocks a private term, and names a list it could not read', () => {
  const all = { installed: ['eslint', 'tsc'], realDiscovery: 0 };
  const found = push({ ...all, privateTerms: 1 });
  assert.equal(found.code, 1);
  assert.match(found.last, /^pre-push: a private term would be published \(full log: .*private\.log\)\. Nothing was pushed\.$/);
  assert.deepEqual(push({ ...all, privateTerms: 2 }), { code: 0, last: 'pre-push: what ran is green. NOT RUN: private terms (could not measure).' });
});

test('pre-push still blocks when real discovery fails', () => {
  assert.equal(push({ installed: ['eslint', 'tsc'], realDiscovery: 1 }).code, 1);
});
