// ohc checks: one table per change, for the person who receives it: what passed, what failed and what did not run. Above
// it, the conclusion, what is behind it and what to do next.
//
//   ohc checks [--with <name>]
//
// `checks.run` in harness.config.json lists the commands that always run. `checks.byHand` lists the ones that cost money
// or need a person's judgment: they are in the table as NOT RUN, with when to run them and when they last ran, until
// --with asks for one. Those whose `touches` match the change are asked for by name (src/by-hand.mjs). A check did not
// run when it prints a line that starts with NOT RUN, when an ohc command exits 2 (could not measure), or when a suite
// passes with skipped tests. The table carries the content it was run on: the Git tree of the working files, new ones
// included. It is the same before and after the commit, and `git rev-parse HEAD^{tree}` tells whether the checks ran on
// the final version.
// Exit 1 when a check failed, 2 when one that should run did not or a file changed meanwhile, 0 otherwise: a check by
// hand that the change asks for is said and does not block.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';
import { digest, skippedTests } from '../agent-hook.mjs';
import { byHandProblem, byHandStatus, changedFiles, remember } from '../by-hand.mjs';

const OPTIONS = { with: { type: 'string', multiple: true } };
const OHC = /\bohc\b/;

function git(cwd, args, env = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  return r.status === 0 ? r.stdout.trim() : null;
}

// The tree Git would commit now, written through a copy of the index so that nothing is staged. Null outside Git.
// `except` leaves files as the last commit or the index has them: the history a check writes to while it runs.
function contentOf(root, except = []) {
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
    const prefix = git(root, ['rev-parse', '--show-prefix']);
    const paths = ['.', ...except.map((file) => `:(exclude,top,literal)${prefix}${file}`)];
    return git(top, ['add', '-A', '--', ...paths], env) === null ? null : git(top, ['write-tree'], env);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Why a command that exited 0 still did not check everything, or '' when it did.
function leftOut(output, lines) {
  const said = lines.find((l) => l.startsWith('NOT RUN'));
  return said ? said.replace(/^NOT RUN:?\s*/, '') || 'it does not say why' : skippedTests(output);
}

function runCheck(name, command, root) {
  const r = spawnSync(command, { cwd: root, shell: true, encoding: 'utf8', maxBuffer: 2 ** 26 });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const lines = output.split('\n').map((l) => l.trim()).filter(Boolean);
  const missing = r.status === 0 && leftOut(output, lines);
  if (missing) return { name, command, result: 'NOT RUN', why: missing };
  if (r.status === 0) return { name, command, result: 'passed', why: '' };
  if (r.status === EXIT.notMeasured && OHC.test(command)) return { name, command, result: 'NOT RUN', why: lines.at(-1) ?? 'could not measure' };
  return { name, command, result: 'FAILED', why: 'shown below', output };
}

const cell = (text) => text.replace(/\|/g, '\\|');
const rowOf = (r) => `| ${r.name} | \`${cell(r.command)}\` | ${r.result} |${r.why ? ` ${cell(r.why)}` : ''} |`;

const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const names = (rows) => rows.map((r) => r.name).join(', ');

// The one line that says why it failed: the first failing test, or the first thing the command said.
function gist(output) {
  const [first = '', ...rest] = digest(output).filter((l) => l.trim());
  const line = first.startsWith('✖') ? rest.find((l) => l.startsWith('✖')) ?? first : first;
  return line.replace(/^✖ /, '').replace(/ \(\d[\d.]*ms\)$/, '').trim() || 'it printed nothing';
}

// This command as the person can type it from the project's folder.
function self(root, configFlag) {
  const script = relative(root, process.argv[1] ?? '');
  const here = basename(script) === 'ohc.mjs' && !script.startsWith('..') && !script.includes('node_modules');
  return `${here ? `node ${script}` : 'ohc'} checks${configFlag ? ` --config ${configFlag}` : ''}`;
}
const withFlags = (asked) => asked.map(({ name }) => ` --with ${/\s/.test(name) ? `"${name}"` : name}`).join('');

// What the person reads first: [the conclusion, what to do next].
function conclusion({ passed, failed, notRun, asked }, unknown, command) {
  const missing = `${notRun.length} did not run`;
  if (failed.length) return [`Not ready: ${count(failed.length, 'check')} failed${notRun.length ? ` and ${missing}` : ''}`, `fix ${names(failed)}, then run ${command}`];
  if (notRun.length) return [`Not proven: ${count(notRun.length, 'check')} did not run`, `get ${names(notRun)} to run in full, or hand over saying it did not`];
  if (asked.length) return [`Not finished: ${count(passed.length, 'check')} passed, and this change asks for ${asked.length} more`, `${command}${withFlags(asked)}`];
  return [`Passed: ${count(passed.length, 'check')}${unknown ? ', and what else this change asks for is unknown' : ''}`, null];
}

const line = (label, text) => `${label.padEnd(9)}  ${text}`;
function askedLine({ name, touched, check, last }) {
  const more = touched.length > 1 ? ` and ${touched.length - 1} more` : '';
  return line('ASKED FOR', [name, `touches ${touched[0]}${more}`, check.because, last].filter(Boolean).join(' · '));
}

function report(out, { ran, left, where, unknown, command }) {
  const of = (result) => ran.filter((r) => r.result === result);
  const groups = { passed: of('passed'), failed: of('FAILED'), notRun: of('NOT RUN'), asked: left.filter((l) => l.asked) };
  const [said, next] = conclusion(groups, unknown, command);
  out.log(`${said} · ${where}\n`);
  const reasons = [...groups.failed.map((r) => line('FAILED', `${r.name} · ${gist(r.output)}`)), ...groups.notRun.map((r) => line('NOT RUN', `${r.name} · ${r.why}`)),
    ...groups.asked.map(askedLine), ...(unknown ? [line('UNKNOWN', unknown)] : [])];
  for (const l of reasons) out.log(l);
  if (next) out.log(`${reasons.length ? '\n' : ''}Next: ${next}`);
  const rows = [...ran, ...left.map((l) => ({ name: l.name, command: l.check.command, result: 'NOT RUN', why: `by hand: ${l.check.when} · ${l.last}` }))];
  out.log(`${reasons.length ? '\n' : ''}${groups.passed.length} passed · ${groups.failed.length} failed · ${rows.filter((r) => r.result === 'NOT RUN').length} not run\n`);
  for (const l of ['| Check | Command | Result | Why |', '|---|---|---|---|', ...rows.map(rowOf)]) out.log(l);
  for (const r of groups.failed) out.error(`\n${r.name} fails:\n${digest(r.output).join('\n')}`);
}

const CHANGED_MEANWHILE = 'checks: a file changed while the checks ran, so the results belong to no version. Run it again.';

function whereOf(root, content) {
  if (!content) return 'tied to no content: Git could not read the files, or this is no repository';
  return `content ${content.slice(0, 12)}${content === git(root, ['rev-parse', 'HEAD^{tree}']) ? '' : ' (not committed)'}`;
}

function cannotStart({ run: always, byHand }, asked) {
  const unknown = asked.find((name) => !Object.hasOwn(byHand, name));
  if (unknown) return `no check run by hand is called ${unknown} (checks.byHand has: ${Object.keys(byHand).join(', ') || 'none'})`;
  return Object.keys(always).length ? null : 'checks.run in harness.config.json lists no commands';
}

/** @param {string[]} argv @param {{ config: any, out: any }} context */
export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const { root } = config;
  const { run: always, byHand } = config.checks;
  const asked = flags.with ?? [];
  const problem = cannotStart(config.checks, asked) ?? byHandProblem(config);
  if (problem) { out.error(`checks: ${problem}. Nothing was run.`); return EXIT.notMeasured; }
  const histories = asked.flatMap((name) => byHand[name].history ?? []);
  const before = contentOf(root, histories);
  const automatic = Object.entries(always).map(([name, command]) => runCheck(name, command, root));
  const handRun = asked.map((name) => runCheck(name, byHand[name].command, root));
  if (contentOf(root, histories) !== before) { out.error(CHANGED_MEANWHILE); return EXIT.notMeasured; }
  const content = contentOf(root);
  remember(root, handRun, content);
  const changed = changedFiles(config, content);
  const covering = Object.values(byHand).some((c) => c.touches);
  const ran = [...automatic, ...handRun];
  report(out, { ran, left: byHandStatus(config, content, changed).filter((s) => !asked.includes(s.name)), where: whereOf(root, content),
    unknown: covering && !changed ? `what this change asks for by hand · no ${config.branches.base} to compare with` : '', command: self(root, flags.config) });
  if (ran.some((r) => r.result === 'FAILED')) return EXIT.failed;
  return ran.some((r) => r.result === 'NOT RUN') ? EXIT.notMeasured : EXIT.ok;
}
