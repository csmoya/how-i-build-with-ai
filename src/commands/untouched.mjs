// ohc untouched: runs a command and fails if it changed the working tree.
//
//   ohc untouched -- <command> [args...]
//
// A test that writes into the repository (a fixture rewritten, a file left behind) passes on the machine that ran it
// and leaves the next run a different tree. The tree is measured before and after the command, the same way as
// `ohc close` measures it: every file Git does not ignore, nothing staged or committed on its behalf. What was already
// changed before the command is not held against it. The command's own output goes straight through.
// Exit: the command's code when it fails, 1 when it passed and changed the tree, 0 when it passed and left it as it
// was, 2 when there is no command or no repository (nothing is run then).
import { spawnSync } from 'node:child_process';
import { EXIT } from '../args.mjs';
import { treeOf } from '../loose-ends.mjs';

const workOf = (tree) => String(tree).split(' ')[0];

/** @param {string[]} argv @param {{ config: any, out: any }} context */
export async function run(argv, { config, out }) {
  const at = argv.indexOf('--');
  const [cmd, ...args] = at < 0 ? argv : argv.slice(at + 1);
  if (!cmd) { out.error('untouched: nothing to run. Usage: ohc untouched -- <command> [args...]'); return EXIT.notMeasured; }
  const before = treeOf(config.root);
  if (before === null) { out.error('untouched: not a Git repository, or its tree could not be read; nothing was run. Could not measure.'); return EXIT.notMeasured; }
  const r = spawnSync(cmd, args, { cwd: config.root, stdio: 'inherit' });
  if (r.error) { out.error(`untouched: could not start ${cmd}: ${r.error.message}`); return EXIT.failed; }
  if (r.status !== 0) return r.status ?? EXIT.failed;
  const after = treeOf(config.root);
  if (after === null) { out.error('untouched: the tree could not be read after the command; could not measure.'); return EXIT.notMeasured; }
  if (workOf(after) === workOf(before)) return EXIT.ok;
  const files = spawnSync('git', ['diff-tree', '-r', '--name-only', workOf(before), workOf(after)], { cwd: config.root, encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
  out.error(`untouched: ${[cmd, ...args].join(' ').slice(0, 120)} changed the working tree. A run should leave the repository as it found it; write to a temporary folder instead:\n${files.map((f) => `  ${f}`).join('\n')}`);
  return EXIT.failed;
}
