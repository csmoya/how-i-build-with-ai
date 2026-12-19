// ohc branches: every branch that is still there is finished, and then it goes, or open for a reason someone wrote down.
//
//   ohc branches [--remote] [--prs] [--prune] [--report] [--today YYYY-MM-DD]
//
// A branch is finished when merging it into the base (`branches.base`, main by default) would change nothing; a squash
// merge counts. Any other branch needs an entry in `branches.reasons` (harness/open-branches.json):
//   { "branch-name": { "why": "waiting for the pricing decision", "until": "2026-12-31" } }
// Exit 1 when a branch is finished and still there, has no reason, or its reason has run out. `--prune` deletes the
// finished local branches (never the one checked out, never a remote one, never one with work the base lacks).
// `--report` lists and exits 0. `--prs` (or `branches.prs` in the config) also asks the forge, GitHub through `gh` or
// GitLab through `glab`, for the pull or merge request of each branch: a branch whose request was closed without
// merging is REJECTED, and an open request is shown but is not a reason by itself. Exit 2 outside a Git repository,
// without the base branch, or when `--prs` was asked and the forge could not be read.
import { spawnSync } from 'node:child_process';
import { parseFlags, EXIT } from '../args.mjs';
import { inspect, settings } from '../branches.mjs';
import { pullRequests } from '../forge.mjs';

const OPTIONS = { remote: { type: 'boolean' }, prs: { type: 'boolean' }, prune: { type: 'boolean' }, report: { type: 'boolean' }, today: { type: 'string' } };

const commits = (n) => `${n} commit${n === 1 ? '' : 's'}`;
const REQUEST = { open: 'open', merged: 'merged, with work after it', closed: 'was closed without merging' };
const request = (b) => (b.pr ? ` · #${b.pr.number} ${REQUEST[b.pr.state]}` : '');
const waiting = (b) => `${b.reason.who ? ` · waiting on ${b.reason.who}` : ''}${b.reason.task ? ` · task ${b.reason.task}` : ''}`;
const kept = (b) => (b.worktree?.ignored ? ` · holds ${b.worktree.ignored} ignored file${b.worktree.ignored === 1 ? '' : 's'}, so --prune leaves it: remove the worktree yourself` : '');
const where = (b) => (b.worktree ? ` · worktree ${b.worktree.path}` : '');
const drift = (b, base) => `${b.behind ? ` · ${b.behind} behind ${base}` : ''}${b.conflict ? ` · CONFLICTS with ${base}` : ''}`;
const tail = (b, base) => `${drift(b, base)}${request(b)}${where(b)}`;
const LINE = {
  delete: (b, base) => `DELETE     ${b.name} · nothing in it that ${base} does not have${where(b)}${kept(b)}`,
  unsaved: (b, base) => `UNSAVED    ${b.name} · nothing in its commits that ${base} does not have, but its worktree has ${b.worktree.dirty} change${b.worktree.dirty === 1 ? '' : 's'} in no commit${where(b)}`,
  'no-reason': (b, base) => `NO REASON  ${b.name} · ${commits(b.commits)} not in ${base} · last commit ${b.last}${tail(b, base)}`,
  rejected: (b, base) => `REJECTED   ${b.name}${request(b)} · ${commits(b.commits)} not in ${base}${drift(b, base)}${where(b)}`,
  expired: (b, base) => `EXPIRED    ${b.name} · its reason ran out on ${b.reason.until}: ${b.reason.why}${waiting(b)}${tail(b, base)}`,
  'too-far': (b, base, max) => `TOO FAR    ${b.name} · until ${b.reason.until} is more than ${max} days away${tail(b, base)}`,
  open: (b, base) => `open       ${b.name} · ${b.reason.why} · until ${b.reason.until}${waiting(b)}${tail(b, base)}`,
};

// A finished branch goes; when it is checked out in another worktree, that worktree goes first, and Git refuses to
// remove one with changes in no commit, which is why an unsaved branch is never a target. It would delete ignored
// files without a word, so a worktree that holds any is left for a person.
function remove(config, b) {
  const git = (...args) => spawnSync('git', args, { cwd: config.root }).status === 0;
  if (b.worktree?.ignored) return false;
  return (!b.worktree || git('worktree', 'remove', b.worktree.path)) && git('branch', '-D', b.name);
}

function prune(config, found) {
  const targets = found.branches.filter((b) => b.state === 'delete' && !b.remote && b.name !== found.current);
  const deleted = targets.filter((b) => remove(config, b));
  return { deleted, left: found.branches.filter((b) => !deleted.includes(b)) };
}

function say(out, config, found, { deleted, left }, withRequests) {
  const count = (state) => left.filter((b) => b.state === state).length;
  const extra = [['unsaved', 'with unsaved work'], ['too-far', 'too far away']].filter(([state]) => count(state)).map(([state, what]) => ` · ${count(state)} ${what}`).join('');
  out.log(`Branches · ${left.length} besides ${found.base} · ${count('delete')} to delete · ${count('no-reason')} without a reason · ${count('expired')} expired · ${count('open')} open for a reason${extra}`
    + (withRequests ? ` · ${count('rejected')} closed without merging` : ''));
  if (deleted.length) out.log(`deleted ${deleted.map((b) => `${b.name} (${b.sha})`).join(', ')} · git branch <name> <commit> brings one back`);
  for (const b of left) out.log(LINE[b.state](b, found.base, settings(config).maxDays));
  for (const line of found.together) out.log(line);
  for (const name of found.gone) out.log(`GONE       ${name} · its reason is still in ${settings(config).reasons}`);
  return left.filter((b) => b.state !== 'open').length + found.gone.length + found.together.length;
}

/** @param {string[]} argv @param {{ config: any, out: any, prs?: (config: any) => Map<string, any> | null }} context */
export async function run(argv, { config, out, prs: read = (c) => pullRequests(c.root) }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const withRequests = Boolean(flags.prs || settings(config).prs);
  const prs = withRequests ? read(config) : null;
  if (withRequests && !prs) { out.error('branches: could not read pull or merge requests (no GitHub or GitLab behind origin, or gh / glab missing or not signed in); could not measure.'); return EXIT.notMeasured; }
  const found = inspect(config, { today: flags.today, remote: flags.remote, prs });
  if (!found) { out.error(`branches: not a Git repository, or no ${settings(config).base} branch; could not measure.`); return EXIT.notMeasured; }
  const problems = say(out, config, found, flags.prune ? prune(config, found) : { deleted: [], left: found.branches }, withRequests);
  if (!problems || flags.report) return EXIT.ok;
  out.error(`A branch with work the base lacks: finish it, or say why it stays open in ${settings(config).reasons} ({ "name": { "why": "...", "until": "YYYY-MM-DD", "who": "whose move it is" } }). A finished one: ohc branches --prune.`);
  return EXIT.failed;
}
