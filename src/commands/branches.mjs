// ohc branches: every branch that is still there is finished, and then it goes, or open for a reason someone wrote down.
//
//   ohc branches [--remote] [--prune] [--report] [--today YYYY-MM-DD]
//
// A branch is finished when merging it into the base (`branches.base`, main by default) would change nothing; a squash
// merge counts. Any other branch needs an entry in `branches.reasons` (harness/open-branches.json):
//   { "branch-name": { "why": "waiting for the pricing decision", "until": "2026-12-31" } }
// Exit 1 when a branch is finished and still there, has no reason, or its reason has run out. `--prune` deletes the
// finished local branches (never the one checked out, never a remote one, never one with work the base lacks).
// `--report` lists and exits 0. Exit 2 outside a Git repository or without the base branch.
import { spawnSync } from 'node:child_process';
import { parseFlags, EXIT } from '../args.mjs';
import { inspect, settings } from '../branches.mjs';

const OPTIONS = { remote: { type: 'boolean' }, prune: { type: 'boolean' }, report: { type: 'boolean' }, today: { type: 'string' } };

const commits = (n) => `${n} commit${n === 1 ? '' : 's'}`;
const LINE = {
  delete: (b, base) => `DELETE     ${b.name} · nothing in it that ${base} does not have`,
  'no-reason': (b, base) => `NO REASON  ${b.name} · ${commits(b.commits)} not in ${base} · last commit ${b.last}`,
  expired: (b) => `EXPIRED    ${b.name} · its reason ran out on ${b.reason.until}: ${b.reason.why}`,
  open: (b) => `open       ${b.name} · ${b.reason.why} · until ${b.reason.until}`,
};

function prune(config, found) {
  const targets = found.branches.filter((b) => b.state === 'delete' && !b.remote && b.name !== found.current);
  const deleted = targets.filter((b) => spawnSync('git', ['branch', '-D', b.name], { cwd: config.root }).status === 0).map((b) => b.name);
  return { deleted, left: found.branches.filter((b) => !deleted.includes(b.name)) };
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const found = inspect(config, { today: flags.today, remote: flags.remote });
  if (!found) { out.error(`branches: not a Git repository, or no ${settings(config).base} branch; could not measure.`); return EXIT.notMeasured; }
  const { deleted, left } = flags.prune ? prune(config, found) : { deleted: [], left: found.branches };
  const count = (state) => left.filter((b) => b.state === state).length;
  out.log(`Branches · ${left.length} besides ${found.base} · ${count('delete')} to delete · ${count('no-reason')} without a reason · ${count('expired')} expired · ${count('open')} open for a reason`);
  if (deleted.length) out.log(`deleted ${deleted.join(', ')}`);
  for (const b of left) out.log(LINE[b.state](b, found.base));
  for (const name of found.gone) out.log(`GONE       ${name} · its reason is still in ${settings(config).reasons}`);
  const problems = left.filter((b) => b.state !== 'open').length + found.gone.length;
  if (!problems || flags.report) return EXIT.ok;
  out.error(`A branch with work the base lacks: finish it, or say why it stays open in ${settings(config).reasons} ({ "name": { "why": "...", "until": "YYYY-MM-DD" } }). A finished one: ohc branches --prune.`);
  return EXIT.failed;
}
