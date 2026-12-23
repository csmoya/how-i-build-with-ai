// ohc checks: one table per change, for the person who receives it: what passed, what failed and what did not run.
//
//   ohc checks [--with <name>]
//
// `checks.run` in harness.config.json lists the commands that always run. `checks.byHand` lists the ones that cost money
// or need a person's judgment: they are in the table as NOT RUN, with when to run them, until --with asks for one. A
// check did not run when it prints a line that starts with NOT RUN, or when an ohc command exits 2 (could not measure).
// The table carries the content it was run on: the Git tree of the working files, new ones included. It is the same
// before and after the commit, and `git rev-parse HEAD^{tree}` tells whether the checks ran on the final version.
// Exit 1 when a check failed, 2 when one that should run did not or a file changed meanwhile, 0 otherwise.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';
import { digest } from '../agent-hook.mjs';

const OPTIONS = { with: { type: 'string', multiple: true } };
const OHC = /\bohc\b/;

function git(cwd, args, env = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  return r.status === 0 ? r.stdout.trim() : null;
}

// The tree Git would commit now, written through a copy of the index so that nothing is staged. Null outside Git.
function contentOf(root) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (!top) return null;
  const index = resolve(root, git(root, ['rev-parse', '--git-path', 'index']) ?? '');
  const dir = mkdtempSync(join(tmpdir(), 'ohc-checks-'));
  try {
    const env = { GIT_INDEX_FILE: join(dir, 'index') };
    if (existsSync(index)) {
      copyFileSync(index, env.GIT_INDEX_FILE);
      // Git trusts a file of the same size and second unless the index is as old as it: a newer copy would hide the edit.
      utimesSync(env.GIT_INDEX_FILE, statSync(index).atime, statSync(index).mtime);
    }
    return git(top, ['add', '-A'], env) === null ? null : git(top, ['write-tree'], env);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function runCheck(name, command, root) {
  const r = spawnSync(command, { cwd: root, shell: true, encoding: 'utf8', maxBuffer: 2 ** 26 });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const lines = output.split('\n').map((l) => l.trim()).filter(Boolean);
  const skipped = r.status === 0 && lines.find((l) => l.startsWith('NOT RUN'));
  if (skipped) return { name, command, result: 'NOT RUN', why: skipped.replace(/^NOT RUN:?\s*/, '') };
  if (r.status === 0) return { name, command, result: 'passed', why: '' };
  if (r.status === EXIT.notMeasured && OHC.test(command)) return { name, command, result: 'NOT RUN', why: lines.at(-1) ?? 'could not measure' };
  return { name, command, result: 'FAILED', why: 'shown below', output };
}

const cell = (text) => text.replace(/\|/g, '\\|');
const rowOf = (r) => `| ${r.name} | \`${cell(r.command)}\` | ${r.result} |${r.why ? ` ${cell(r.why)}` : ''} |`;

function report(out, rows, content, committed) {
  const of = (result) => rows.filter((r) => r.result === result);
  const where = content ? `content ${content.slice(0, 12)}${committed ? '' : ' (not committed)'}` : 'tied to no content: Git could not read the files, or this is no repository';
  out.log(`Checks · ${of('passed').length} passed · ${of('FAILED').length} failed · ${of('NOT RUN').length} not run · ${where}\n`);
  for (const line of ['| Check | Command | Result | Why |', '|---|---|---|---|', ...rows.map(rowOf)]) out.log(line);
  for (const r of of('FAILED')) out.error(`\n${r.name} fails:\n${digest(r.output).join('\n')}`);
}

/** @param {string[]} argv @param {{ config: any, out: any }} context */
export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const { run: always, byHand } = config.checks;
  const asked = flags.with ?? [];
  const unknown = asked.find((name) => !Object.hasOwn(byHand, name));
  if (unknown) { out.error(`checks: no check run by hand is called ${unknown} (checks.byHand has: ${Object.keys(byHand).join(', ') || 'none'}).`); return EXIT.notMeasured; }
  if (!Object.keys(always).length) { out.error('checks: checks.run in harness.config.json lists no commands, so nothing was checked.'); return EXIT.notMeasured; }
  const before = contentOf(config.root);
  const wanted = [...Object.entries(always), ...asked.map((name) => [name, byHand[name].command])];
  const ran = wanted.map(([name, command]) => runCheck(name, command, config.root));
  if (contentOf(config.root) !== before) { out.error('checks: a file changed while the checks ran, so the results belong to no version. Run it again.'); return EXIT.notMeasured; }
  const left = Object.entries(byHand).filter(([name]) => !asked.includes(name)).map(([name, c]) => ({ name, command: c.command, result: 'NOT RUN', why: `by hand: ${c.when}` }));
  report(out, [...ran, ...left], before, before === git(config.root, ['rev-parse', 'HEAD^{tree}']));
  if (ran.some((r) => r.result === 'FAILED')) return EXIT.failed;
  return ran.some((r) => r.result === 'NOT RUN') ? EXIT.notMeasured : EXIT.ok;
}
