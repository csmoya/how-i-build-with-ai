// The `ohc` command line: one entry point, one module per command. Each command exports
// run(argv, { config, out }) and returns an exit code (0 ok, 1 gate failed, 2 could not measure).
import { loadConfig } from './config.mjs';

export const COMMANDS = {
  crap: { load: () => import('./commands/crap.mjs'), about: 'CRAP per function from branch coverage; --ratchet against a baseline' },
  complexity: { load: () => import('./commands/complexity.mjs'), about: 'cyclomatic complexity per function, as a ratchet' },
  'mutation-changed': { load: () => import('./commands/mutation-changed.mjs'), about: 'Stryker only on mutated files changed against a base ref' },
  'mutation-batches': { load: () => import('./commands/mutation-batches.mjs'), about: 'Stryker command runner: tests of the mutated file first, the rest only if it survives' },
  'stryker-ranges': { load: () => import('./commands/stryker-ranges.mjs'), about: 'self-check: Stryker line ranges still contain their functions' },
  metrics: { load: () => import('./commands/metrics.mjs'), about: 'append one trend line of quality measures to a jsonl file' },
  discovery: { load: () => import('./commands/discovery.mjs'), about: 'tool-discovery gate over a query set; --real runs Claude Code' },
  retrieval: { load: () => import('./commands/retrieval.mjs'), about: 'hit@5, recall@k, MRR, P@1 against a baseline' },
  'event-model': { load: () => import('./commands/event-model.mjs'), about: 'the business as an event model: checks, golden fingerprints, --risk (where to split)' },
  english: { load: () => import('./commands/english.mjs'), about: 'names and comments in English (JavaScript and Python); strings are content and are not read' },
  permissions: { load: () => import('./commands/permissions.mjs'), about: 'nobody sees or changes what is not theirs: every tool by every identity, secret seals, a baseline' },
  cases: { load: () => import('./commands/cases.mjs'), about: 'real usage to test cases: proposes what the harness is missing, ranked and classified (no tests written)' },
  review: { load: () => import('./commands/review.mjs'), about: 'a reviewer with a fresh context reads the change for bugs and for security; a second one checks its findings' },
  branches: { load: () => import('./commands/branches.mjs'), about: 'every branch still there is finished (delete it) or open for a written reason with a date' },
  private: { load: () => import('./commands/private.mjs'), about: 'nothing private goes out: the terms of a local, Git-ignored list, looked for in what a push sends' },
  'loose-ends': { load: () => import('./commands/loose-ends.mjs'), about: 'everything left open and whose move it is: work in no commit, unclosed chats, items that ran out; reads only' },
  close: { load: () => import('./commands/close.mjs'), about: 'what this chat leaves: --nothing (checked against Git), --left "what" --who --until, or --done <id> --why' },
  untouched: { load: () => import('./commands/untouched.mjs'), about: 'runs a command and fails if it changed the working tree: a test run should leave the repository as it found it' },
  learn: { load: () => import('./commands/learn.mjs'), about: 'a daily loop over real usage: the same counts every day, a ledger of findings, regressions, fixes measured before and after' },
  numbers: { load: () => import('./commands/numbers.mjs'), about: 'from the history of the base: commits taken back, lines rewritten while new, time to reach the base' },
  'only-here': { load: () => import('./commands/only-here.mjs'), about: 'work that exists only on this computer: no remote, not pushed, in no commit; reads, pushes nothing' },
  differential: { load: () => import('./commands/differential.mjs'), about: 'the same generated calls against the server at a base ref and now: every answer and the final state compared' },
  protected: { load: () => import('./commands/protected.mjs'), about: 'protected checks (tests, baselines, the harness itself) changed against a base ref; for CI' },
  checks: { load: () => import('./commands/checks.mjs'), about: 'one table per change: what passed, what failed and what did not run, tied to the content it ran on' },
  scenarios: { load: () => import('./commands/scenarios.mjs'), about: 'QA scenarios run with real Claude, judged by deterministic checks' },
};

export function usage() {
  const width = Math.max(...Object.keys(COMMANDS).map((k) => k.length));
  return ['usage: ohc <command> [options] [--config harness.config.json]', '',
    ...Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(width)}  ${c.about}`),
    '', 'exit codes: 0 ok · 1 gate failed · 2 could not measure (warn, do not block)'].join('\n');
}

// --config is shared by every command, so it is read here before the command parses its own flags.
export function configPathFrom(argv) {
  // What comes after -- belongs to the command ohc runs, not to ohc.
  const end = argv.indexOf('--');
  const own = end < 0 ? argv : argv.slice(0, end);
  const i = own.findIndex((a) => a === '--config' || a.startsWith('--config='));
  if (i < 0) return undefined;
  return argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1];
}

export const consoleOut = { log: (m) => console.log(m), error: (m) => console.error(m) };

export async function main(argv, out = consoleOut) {
  const [name, ...rest] = argv;
  const command = COMMANDS[name];
  if (!command) { out.error(usage()); return name ? 1 : 0; }
  const config = loadConfig({ path: configPathFrom(rest) });
  try {
    return await (await command.load()).run(rest, { config, out });
  } catch (e) {
    out.error(`ohc ${name}: ${e.message}`);
    return 1;
  }
}
