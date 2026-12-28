// ohc protected: the protected checks (agentHook.protect) that changed against a base ref. The agent hook asks before
// an agent edits one and reports a change made through the shell, but only on the machine where it is installed. This
// reads the same list from Git, in CI, where every way of changing a file ends up.
//
//   ohc protected [--base origin/main] [--agreed "<labels>"] [--report]
//
// Exit 1 when a protected check changed and no person said yes to that exact change: the yes is the label
// checks-ok-<digest>, where the digest is a hash of the protected diff, so a change made after the yes needs a new one
// (CI passes the pull request's labels to --agreed). `--report` lists them as warnings and never fails: for a push that is already on the branch. The list is the
// one in harness.config.json now plus the one at the base, so taking a file off the list does not hide its change.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';
import { matcher } from '../agent-hook.mjs';

const OPTIONS = { base: { type: 'string' }, agreed: { type: 'string' }, report: { type: 'boolean' } };

const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
};

function protectAt(config, base) {
  const text = git(config.root, 'show', `${base}:./${relative(config.root, config.configPath ?? `${config.root}/harness.config.json`)}`);
  try { return JSON.parse(text ?? '{}').agentHook?.protect ?? []; } catch { return []; }
}

const fromOf = (config, base) => git(config.root, 'merge-base', base, 'HEAD')?.trim() ?? git(config.root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`)?.trim();

// Paths relative to the config's folder, or null when the base cannot be resolved.
export function changedProtected(config, base) {
  const from = fromOf(config, base);
  if (!from) return null;
  const entries = [...new Set([...(config.agentHook.protect ?? []), ...protectAt(config, from)])].map(matcher);
  const changed = (git(config.root, 'diff', '--name-only', '--relative', '--no-renames', from, 'HEAD') ?? '').split('\n').filter(Boolean);
  return changed.filter((rel) => entries.some((matches) => matches(rel)));
}

// The label that says yes to exactly this protected diff: any later change to those files gives another one.
export const yesLabel = (config, base, files) =>
  `checks-ok-${createHash('sha256').update(git(config.root, 'diff', '--no-renames', fromOf(config, base), 'HEAD', '--', ...files) ?? '').digest('hex').slice(0, 12)}`;

// Whether the labels given (--agreed) say yes to this exact diff, and whether they hold a yes to another version of it.
function yesFor(config, base, files, given = '') {
  const label = files.length ? yesLabel(config, base, files) : '';
  const said = given.split(/[\s,]+/);
  return { label, agreed: !!label && said.includes(label), stale: said.some((s) => /^checks-ok-[0-9a-f]{12}$/.test(s)) };
}

const HOW = (label) => 'A protected check is a test, a baseline or a piece of the harness that a person agreed on. A person decides whether it changes: '
  + `read the diff of each file, and say yes to exactly this change with the pull-request label ${label} (or --agreed ${label}).`;

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const base = flags.base ?? 'origin/main';
  const files = changedProtected(config, base);
  if (!files) { out.error(`protected: cannot resolve ${base}; could not measure.`); return EXIT.notMeasured; }
  const { label, agreed, stale } = yesFor(config, base, files, flags.agreed);
  out.log(`Protected checks · ${files.length} protected checks changed against ${base}${agreed ? ' · approved by a person' : ''}`);
  for (const f of files) out.log(flags.report ? `::warning file=${f}::protected check changed: ${f}` : `  ${f}`);
  if (!files.length || agreed || flags.report) return EXIT.ok;
  if (stale) out.error('The yes on record is for another version: the protected checks changed since.');
  out.error(HOW(label));
  return EXIT.failed;
}
