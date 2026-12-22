// Work that exists only on this computer: what would be lost if it broke tonight. A commit is somewhere else when a
// branch or tag of a remote holds it now, asked of the remote itself; Git's own memory of the remote is not enough, since
// it still lists a branch somebody deleted there. Read by `ohc only-here`. It fetches, and changes, deletes and pushes nothing else.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';

// No password prompt and no endless wait: a remote that does not answer is one that could not be read.
const QUIET = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes -o ConnectTimeout=10' };
const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28, env: { ...process.env, ...QUIET } });
  return r.status === 0 ? r.stdout.trimEnd() : null;
};
const lines = (text) => (text ?? '').split('\n').filter(Boolean);

// A remote can be a folder of this same disk (`git clone ../other`), which is no copy at all.
const ELSEWHERE = /^(?!file:)[a-z][a-z0-9+.-]*:\/\/|^[^/\\]+:(?![/\\]{2})./i;
const WINDOWS_PATH = /^[a-z]:[/\\]/i;
const elsewhere = (url) => ELSEWHERE.test(url ?? '') && !WINDOWS_PATH.test(url);

// The commits the remote holds that this clone knows; null when it could not be read. Fetching first brings what others
// pushed, so a branch the remote moved ahead of still counts as held.
function tipsOf(root, remote) {
  if (git(root, 'fetch', '--quiet', remote) === null) return null;
  const listed = git(root, 'ls-remote', remote);
  if (listed === null) return null;
  const shas = [...new Set(lines(listed).map((l) => l.split('\t')[0]))];
  return shas.filter((sha) => git(root, 'cat-file', '-e', `${sha}^{commit}`) !== null);
}

function worktrees(root) {
  return (git(root, 'worktree', 'list', '--porcelain') ?? '').split('\n\n').filter((b) => b && !/^(bare|prunable)/m.test(b)).map((block) => {
    const path = /^worktree (.+)$/m.exec(block)?.[1] ?? '';
    const status = git(path, 'status', '--porcelain', '--untracked-files=all');
    return { path, detached: /^detached$/m.test(block), unreadable: status === null, files: lines(status).length };
  });
}

// Every branch, and the commits of a worktree that is on none.
function unpushed(root, trees, tips) {
  const count = (ref) => Number(git(root, 'rev-list', '--count', ref, '--not', ...tips) ?? 0);
  const branches = lines(git(root, 'for-each-ref', '--format=%(refname)', 'refs/heads')).map((ref) => ({ where: root, name: ref.replace('refs/heads/', ''), commits: count(ref) }));
  const loose = trees.filter((t) => t.detached).map((t) => ({ where: t.path, name: null, commits: count(git(t.path, 'rev-parse', 'HEAD') ?? 'HEAD') }));
  return [...branches, ...loose].filter((b) => b.commits > 0);
}

export function inspect(root) {
  const remotes = lines(git(root, 'remote')).filter((r) => elsewhere(git(root, 'config', '--get', `remote.${r}.url`)));
  const read = remotes.map((name) => ({ name, tips: tipsOf(root, name) }));
  const trees = worktrees(root);
  return {
    root, remotes, unread: read.filter((r) => !r.tips).map((r) => r.name),
    commits: Number(git(root, 'rev-list', '--count', '--branches') ?? 0),
    unpushed: remotes.length ? unpushed(root, trees, read.flatMap((r) => r.tips ?? [])) : [],
    unsaved: trees.filter((t) => t.files || t.unreadable),
    stashes: lines(git(root, 'stash', 'list')).length,
  };
}

// The repositories behind a list of folders: the worktrees of one repository count once, and a folder that is not the top of a
// working tree is outside Git, also when some repository further up happens to contain it.
export function repositories(folders) {
  const found = new Map(), outside = [];
  for (const folder of folders) {
    const top = git(folder, 'rev-parse', '--show-toplevel');
    if (top === null || realpathSync(top) !== realpathSync(folder)) { outside.push(folder); continue; }
    const common = git(folder, 'rev-parse', '--path-format=absolute', '--git-common-dir') ?? '';
    if (!found.has(common)) found.set(common, common.endsWith('/.git') ? dirname(common) : top);
  }
  return { roots: [...found.values()], outside };
}

export const topOf = (folder) => git(folder, 'rev-parse', '--show-toplevel');
