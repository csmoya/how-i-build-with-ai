// ohc metrics: one line per run with the quality measures, appended to a jsonl file, so the trend is visible across
// commits: line and branch coverage, CRAP and complexity above threshold, mutation score (read from the last Stryker
// JSON report if there is one) and size signals (largest file, lines over 120 characters).
//
//   ohc metrics [--lcov reports/lcov.info] [--dry-run]
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';
import { sourceFiles, readLines } from '../code/files.mjs';
import { lcovTotals } from '../coverage/lcov.mjs';
import { measureCrap, summarizeCrap } from './crap.mjs';
import { complexityRows, summarizeComplexity } from './complexity.mjs';

const pct = (hit, found) => (found ? Math.round((1000 * hit) / found) / 10 : null);
const KILLED = new Set(['Killed', 'Timeout']);
const SCORED = new Set(['Killed', 'Timeout', 'Survived', 'NoCoverage']);

// Mutation score from a Stryker JSON report: killed (or timed out) over every mutant that could have been killed.
export function mutationScore(report) {
  const statuses = Object.values(report.files ?? {}).flatMap((f) => f.mutants.map((m) => m.status));
  const scored = statuses.filter((s) => SCORED.has(s));
  return scored.length ? { pct: pct(scored.filter((s) => KILLED.has(s)).length, scored.length), mutants: scored.length } : null;
}

function gitCommit(root) {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}

export function sizeSignals(files) {
  const perFile = files.map(readLines);
  const lines = perFile.flat();
  return { largest_file_lines: Math.max(0, ...perFile.map((l) => l.length)), lines_over_120: lines.filter((l) => l.length > 120).length, source_lines: lines.length };
}

export function metricsRow({ lcovText, crap, complexity, mutation, size, commit, at }) {
  const t = lcovTotals(lcovText);
  return { at, commit, lines_pct: pct(t.linesHit, t.linesFound), branches_pct: pct(t.branchesHit, t.branchesFound),
    crap_over: crap.over, crap_max: crap.max, cc_over: complexity.over, cc_max: complexity.max, mutation, ...size };
}

function readMutation(config) {
  const path = config.at(config.metrics.mutationReport);
  return existsSync(path) ? mutationScore(JSON.parse(readFileSync(path, 'utf8'))) : null;
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, { lcov: { type: 'string' }, 'dry-run': { type: 'boolean' } });
  const measured = measureCrap(flags, [], config, out);
  if (!measured) return EXIT.notMeasured;
  const files = sourceFiles(config.root, config.sources, config.exclude);
  const row = metricsRow({ lcovText: readFileSync(measured.lcovPath, 'utf8'), crap: summarizeCrap(measured.rows, config.crap.threshold),
    complexity: summarizeComplexity(complexityRows(files, config.root), config.complexity.threshold), mutation: readMutation(config),
    size: sizeSignals(files), commit: gitCommit(config.root), at: new Date().toISOString().slice(0, 19) });
  if (!flags['dry-run']) {
    mkdirSync(dirname(config.at(config.metrics.file)), { recursive: true });
    appendFileSync(config.at(config.metrics.file), `${JSON.stringify(row)}\n`);
  }
  out.log(JSON.stringify(row));
  return EXIT.ok;
}
