// Branches that are still there, and why. A branch is finished when merging it into the base would change nothing
// (that covers a squash merge too); then it can go. Any other branch is work that is not in the base, and it needs a
// reason on record: why it stays open and until when. Read by `ohc branches` and by the agent hook when a turn ends.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};
const lines = (text) => (text ?? '').split('\n').filter(Boolean);

export const settings = (config) => ({ base: 'main', reasons: 'harness/open-branches.json', ...config.branches });

export function readReasons(config) {
  const file = resolve(config.root, settings(config).reasons);
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}; } catch { return {}; }
}

// Merging it would leave the base as it is: every change in it is already there, however it got there.
function nothingLeft(root, base, ref) {
  const merged = git(root, 'merge-tree', '--write-tree', base, ref);
  return merged !== null && merged.split('\n')[0] === git(root, 'rev-parse', `${base}^{tree}`);
}

const reasonOf = (entry) => (entry && String(entry.why ?? '').trim() && /^\d{4}-\d{2}-\d{2}$/.test(entry.until ?? '') ? entry : null);

function stateOf(root, base, ref, reason, today, pr) {
  if (nothingLeft(root, base, ref)) return 'delete';
  if (!reason) return pr?.state === 'closed' ? 'rejected' : 'no-reason';
  return reason.until < today ? 'expired' : 'open';
}

function describe(root, base, name, ref, reasons, today, prs) {
  const reason = reasonOf(reasons[name]);
  const pr = prs?.get(name) ?? null;
  return { name, ref, state: stateOf(root, base, ref, reason, today, pr), reason, pr, commits: Number(git(root, 'rev-list', '--count', `${base}..${ref}`) ?? 0),
    last: git(root, 'log', '-1', '--format=%cs', ref) ?? '' };
}

const localDay = () => new Date().toLocaleDateString('sv-SE');

// Every branch besides the base, with its state: delete, no-reason, rejected (its request was closed without merging;
// only with `prs`, what the forge knows, see forge.mjs), expired or open. `gone` are reasons whose branch
// no longer exists. Returns null outside a Git repository or when the base branch does not exist.
/** @param {any} config @param {{ today?: string, remote?: boolean, prs?: Map<string, { number: number, state: string, url: string }> | null }} [options] */
export function inspect(config, { today = localDay(), remote = false, prs = null } = {}) {
  const { base } = settings(config);
  if (git(config.root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`) === null) return null;
  const reasons = readReasons(config);
  const local = lines(git(config.root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).filter((n) => n !== base);
  const short = (n) => n.replace(/^[^/]+\//, '');
  const far = remote ? lines(git(config.root, 'for-each-ref', '--format=%(refname:short)', 'refs/remotes'))
    .filter((n) => n.includes('/') && !['HEAD', base].includes(short(n)) && !local.includes(short(n))) : [];
  const branches = [...local.map((n) => describe(config.root, base, n, n, reasons, today, prs)),
    ...far.map((n) => ({ ...describe(config.root, base, short(n), n, reasons, today, prs), name: n, remote: true }))];
  const known = new Set([...local, ...far.map(short)]);
  return { base, branches, gone: Object.keys(reasons).filter((n) => !known.has(n)), current: git(config.root, 'rev-parse', '--abbrev-ref', 'HEAD') };
}
