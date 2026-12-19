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
const waiting = (b) => (b.reason.who ? ` · waiting on ${b.reason.who}` : '');
const LINE = {
  delete: (b, base) => `DELETE     ${b.name} · nothing in it that ${base} does not have`,
  'no-reason': (b, base) => `NO REASON  ${b.name} · ${commits(b.commits)} not in ${base} · last commit ${b.last}${request(b)}`,
  rejected: (b, base) => `REJECTED   ${b.name}${request(b)} · ${commits(b.commits)} not in ${base}`,
  expired: (b) => `EXPIRED    ${b.name} · its reason ran out on ${b.reason.until}: ${b.reason.why}${waiting(b)}${request(b)}`,
  open: (b) => `open       ${b.name} · ${b.reason.why} · until ${b.reason.until}${waiting(b)}${request(b)}`,
};

function prune(config, found) {
  const targets = found.branches.filter((b) => b.state === 'delete' && !b.remote && b.name !== found.current);
  const deleted = targets.filter((b) => spawnSync('git', ['branch', '-D', b.name], { cwd: config.root }).status === 0).map((b) => b.name);
  return { deleted, left: found.branches.filter((b) => !deleted.includes(b.name)) };
}

function say(out, config, found, { deleted, left }, withRequests) {
  const count = (state) => left.filter((b) => b.state === state).length;
  out.log(`Branches · ${left.length} besides ${found.base} · ${count('delete')} to delete · ${count('no-reason')} without a reason · ${count('expired')} expired · ${count('open')} open for a reason${withRequests ? ` · ${count('rejected')} closed without merging` : ''}`);
  if (deleted.length) out.log(`deleted ${deleted.join(', ')}`);
  for (const b of left) out.log(LINE[b.state](b, found.base));
  for (const name of found.gone) out.log(`GONE       ${name} · its reason is still in ${settings(config).reasons}`);
  return left.filter((b) => b.state !== 'open').length + found.gone.length;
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
