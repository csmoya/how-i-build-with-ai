// What earlier rounds of review said about a branch, kept in the Git directory: how many rounds there were and each
// finding reported, so a round never repeats an earlier one and the loop of review and fix has an end.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};

export function open(root) {
  const dir = git(root, 'rev-parse', '--absolute-git-dir');
  const branch = git(root, 'rev-parse', '--abbrev-ref', 'HEAD');
  if (!dir || !branch) return null;
  const file = join(dir, 'ohc-review.json');
  let all = {};
  try { all = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first review */ }
  const mine = { rounds: 0, reported: [], ...all[branch] };
  return { branch, state: mine, keep: () => writeFileSync(file, JSON.stringify({ ...all, [branch]: mine })), reset: () => { mine.rounds = 0; mine.reported = []; } };
}

// The change under review: everything in the working tree that differs from where the branch left the base.
export function changeAgainst(root, base) {
  const from = git(root, 'merge-base', base, 'HEAD');
  return from === null ? null : [git(root, 'diff', from) ?? '', ...untracked(root)].filter(Boolean).join('\n');
}

// A file Git does not track yet is as much part of the change as an edited one: each comes as the diff that adds it.
function untracked(root) {
  const names = (git(root, 'ls-files', '--others', '--exclude-standard') ?? '').split('\n').filter(Boolean);
  return names.map((name) => spawnSync('git', ['diff', '--no-index', '--', '/dev/null', name], { cwd: root, encoding: 'utf8' }).stdout.trimEnd());
}

// Runs `read(root)` in a copy of the last commit with a change applied, so a reviewer scoring a case reads the code as
// the case leaves it. Null when the change no longer applies: the case was written for code that has moved on.
// { failed: true } when the copy itself could not be made, which says nothing about the case.
export async function withChange(root, diff, read) {
  const copy = join(mkdtempSync(join(tmpdir(), 'ohc-review-')), 'tree');
  if (git(root, 'worktree', 'add', '--detach', copy, 'HEAD') === null) return { failed: true };
  try {
    const applied = spawnSync('git', ['apply', '--whitespace=nowarn'], { cwd: copy, input: diff, encoding: 'utf8' }).status === 0;
    return applied ? await read(copy) : null;
  } finally {
    git(root, 'worktree', 'remove', '--force', copy);
    rmSync(join(copy, '..'), { recursive: true, force: true });
  }
}
