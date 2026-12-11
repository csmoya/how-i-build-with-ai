// Runs the configured test files once under `node --test` with coverage and writes an lcov file. One run feeds both
// CRAP and the trend metrics. Coverage is only as good as the suite: if the suite fails, there is no number.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function coverageArgs(lcovPath, testPatterns) {
  return ['--test', '--experimental-test-coverage', '--test-reporter=lcov', `--test-reporter-destination=${lcovPath}`, ...testPatterns];
}

export function runCoverage({ root, lcovPath, tests }) {
  mkdirSync(dirname(lcovPath), { recursive: true });
  const run = spawnSync(process.execPath, coverageArgs(lcovPath, tests), { cwd: root, encoding: 'utf8', env: { ...process.env, OHC_COVERAGE_RUN: '1' } });
  return run.status === 0 ? { ok: true } : { ok: false, detail: `${run.stdout}\n${run.stderr}`.slice(-2000) };
}
