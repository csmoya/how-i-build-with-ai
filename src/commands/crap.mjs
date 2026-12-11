// ohc crap: CRAP per function (Change Risk Anti-Patterns) = complexity^2 * (1 - coverage)^3 + complexity.
// Above the threshold (30 by default) a function is risky to change: split it or test it. Coverage comes from the
// whole suite and is branch coverage where the function has branches (see rangeCoverage).
//
//   ohc crap [files...] [--threshold 30] [--top 15] [--ratchet] [--fix-baseline] [--json] [--lcov reports/lcov.info]
//
// --lcov reuses an existing lcov file instead of running the suite. --ratchet fails on a new function above the
// threshold or on a listed one that got worse; --fix-baseline accepts the current state.
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { parseFlags, toNumber, EXIT } from '../args.mjs';
import { listFunctions } from '../code/functions.mjs';
import { sourceFiles } from '../code/files.mjs';
import { parseLcov, rangeCoverage } from '../coverage/lcov.mjs';
import { runCoverage } from '../coverage/run-tests.mjs';
import { worstByKey, compareToBaseline, readBaseline, writeBaseline, describeComparison } from '../ratchet.mjs';

const OPTIONS = { threshold: { type: 'string' }, top: { type: 'string' }, ratchet: { type: 'boolean' }, 'fix-baseline': { type: 'boolean' },
  json: { type: 'boolean' }, lcov: { type: 'string' } };
const CRAP_SLACK = 0.5;

export const crapScore = (complexity, coverage) => complexity ** 2 * (1 - coverage) ** 3 + complexity;

export function crapRows(files, coverageByFile, root) {
  const rows = [];
  for (const file of files) {
    const record = coverageByFile.get(file);
    for (const fn of listFunctions(readFileSync(file, 'utf8'))) {
      const coverage = rangeCoverage(record, fn.line, fn.endLine);
      rows.push({ file: relative(root, file), line: fn.line, name: fn.name, complexity: fn.complexity, coverage, crap: crapScore(fn.complexity, coverage) });
    }
  }
  return rows.sort((a, b) => b.crap - a.crap);
}

export const formatRow = (r) => `${r.crap.toFixed(1).padStart(7)}  cc ${String(r.complexity).padStart(3)}  cov ${(100 * r.coverage).toFixed(0).padStart(3)} %  ${r.file}:${r.line} ${r.name}`;

// Returns the lcov path to read, or null with the reason when the suite could not produce one.
function obtainLcov(flags, config, out) {
  if (flags.lcov) return config.at(flags.lcov);
  if (process.env.OHC_COVERAGE_RUN) return config.at(config.crap.lcov);  // already inside a coverage run: do not recurse
  const lcovPath = config.at(config.crap.lcov);
  const run = runCoverage({ root: config.root, lcovPath, tests: config.tests });
  if (run.ok) return lcovPath;
  out.error(`The suite does not pass, so there is no trustworthy coverage and no CRAP.\n${run.detail}`);
  return null;
}

export function measureCrap(flags, positionals, config, out) {
  const lcovPath = obtainLcov(flags, config, out);
  if (!lcovPath || !existsSync(lcovPath)) return null;
  const files = positionals.length ? sourceFiles(config.root, positionals) : sourceFiles(config.root, config.sources, config.exclude);
  return { rows: crapRows(files, parseLcov(readFileSync(lcovPath, 'utf8'), config.root), config.root), files, lcovPath };
}

function ratchet(over, threshold, config, out) {
  const result = compareToBaseline(over, readBaseline(config.at(config.crap.baseline)), CRAP_SLACK);
  for (const line of describeComparison(result, threshold)) out.log(line);
  const improved = result.improved.length ? ` · ${result.improved.length} improved: run --fix-baseline so they cannot come back` : '';
  out.log(`CRAP (branches) · ${Object.keys(over).length} above ${threshold} · new ${result.added.length} · worse ${result.worse.length}${improved}`);
  return result.failed ? EXIT.failed : EXIT.ok;
}

export function summarizeCrap(rows, threshold) {
  return { functions: rows.length, over: rows.filter((r) => r.crap > threshold).length, max: rows.length ? Math.round(rows[0].crap * 10) / 10 : 0 };
}

export async function run(argv, { config, out }) {
  const { flags, positionals } = parseFlags(argv, OPTIONS);
  const threshold = toNumber(flags.threshold, config.crap.threshold);
  const measured = measureCrap(flags, positionals, config, out);
  if (!measured) return EXIT.notMeasured;
  const overRows = measured.rows.filter((r) => r.crap > threshold);
  const over = worstByKey(overRows, (r) => `${r.file} ${r.name}`, (r) => r.crap);
  if (flags.json) { out.log(JSON.stringify(summarizeCrap(measured.rows, threshold))); return EXIT.ok; }
  if (flags['fix-baseline']) {
    writeBaseline(config.at(config.crap.baseline), threshold, over);
    out.log(`Baseline fixed: ${Object.keys(over).length} functions above ${threshold}.`);
    return EXIT.ok;
  }
  if (flags.ratchet) return ratchet(over, threshold, config, out);
  out.log(`CRAP of ${measured.rows.length} functions in ${measured.files.length} files · threshold ${threshold} · above: ${overRows.length}\n`);
  out.log(measured.rows.slice(0, Math.max(toNumber(flags.top, 15), overRows.length)).map(formatRow).join('\n'));
  return overRows.length ? EXIT.failed : EXIT.ok;
}
