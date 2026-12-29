// Branches that are still there, and why. A branch is finished when merging it into the base would change nothing
// (that covers a squash merge too); then it can go. Any other branch is work that is not in the base, and it needs a
// reason on record: why it stays open and until when. Read by `ohc branches` and by the agent hook when a turn ends.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const call = (root, args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
const git = (root, ...args) => {
  const r = call(root, args);
  return r.status === 0 ? r.stdout.trim() : null;
};
const lines = (text) => (text ?? '').split('\n').filter(Boolean);

export const settings = (config) => ({ base: 'main', reasons: 'harness/open-branches.json', ...config.branches });

export function readReasons(config) {
  const file = resolve(config.root, settings(config).reasons);
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}; } catch { return {}; }
}

// What merging the branch into the base would give: `same` when the base would stay as it is (every change in it is
// already there, however it got there), `conflict` when Git could not merge it without a person.
function merging(root, base, ref) {
  const r = call(root, ['merge-tree', '--write-tree', base, ref]);
  return { same: r.status === 0 && r.stdout.split('\n')[0] === git(root, 'rev-parse', `${base}^{tree}`), conflict: r.status === 1 };
}

// What a worktree holds that no commit has: changes, and files Git ignores (an .env, a build), which removing the
// worktree would delete too. A worktree whose state cannot be read is not clean: it counts as holding one change.
function stateOfTree(path) {
  const status = git(path, '--no-optional-locks', 'status', '--porcelain', '--ignored');
  const rows = lines(status);
  return status === null ? { dirty: 1, ignored: 0 } : { dirty: rows.filter((r) => !r.startsWith('!!')).length, ignored: rows.filter((r) => r.startsWith('!!')).length };
}

// Where each branch is checked out besides this working tree, and how many changes there are in no commit.
function worktrees(root) {
  const here = realpathSync(git(root, 'rev-parse', '--show-toplevel') ?? root);
  const found = new Map();
  for (const block of (git(root, 'worktree', 'list', '--porcelain') ?? '').split('\n\n')) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (path && branch && path !== here) found.set(branch, { path, ...stateOfTree(path) });
  }
  return found;
}

const dated = (entry) => String(entry.why ?? '').trim() && /^\d{4}-\d{2}-\d{2}$/.test(entry.until ?? '');
const reasonOf = (entry, requireTask) => (entry && dated(entry) && (!requireTask || entry.task) ? entry : null);
const dayAfter = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

function withReason(reason, { today, maxDays }) {
  if (reason.until < today) return 'expired';
  return maxDays && reason.until > dayAfter(today, maxDays) ? 'too-far' : 'open';
}

function stateOf(b, ctx) {
  if (b.merge.same) return b.worktree?.dirty ? 'unsaved' : 'delete';
  if (!b.reason) return b.pr?.state === 'closed' ? 'rejected' : 'no-reason';
  return withReason(b.reason, ctx);
}

function describe(name, ref, ctx) {
  const { root, base } = ctx;
  const count = (range) => Number(git(root, 'rev-list', '--count', range) ?? 0);
  const b = { name, ref, reason: reasonOf(ctx.reasons[name], ctx.requireTask), pr: ctx.prs?.get(name) ?? null, merge: merging(root, base, ref),
    worktree: ctx.worktrees.get(ref) ?? null, commits: count(`${base}..${ref}`), behind: count(`${ref}..${base}`), last: git(root, 'log', '-1', '--format=%cs', ref) ?? '',
    sha: git(root, 'rev-parse', '--short=7', ref) ?? '' };
  return { ...b, conflict: b.merge.conflict, state: stateOf(b, ctx) };
}

// What no single branch shows: more branches open for a reason than the limit, and one task claimed by two branches.
function together(branches, { maxOpen }) {
  const open = branches.filter((b) => b.state === 'open');
  const said = maxOpen && open.length > maxOpen ? [`LIMIT      ${open.length} branches open for a reason; the limit is ${maxOpen}`] : [];
  const byTask = new Map();
  for (const b of branches.filter((x) => x.reason?.task)) byTask.set(b.reason.task, [...(byTask.get(b.reason.task) ?? []), b]);
  return [...said, ...[...byTask].filter(([, list]) => list.length > 1).map(([task, list]) => `DUPLICATE  task ${task} is claimed by ${list.map((b) => b.name).join(', ')}`)];
}

const localDay = () => new Date().toLocaleDateString('sv-SE');

// Every branch besides the base, with its state: delete, unsaved (finished, but its worktree holds changes in no
// commit), no-reason, rejected (its request was closed without merging; only with `prs`, what the forge knows, see
// forge.mjs), expired, too-far (a date beyond `branches.maxDays`) or open. `gone` are reasons whose branch no longer
// exists; `together` is what only shows across branches. Null outside a Git repository or without the base branch.
/** @param {any} config @param {{ today?: string, remote?: boolean, prs?: Map<string, { number: number, state: string, url: string }> | null }} [options] */
export function inspect(config, { today = localDay(), remote = false, prs = null } = {}) {
  const { base, maxOpen, maxDays, requireTask } = settings(config);
  const root = config.root;
  if (git(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`) === null) return null;
  const ctx = { root, base, today, prs, maxDays, requireTask, reasons: readReasons(config), worktrees: worktrees(root) };
  const local = lines(git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).filter((n) => n !== base);
  const short = (n) => n.replace(/^[^/]+\//, '');
  const far = remote ? lines(git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/remotes'))
    .filter((n) => n.includes('/') && !['HEAD', base].includes(short(n)) && !local.includes(short(n))) : [];
  const branches = [...local.map((n) => describe(n, n, ctx)), ...far.map((n) => ({ ...describe(short(n), n, ctx), name: n, remote: true }))];
  const known = new Set([...local, ...far.map(short)]);
  return { base, branches, together: together(branches, { maxOpen }), gone: Object.keys(ctx.reasons).filter((n) => !known.has(n)), current: git(root, 'rev-parse', '--abbrev-ref', 'HEAD') };
}
