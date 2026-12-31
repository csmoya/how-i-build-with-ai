// `ohc numbers`: three figures read from the history of the base branch, so a change to how you work can be compared
// before and after: how much was taken back, how much rewrote lines that had only just been written, and how long work
// took to reach the base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { tempProject } from './helpers.mjs';
import { run } from '../src/commands/numbers.mjs';
import { loadConfig } from '../src/config.mjs';

const DAY = 86400;
const START = Date.parse('2026-10-01T10:00:00Z') / 1000;
const at = (day) => `@${START + day * DAY} +0000`;

function repository() {
  const { root } = tempProject({});
  const git = (args, authored, landed = authored) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: at(authored), GIT_COMMITTER_DATE: at(landed) } });
  const commit = (day, file, text, landed = day) => { writeFileSync(`${root}/${file}`, text); git(['add', '-A'], day); git(['commit', '-qm', `day ${day}`], day, landed); };
  git(['init', '-q', '-b', 'main'], 0);
  const ohc = async (...argv) => {
    const said = [];
    const code = await run(argv, { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    return { code, text: said.join('\n') };
  };
  return { root, git, commit, ohc };
}

const WINDOW = ['--since', '2026-10-01', '--until', '2027-01-31'];

test('outside a Git repository it could not measure: exit 2', async () => {
  const { root } = tempProject({});
  const said = [];
  const code = await run([], { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
  assert.equal(code, 2);
  assert.match(said.join('\n'), /could not measure/);
});

test('a commit undone with git revert counts as taken back', async () => {
  const { git, commit, ohc } = repository();
  commit(0, 'a.txt', 'one\n');
  commit(1, 'b.txt', 'two\n');
  git(['revert', '--no-edit', 'HEAD'], 2);
  const r = await ohc(...WINDOW);
  assert.equal(r.code, 0);
  assert.match(r.text, /3 commits landed/);
  assert.match(r.text, /taken back {3}1 of 3 \(33\.3 %\)/);
});

test('rework counts only lines rewritten while they were less than 21 days old', async () => {
  const { commit, ohc } = repository();
  commit(0, 'a.txt', '1\n2\n3\n4\n'); // with harness.config.json: 5 lines added
  commit(3, 'a.txt', '1\nX\nY\n4\n');
  commit(40, 'a.txt', 'Z\nX\nY\n4\n');
  const r = await ohc(...WINDOW);
  assert.match(r.text, /rework {7}2 lines rewritten or deleted while under 21 days old · 25\.0 % of the 8 lines added · 1 commit did it/);
  const longer = await ohc(...WINDOW, '--days', '60');
  assert.match(longer.text, /rework {7}3 lines rewritten or deleted while under 60 days old · 37\.5 % of the 8 lines added/);
});

test('time to main: from the first commit authored to the moment it is in the base', async () => {
  const { git, commit, ohc } = repository();
  commit(0, 'a.txt', 'one\n');
  git(['checkout', '-qb', 'feature'], 1);
  commit(1, 'b.txt', 'two\n');
  commit(2, 'c.txt', 'three\n');
  git(['checkout', '-q', 'main'], 3);
  git(['merge', '-q', '--no-ff', '-m', 'merge feature', 'feature'], 4);
  commit(5, 'd.txt', 'four\n', 7);
  const r = await ohc(...WINDOW);
  assert.match(r.text, /3 commits landed/);
  assert.match(r.text, /to main {6}median 48\.0 h · slowest 72\.0 h/);
});

test('the window keeps only what landed in it', async () => {
  const { commit, ohc } = repository();
  commit(0, 'a.txt', 'one\n');
  commit(10, 'a.txt', 'two\n');
  const r = await ohc('--since', '2026-10-05', '--until', '2026-10-31');
  assert.match(r.text, /1 commit landed/);
});

test('a removed line that starts with "-- " is content, not the header of a file', async () => {
  const { commit, ohc } = repository();
  commit(0, 'a.sql', '-- note\n1\n2\n3\n4\nold\n');
  commit(3, 'a.sql', '1\n2\n3\n4\nnew\n');
  const r = await ohc(...WINDOW);
  // two hunks: the removed "-- note" prints as "--- note" before the second one
  assert.match(r.text, /rework {7}2 lines rewritten or deleted/);
});

test('a Git read that fails is could not measure, never a measured zero', async () => {
  const { root, git, commit, ohc } = repository();
  commit(0, 'a.txt', 'one\n');
  commit(3, 'a.txt', 'two\n');
  const blob = git(['rev-parse', 'HEAD~1:a.txt'], 3).stdout.trim();
  rmSync(`${root}/.git/objects/${blob.slice(0, 2)}/${blob.slice(2)}`);
  const r = await ohc(...WINDOW);
  assert.equal(r.code, 2);
  assert.match(r.text, /could not measure/);
});

test('a base that looks like an option is refused before Git reads it as one', async () => {
  const { root, commit, ohc } = repository();
  commit(0, 'a.txt', 'one\n');
  const r = await ohc(...WINDOW, `--base=--output=${root}/written`);
  assert.equal(r.code, 2);
  assert.equal(existsSync(`${root}/written`), false);
});

test('file names with a space, a tab or a byte Git quotes are read as Git wrote them', async () => {
  const { commit, ohc } = repository();
  const names = ['my notes.md', 'tab\there.txt', 'odd\u0001name.txt'];
  for (const name of names) commit(0, name, 'one\ntwo\n');
  for (const name of names) commit(3, name, 'one\nTWO\n');
  const r = await ohc(...WINDOW);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /rework {7}3 lines rewritten or deleted/);
});

test('a deletion counts as rework even when it adds nothing, and the line says so', async () => {
  const { commit, ohc } = repository();
  commit(0, 'a.txt', '1\n2\n3\n');
  commit(3, 'a.txt', '1\n');
  const r = await ohc(...WINDOW);
  assert.match(r.text, /rework {7}2 lines rewritten or deleted while under 21 days old · 50\.0 % of the 4 lines added/);
});

test('a shallow clone has lost the history the figures need: could not measure', async () => {
  const { root, commit } = repository();
  commit(0, 'a.txt', 'one\n');
  commit(3, 'a.txt', 'two\n');
  const copy = `${root}-shallow`;
  spawnSync('git', ['clone', '-q', '--depth', '1', `file://${root}`, copy]);
  const said = [];
  const code = await run(WINDOW, { config: loadConfig({ cwd: copy }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
  assert.equal(code, 2);
  assert.match(said.join('\n'), /shallow/);
});
