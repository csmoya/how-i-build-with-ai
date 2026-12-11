// ohc scenarios: QA with the real model against the real server. Each scenario is a conversation written the way a
// person would have it, plus deterministic expectations. Models are not deterministic, so each scenario runs N times
// and the result is a pass rate, compared with the scenario's history.
//
//   ohc scenarios [-n 3] [-s name ...] [--model sonnet] [-j 4] [--timeout 300] [--no-history]
//
// Exit codes: 0 every run passed, 1 some run failed, 2 could not measure (no claude CLI, or every turn errored).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFlags, toNumber, EXIT } from '../args.mjs';
import { claudeAvailable } from '../claude.mjs';
import { loadScenarios } from '../scenarios/load.mjs';
import { runAll, runScenarioOnce } from '../scenarios/runner.mjs';
import { buildReport, groupByScenario } from '../scenarios/report.mjs';
import { readHistory, historyLines, appendHistory } from '../scenarios/history.mjs';

const OPTIONS = { runs: { type: 'string', short: 'n' }, scenario: { type: 'string', short: 's', multiple: true }, model: { type: 'string' },
  jobs: { type: 'string', short: 'j' }, timeout: { type: 'string' }, 'no-history': { type: 'boolean' } };

const stamp = () => new Date().toISOString().slice(0, 19);

function commitOf(root) {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}

// Every run errored and no tool was ever called: the model never ran (auth, network, limits). That is not a verdict.
export const nothingMeasured = (runs) => runs.length > 0 && runs.every((r) => r.errors.length && !r.calls.length);

function settings(flags, config) {
  const s = config.scenarios;
  return { runs: toNumber(flags.runs, s.runs), model: flags.model ?? s.model, jobs: toNumber(flags.jobs, s.jobs), timeoutSeconds: toNumber(flags.timeout, s.timeoutSeconds) };
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const opts = settings(flags, config);
  const scenarios = await loadScenarios(config.at(config.scenarios.dir), flags.scenario);
  if (!scenarios.length) { out.error('No scenarios matched.'); return EXIT.notMeasured; }
  if (!claudeAvailable()) { out.error('scenarios: the claude CLI is not available; could not measure.'); return EXIT.notMeasured; }
  const outDir = join(config.at(config.scenarios.outDir), stamp().replace(/[-:]/g, '').replace('T', '-'));
  mkdirSync(outDir, { recursive: true });
  const jobs = scenarios.flatMap((sc) => Array.from({ length: opts.runs }, (_, i) => [sc, i + 1]));
  const runs = await runAll(jobs, opts.jobs, ([sc, i]) => runScenarioOnce(sc, i, { config, outDir, ...opts }),
    (r) => out.error(`${r.passed ? 'ok  ' : 'FAIL'} ${r.scenario} #${r.run}`));
  if (nothingMeasured(runs)) { out.error(`scenarios: no run reached the model (${runs[0].errors[0]}); could not measure.`); return EXIT.notMeasured; }
  const historyPath = config.at(config.scenarios.history);
  const report = buildReport(runs, { history: readHistory(historyPath), model: opts.model, drop: config.scenarios.dropAlert, outDir, at: stamp() });
  writeFileSync(join(outDir, 'report.md'), `${report.text}\n`);
  if (!flags['no-history']) appendHistory(historyPath, historyLines(groupByScenario(runs), { at: stamp(), commit: commitOf(config.root), model: opts.model }));
  out.log(report.text);
  return report.allPassed ? EXIT.ok : EXIT.failed;
}
