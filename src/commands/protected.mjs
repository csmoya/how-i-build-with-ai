// ohc protected: the protected checks (agentHook.protect) that changed against a base ref. The agent hook asks before
// an agent edits one and reports a change made through the shell, but only on the machine where it is installed. This
// reads the same list from Git, in CI, where every way of changing a file ends up.
//
//   ohc protected [--base origin/main] [--agreed] [--report]
//
// Exit 1 when a protected check changed and no person said yes (`--agreed`, which CI sets from a pull-request
// label). `--report` lists them as warnings and never fails: for a push that is already on the branch. The list is the
// one in harness.config.json now plus the one at the base, so taking a file off the list does not hide its change.
import { spawnSync } from 'node:child_process';
import { relative } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';
import { matcher } from '../agent-hook.mjs';

const OPTIONS = { base: { type: 'string' }, agreed: { type: 'boolean' }, report: { type: 'boolean' } };

const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
};

function protectAt(config, base) {
  const text = git(config.root, 'show', `${base}:./${relative(config.root, config.configPath ?? `${config.root}/harness.config.json`)}`);
  try { return JSON.parse(text ?? '{}').agentHook?.protect ?? []; } catch { return []; }
}

// Paths relative to the config's folder, or null when the base cannot be resolved.
export function changedProtected(config, base) {
  const from = git(config.root, 'merge-base', base, 'HEAD')?.trim() ?? git(config.root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`)?.trim();
  if (!from) return null;
  const entries = [...new Set([...(config.agentHook.protect ?? []), ...protectAt(config, from)])].map(matcher);
  const changed = (git(config.root, 'diff', '--name-only', '--relative', '--no-renames', from, 'HEAD') ?? '').split('\n').filter(Boolean);
  return changed.filter((rel) => entries.some((matches) => matches(rel)));
}

const HOW = 'A protected check is a test, a baseline or a piece of the harness that a person agreed on. A person decides whether it changes: '
  + 'read the diff of each file, and say yes with the pull-request label CI reads (or --agreed).';

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const base = flags.base ?? 'origin/main';
  const files = changedProtected(config, base);
  if (!files) { out.error(`protected: cannot resolve ${base}; could not measure.`); return EXIT.notMeasured; }
  out.log(`Protected checks · ${files.length} protected checks changed against ${base}${files.length && flags.agreed ? ' · approved by a person' : ''}`);
  for (const f of files) out.log(flags.report ? `::warning file=${f}::protected check changed: ${f}` : `  ${f}`);
  if (!files.length || flags.agreed || flags.report) return EXIT.ok;
  out.error(HOW);
  return EXIT.failed;
}
