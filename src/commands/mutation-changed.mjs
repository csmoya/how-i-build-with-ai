// ohc mutation-changed: Stryker only on the mutated files that changed against a base ref. A full mutation run of a
// real codebase takes hours; the changed slice takes minutes, which is short enough to run before pushing a change to
// the code that writes data. Line ranges from the Stryker config are kept.
//
//   ohc mutation-changed [--base origin/main] [--dry-run]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';

export const selectMutate = (mutate, changed) => mutate.filter((entry) => changed.has(entry.split(':')[0]));

// Committed changes since the merge base, plus what is uncommitted, plus new files git does not track yet.
export function changedFiles(root, base) {
  const names = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\n').filter(Boolean);
  return new Set([...names(['diff', '--name-only', `${base}...HEAD`]), ...names(['diff', '--name-only', 'HEAD']),
    ...names(['ls-files', '--others', '--exclude-standard'])]);
}

export const strykerInstalled = (root) => existsSync(join(root, 'node_modules', '@stryker-mutator', 'core', 'package.json'));

function plan(config, base, out) {
  const path = config.at(config.mutation.config);
  if (!existsSync(path)) { out.error(`No Stryker config at ${path}`); return null; }
  let changed;
  try { changed = changedFiles(config.root, base); } catch (e) { out.error(`git diff against ${base} failed: ${e.message.split('\n')[0]}`); return null; }
  return { path, mutate: selectMutate(JSON.parse(readFileSync(path, 'utf8')).mutate ?? [], changed) };
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, { base: { type: 'string' }, 'dry-run': { type: 'boolean' } });
  const base = flags.base ?? config.mutation.base;
  const selected = plan(config, base, out);
  if (!selected) return EXIT.notMeasured;
  if (!selected.mutate.length) { out.log(`Nothing that is mutated has changed against ${base}.`); return EXIT.ok; }
  out.log(`Mutating ${selected.mutate.join(', ')}`);
  if (flags['dry-run']) return EXIT.ok;
  if (!strykerInstalled(config.root)) { out.error('Stryker is not installed: npm i -D @stryker-mutator/core'); return EXIT.notMeasured; }
  const r = spawnSync('npx', ['stryker', 'run', selected.path, '--mutate', selected.mutate.join(',')], { cwd: config.root, stdio: 'inherit' });
  return r.status ?? EXIT.failed;
}
