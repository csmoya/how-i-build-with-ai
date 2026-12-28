// `ohc review`: a reviewer with a fresh context reads the change before a person does. What is tested here is everything
// around the model, with the model scripted: what it is asked, which of its findings survive, when the check fails,
// and that the loop of review and fix ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tempProject } from './helpers.mjs';
import { run } from '../src/commands/review.mjs';
import { addedLines, touchedLines, parseFindings } from '../src/review/core.mjs';
import { REVIEWER_ARGS, claudeReviewer } from '../src/review/ask.mjs';
import { loadConfig } from '../src/config.mjs';

const finding = (over = {}) => ({ file: 'src/code.mjs', line: 2, severity: 'important', class: 'null-deref', summary: 'reads .name of a value that can be null', failure: 'user without a profile -> TypeError', ...over });
const says = (findings) => JSON.stringify({ findings });
const confirmAll = (prompt) => JSON.stringify({ verdicts: [...prompt.matchAll(/"id": ?"([0-9a-f]{6})"/g)].map((m) => ({ id: m[1], confirmed: true, why: 'reproduced by reading the code' })) });

// A repository with a base commit and one change on a branch: line 2 of src/code.mjs is new.
function project({ config = {}, guide = 'A failure here: a note is lost.\nDo not comment on naming.\n' } = {}) {
  const { root } = tempProject({ 'src/code.mjs': 'export const one = 1;\n', 'REVIEW.md': guide }, config);
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  const write = (rel, text) => { mkdirSync(dirname(`${root}/${rel}`), { recursive: true }); writeFileSync(`${root}/${rel}`, text); };
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base');
  git('checkout', '-qb', 'work');
  write('src/code.mjs', 'export const one = 1;\nexport const name = (user) => user.profile.name;\n');
  const asked = [];
  const review = async (script, ...argv) => {
    const said = [];
    const ask = async (prompt, meta) => { asked.push({ prompt, ...meta }); return script(prompt, meta); };
    const code = await run(argv, { ask, config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    return { code, text: said.join('\n') };
  };
  return { root, git, write, review, asked };
}

const model = ({ bugs = [], security = [], verify = confirmAll } = {}) => (prompt, { kind }) => (kind === 'verify' ? verify(prompt) : says(kind === 'security' ? security : bugs));

test('nothing changed against the base: nothing to review, and the model is not asked', async () => {
  const { git, review, asked } = project();
  git('checkout', '-q', '.');
  const r = await review(model());
  assert.equal(r.code, 0);
  assert.match(r.text, /Review · nothing changed against main/);
  assert.equal(asked.length, 0);
});

test('a confirmed finding on a changed line fails, with where, what and how it breaks', async () => {
  const { review, asked } = project();
  const r = await review(model({ bugs: [finding()] }));
  assert.equal(r.code, 1);
  assert.match(r.text, /Review · round 1 · 1 important · 0 nits · 0 pre-existing/);
  assert.match(r.text, /IMPORTANT {5}[0-9a-f]{6} · src\/code\.mjs:2 · null-deref · reads \.name of a value that can be null/);
  assert.match(r.text, /breaks when: user without a profile -> TypeError/);
  assert.deepEqual(asked.map((a) => a.kind), ['bugs', 'security', 'verify']);
});

test('the reviewer is given the change, the review guide, and the rule about file and line; security is its own pass', async () => {
  const { review, asked } = project();
  await review(model());
  const [bugs, security] = asked;
  assert.match(bugs.prompt, /user\.profile\.name/);
  assert.match(bugs.prompt, /A failure here: a note is lost\./);
  assert.match(bugs.prompt, /a file and a line you have read, never a guessed one/);
  assert.match(security.prompt, /injection|secret|authoris/i);
  assert.doesNotMatch(bugs.prompt, /You review this change for security/);
});

test('no findings is said in so many words, and passes', async () => {
  const { review, asked } = project();
  const r = await review(model());
  assert.equal(r.code, 0);
  assert.match(r.text, /No issues found\./);
  assert.equal(asked.filter((a) => a.kind === 'verify').length, 0, 'nothing to verify');
});

test('a finding the verifier does not confirm is dropped and counted', async () => {
  const { review } = project();
  const r = await review(model({ bugs: [finding()], verify: (p) => confirmAll(p).replace('"confirmed":true', '"confirmed":false') }));
  assert.equal(r.code, 0);
  assert.match(r.text, /1 not confirmed/);
  assert.doesNotMatch(r.text, /IMPORTANT/);
});

test('review.votes: a finding stays when most verifiers confirm it', async () => {
  let n = 0;
  const twoOfThree = (p) => (++n === 2 ? confirmAll(p).replace('"confirmed":true', '"confirmed":false') : confirmAll(p));
  const kept = await project({ config: { review: { votes: 3 } } }).review(model({ bugs: [finding()], verify: twoOfThree }));
  assert.equal(kept.code, 1);
  n = 0;
  const oneOfThree = (p) => (++n === 1 ? confirmAll(p) : confirmAll(p).replace('"confirmed":true', '"confirmed":false'));
  const dropped = await project({ config: { review: { votes: 3 } } }).review(model({ bugs: [finding()], verify: oneOfThree }));
  assert.equal(dropped.code, 0);
});

test('a finding on a line the change did not touch is pre-existing: shown, and not held against the change', async () => {
  const { review } = project();
  const r = await review(model({ bugs: [finding({ line: 1 })] }));
  assert.equal(r.code, 0);
  assert.match(r.text, /0 important · 0 nits · 1 pre-existing/);
  assert.match(r.text, /PRE-EXISTING {2}[0-9a-f]{6} · src\/code\.mjs:1/);
});

test('a finding in a file that does not exist was guessed: dropped and counted', async () => {
  const { review } = project();
  const r = await review(model({ bugs: [finding({ file: 'src/users.mjs' })] }));
  assert.equal(r.code, 0);
  assert.match(r.text, /1 in a file that does not exist/);
});

test('a nit never fails and is only listed with --nits', async () => {
  const { review } = project();
  const script = model({ bugs: [finding({ severity: 'nit', class: 'naming' })] });
  const quiet = await review(script);
  assert.equal(quiet.code, 0);
  assert.match(quiet.text, /0 important · 1 nit ·/);
  assert.doesNotMatch(quiet.text, /NIT {2}/);
});

test('an answer that is not the JSON asked for is "could not measure", not a pass', async () => {
  const { review } = project();
  const r = await review(() => 'Looks good to me!');
  assert.equal(r.code, 2);
  assert.match(r.text, /could not read the reviewer's answer/);
  assert.equal((await review(() => null)).code, 2);
});

test('the loop ends: an earlier finding is not reported twice, stays open until its line changes or a person resolves it', async () => {
  const { review, write, asked } = project();
  const script = model({ bugs: [finding()] });
  const first = await review(script);
  const id = /IMPORTANT {5}([0-9a-f]{6})/.exec(first.text)[1];
  const second = await review(script);
  assert.equal(second.code, 1);
  assert.match(second.text, /Review · round 2 · 0 important · 0 nits · 0 pre-existing · 1 still open from earlier rounds/);
  assert.match(second.text, new RegExp(`STILL OPEN {3}${id} · src/code\\.mjs:2`));
  assert.match(asked.filter((a) => a.kind === 'bugs')[1].prompt, /Already reported, do not report again:[\s\S]*null-deref/);
  const resolved = await review(script, '--resolve', id, '--why', 'profile is always set by the loader');
  assert.equal(resolved.code, 0);
  assert.match(resolved.text, new RegExp(`resolved ${id}: profile is always set by the loader`));
  const third = await review(model());
  assert.equal(third.code, 0);
  assert.match(third.text, /1 resolved by a person/);
  assert.ok(write);
});

test('a finding whose line was rewritten is closed without anybody saying so', async () => {
  const { review, write } = project();
  assert.equal((await review(model({ bugs: [finding()] }))).code, 1);
  write('src/code.mjs', 'export const one = 1;\nexport const name = (user) => user.profile?.name ?? null;\n');
  const r = await review(model());
  assert.equal(r.code, 0);
  assert.match(r.text, /1 closed by a later change/);
});

test('after review.maxRounds with findings still open the reviewer stops and sends the author to a person; --reset starts over', async () => {
  const { review, asked } = project({ config: { review: { maxRounds: 2 } } });
  const script = model({ bugs: [finding()] });
  await review(script); await review(script);
  const before = asked.length;
  const r = await review(script);
  assert.equal(r.code, 1);
  assert.match(r.text, /2 rounds and 1 finding still open\. Another round of fixes is not the next step: go over the approach with a person/);
  assert.equal(asked.length, before, 'the model is not asked again');
  assert.equal((await review(model(), '--reset')).code, 0);
});

test('--only security asks one question; a security finding fails like any other', async () => {
  const { review, asked } = project();
  const r = await review(model({ security: [finding({ class: 'path-traversal', summary: 'the note id goes into a path unchecked' })] }), '--only', 'security');
  assert.equal(r.code, 1);
  assert.match(r.text, /path-traversal/);
  assert.deepEqual(asked.map((a) => a.kind), ['security', 'verify']);
});

test('--eval scores the reviewer on cases with a known answer: bugs it must catch and clean changes it must leave alone', async () => {
  const { review, write, root } = project({ config: { review: { cases: 'harness/review-cases' } } });
  const diff = (file, line) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,2 @@\n export const one = 1;\n+${line}\n`;
  write('harness/review-cases/lost.json', JSON.stringify({ why: 'a write with no lock check loses a note', diff: diff('src/code.mjs', 'save(path, state);'), expect: { file: 'src/code.mjs', from: 1, to: 4 } }));
  write('harness/review-cases/missed.json', JSON.stringify({ why: 'a bug the reviewer will not see', diff: diff('src/code.mjs', 'x();'), expect: { file: 'src/code.mjs', from: 1, to: 4 } }));
  write('harness/review-cases/stale.json', JSON.stringify({ why: 'written for code that has changed since', diff: diff('src/gone.mjs', 'y();'), expect: { file: 'src/gone.mjs', from: 1, to: 4 } }));
  write('harness/review-cases/clean.json', JSON.stringify({ why: 'a comment', diff: diff('src/code.mjs', '// a comment'), clean: true }));
  const roots = new Set();
  const script = (prompt, { kind, root }) => { roots.add(root); return kind === 'verify' ? confirmAll(prompt) : says(/save\(path/.test(prompt) && kind === 'bugs' ? [finding()] : []); };
  const r = await review(script, '--eval');
  assert.ok([...roots].every((x) => x && x !== root), 'each case is read in a copy with its change applied');
  assert.match(r.text, /STALE {3}stale · its change no longer applies to the code/);
  assert.match(r.text, /Reviewer · caught 1 of 2 · 0 false alarms on 1 clean change/);
  assert.match(r.text, /MISSED {2}missed · a bug the reviewer will not see\n {8}it reported nothing/);
  const one = await review(script, '--eval', '--case', 'lost');
  assert.match(one.text, /Reviewer · caught 1 of 1 · 0 false alarms on 0 clean changes/);
  assert.equal(r.code, 1);
});

test('the pieces: which lines a diff adds, and reading the findings out of an answer with prose around it', () => {
  const lines = addedLines('diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,3 @@\n one\n+two\n three\n@@ -10,0 +12,1 @@\n+twelve\n');
  assert.deepEqual([...lines.get('a.js')], [[2, 'two'], [12, 'twelve']]);
  assert.deepEqual(parseFindings('Here you go:\n```json\n{"findings":[{"file":"a.js","line":2,"severity":"nit","class":"x","summary":"y"}]}\n```'), [{ file: 'a.js', line: 2, severity: 'nit', class: 'x', summary: 'y', failure: '' }]);
  assert.equal(parseFindings('{"findings":[{"file":"a.js"}]}'), null, 'a finding without a line is not a finding');
  assert.equal(parseFindings('nothing'), null);
});

test('a change that only removes lines is still a change: a finding next to what was removed counts against it', async () => {
  const { root } = tempProject({ 'src/save.mjs': 'export function save(lock, state) {\n  if (!owns(lock)) return false;\n  write(state);\n  return true;\n}\n', 'REVIEW.md': '' });
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base'); git('checkout', '-qb', 'work');
  writeFileSync(`${root}/src/save.mjs`, 'export function save(lock, state) {\n  write(state);\n  return true;\n}\n');
  const said = [];
  const ask = async (prompt, { kind }) => (kind === 'verify' ? confirmAll(prompt) : says(kind === 'bugs' ? [finding({ file: 'src/save.mjs', line: 2, class: 'lost-write', summary: 'writes without checking the lock' })] : []));
  const code = await run([], { ask, config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
  assert.equal(code, 1);
  assert.match(said.join('\n'), /1 important · 0 nits · 0 pre-existing/);
  assert.deepEqual([...touchedLines('--- a/a.js\n+++ b/a.js\n@@ -1,4 +1,3 @@\n one\n-two\n three\n four\n').get('a.js').keys()], [1, 2]);
});

// --- Found by the reviewer on its own code, the first time it ran -----------------------------------------------------

test('a new file that is not in Git yet is part of the change, alone or with others', async () => {
  const { review, write, git, asked } = project();
  write('src/new.mjs', 'export const broken = (x) => x.y.z;\n');
  await review(model());
  assert.match(asked[0].prompt, /\+\+\+ b\/src\/new\.mjs[\s\S]*x\.y\.z/);
  git('checkout', '-q', 'src/code.mjs');
  const alone = await review(model({ bugs: [finding({ file: 'src/new.mjs', line: 1 })] }));
  assert.equal(alone.code, 1, 'only an untracked file changed, and it is still reviewed');
});

test('the reviewer is started with nothing the repository under review can widen: no project settings, no MCP, three tools', () => {
  const args = REVIEWER_ARGS('sonnet');
  const after = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(after('--tools'), 'Read,Grep,Glob');
  assert.equal(after('--setting-sources'), 'user');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.equal(after('--permission-mode'), 'default');
});

test('a finding whose path leaves the repository is not looked up: it counts as a file that does not exist', async () => {
  const { review } = project();
  const r = await review(model({ bugs: [finding({ file: '../../etc/hosts', line: 1 }), finding({ file: '/etc/hosts', line: 1 })] }));
  assert.match(r.text, /2 in a file that does not exist/);
});

test('a deleted file in the diff adds no lines to the file before it', () => {
  const lines = addedLines('--- a/a.js\n+++ b/a.js\n@@ -1,1 +1,2 @@\n one\n+two\n--- a/gone.js\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-old\n');
  assert.deepEqual([...lines.keys()], ['a.js']);
  assert.deepEqual([...lines.get('a.js')], [[2, 'two']]);
});

test('--eval: a copy that could not be made is "could not measure", not a stale case', async () => {
  const { review, write, git } = project({ config: { review: { cases: 'harness/review-cases' } } });
  write('harness/review-cases/one.json', JSON.stringify({ why: 'x', diff: 'diff --git a/src/code.mjs b/src/code.mjs\n--- a/src/code.mjs\n+++ b/src/code.mjs\n@@ -1,1 +1,2 @@\n export const one = 1;\n+x();\n', clean: true }));
  git('update-ref', '-d', 'HEAD');
  const r = await review(model(), '--eval');
  assert.equal(r.code, 2);
  assert.match(r.text, /could not make a copy of the repository/);
});

test('a Claude Code CLI that is not signed in says how to sign in, not only "could not read the answer"', async () => {
  const { root } = project();
  const bin = `${root}/fake-claude.sh`;
  writeFileSync(bin, '#!/bin/sh\ncat >/dev/null\necho \'{"type":"result","is_error":true,"result":"Invalid API key · Please run /login","total_cost_usd":0}\'\n', { mode: 0o755 });
  process.env.OHC_CLAUDE_BIN = bin;
  try {
    const ask = claudeReviewer({ root, model: 'sonnet', timeoutMs: 20000 });
    assert.equal(await ask('review this'), null);
    assert.match(ask.lastError, /login/);
    const said = [];
    const code = await run([], { ask, config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    assert.equal(code, 2);
    assert.match(said.join('\n'), /claude auth login/);
  } finally { delete process.env.OHC_CLAUDE_BIN; }
});
