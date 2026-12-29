// The reviewer on the other model: a change written with Claude Code is read by Codex, or its findings are checked by
// Codex, so the same model is not marking its own work. Both CLIs are scripted stand-ins here: no model, no API key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tempProject } from './helpers.mjs';
import { run } from '../src/commands/review.mjs';
import { CODEX_REVIEWER_ARGS, codexReviewer } from '../src/review/ask.mjs';
import { loadConfig } from '../src/config.mjs';

const finding = { file: 'src/code.mjs', line: 2, severity: 'important', class: 'null-deref', summary: 'reads .name of a value that can be null', failure: 'user without a profile -> TypeError' };

// A stand-in CLI written in node: it records which prompt kinds it got and answers like the real one would. It lives
// outside the repository under review, or it would be part of the change it reads.
function fakeCli(root, name, { answer, out }) {
  const bin = `${root}/fake-${name}.mjs`;
  writeFileSync(bin, `#!/usr/bin/env node
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
const prompt = readFileSync(0, 'utf8');
const kind = /Another reviewer reported/.test(prompt) ? 'verify' : /security/i.test(prompt.split('\\n')[0]) ? 'security' : 'bugs';
appendFileSync(${JSON.stringify(`${root}/asked.log`)}, ${JSON.stringify(name)} + ' ' + kind + '\\n');
const ids = [...prompt.matchAll(/"id": ?"([0-9a-f]{6})"/g)].map((m) => m[1]);
const answers = ${JSON.stringify(answer)};
const text = kind === 'verify' ? JSON.stringify({ verdicts: ids.map((id) => ({ id, confirmed: answers.confirm, why: 'read it' })) }) : JSON.stringify({ findings: kind === 'bugs' ? answers.bugs : [] });
${out === 'file' ? "writeFileSync(args[args.indexOf('-o') + 1], text);" : "console.log(JSON.stringify({ type: 'result', is_error: false, result: text, total_cost_usd: 0 }));"}
`, { mode: 0o755 });
  return bin;
}

function project(review) {
  const { root } = tempProject({ 'src/code.mjs': 'export const one = 1;\n', 'REVIEW.md': 'A failure here: a note is lost.\n' }, { review });
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base'); git('checkout', '-qb', 'work');
  writeFileSync(`${root}/src/code.mjs`, 'export const one = 1;\nexport const name = (user) => user.profile.name;\n');
  return root;
}

async function review(root, { claude, codex }) {
  const said = [];
  const bins = mkdtempSync(join(tmpdir(), 'ohc-fake-cli-'));
  process.env.OHC_CLAUDE_BIN = fakeCli(bins, 'claude', { answer: claude, out: 'stdout' });
  process.env.OHC_CODEX_BIN = fakeCli(bins, 'codex', { answer: codex, out: 'file' });
  try {
    const code = await run([], { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    const asked = spawnSync('cat', [`${bins}/asked.log`], { encoding: 'utf8' }).stdout.trim().split('\n').sort();
    return { code, text: said.join('\n'), asked };
  } finally { delete process.env.OHC_CLAUDE_BIN; delete process.env.OHC_CODEX_BIN; }
}

test('Codex as the reviewer is started read-only, in the repository, with nothing kept and no project rules', () => {
  const args = CODEX_REVIEWER_ARGS({ model: 'gpt-x', root: '/repo', outFile: '/tmp/a.md' });
  const after = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(args[0], 'exec');
  assert.equal(after('-s'), 'read-only');
  assert.equal(after('-C'), '/repo');
  assert.equal(after('-o'), '/tmp/a.md');
  assert.equal(after('-m'), 'gpt-x');
  assert.ok(args.includes('--ephemeral'));
  assert.ok(args.includes('--ignore-rules'));
  assert.equal(args.at(-1), '-', 'the change goes in on stdin');
  assert.ok(!CODEX_REVIEWER_ARGS({ root: '/repo', outFile: '/tmp/a.md' }).includes('-m'), 'no model: the one in your Codex config');
});

test('review.verifier: Claude finds, Codex checks; a finding Codex cannot reproduce does not fail the change', async () => {
  const root = project({ verifier: { cli: 'codex' } });
  const kept = await review(root, { claude: { bugs: [finding] }, codex: { confirm: true } });
  assert.equal(kept.code, 1, kept.text);
  assert.deepEqual(kept.asked, ['claude bugs', 'claude security', 'codex verify']);
  assert.match(kept.text, /found by claude · checked by codex/);
  const root2 = project({ verifier: { cli: 'codex' } });
  const dropped = await review(root2, { claude: { bugs: [finding] }, codex: { confirm: false } });
  assert.equal(dropped.code, 0);
  assert.match(dropped.text, /1 not confirmed/);
});

test('review.cli codex: Codex reads the change; with no verifier set, Codex checks too', async () => {
  const root = project({ cli: 'codex' });
  const r = await review(root, { claude: { bugs: [] }, codex: { bugs: [finding], confirm: true } });
  assert.equal(r.code, 1, r.text);
  assert.deepEqual(r.asked, ['codex bugs', 'codex security', 'codex verify']);
});

test('a Codex CLI that fails says how to sign in to Codex, and is "could not measure"', async () => {
  const root = project({ cli: 'codex' });
  const bin = join(mkdtempSync(join(tmpdir(), 'ohc-fake-cli-')), 'codex-out.sh');
  writeFileSync(bin, '#!/bin/sh\ncat >/dev/null\necho "Error: not logged in" >&2\nexit 1\n', { mode: 0o755 });
  process.env.OHC_CODEX_BIN = bin;
  try {
    const ask = codexReviewer({ root, timeoutMs: 20000 });
    assert.equal(await ask('review this'), null);
    assert.match(ask.lastError, /not logged in/);
    const said = [];
    const code = await run([], { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    assert.equal(code, 2);
    assert.match(said.join('\n'), /codex login/);
  } finally { delete process.env.OHC_CODEX_BIN; }
});

test('an unknown review.cli is refused before anything is asked', async () => {
  const root = project({ cli: 'gemini' });
  const said = [];
  const code = await run([], { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
  assert.equal(code, 2);
  assert.match(said.join('\n'), /review\.cli must be claude or codex/);
});
