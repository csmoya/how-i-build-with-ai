// Observed RED. A golden case that has never been seen failing may assert nothing: its name certifies the promise and
// its body never tries to break it. So each golden promise must have been seen failing once, for its current wording:
// write the case before the code (or break the code it protects), run `ohc event-model --red <id>` while it fails, and
// the failure is recorded next to the promise's fingerprint. Rewording the promise asks for a new red.
import { spawnSync } from 'node:child_process';

export const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Runs only that golden test. Returns 'red' (it ran and failed), 'green' (it ran and passed) or 'missing' (no such test).
export function runGolden({ root, file, id }) {
  const pattern = `^golden ${escapeRegExp(id)}:`;
  // NODE_TEST_CONTEXT is dropped: inside a test run it would make the child report to the parent instead of printing.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', `--test-name-pattern=${pattern}`, file], { cwd: root, encoding: 'utf8', env });
  const out = `${r.stdout}\n${r.stderr}`;
  if (out.includes(`✖ golden ${id}:`)) return { state: 'red', out };
  if (out.includes(`✔ golden ${id}:`)) return { state: 'green', out };
  return { state: 'missing', out };
}

// Golden ids whose current fingerprint has no recorded red.
export const unobserved = (red, current) => Object.keys(current).filter((id) => red[id]?.fingerprint !== current[id]).sort();
