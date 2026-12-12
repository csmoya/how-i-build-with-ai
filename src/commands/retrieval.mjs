// ohc retrieval: does search bring back what it should, all of it and not just one? Reads a golden set
// ({"id", "query", "expected": [ids]} per line) and gets results either from a results file ({"id", "results": [ids]}
// per line) or from an adapter module that exports `search(query, k)` and returns ids in rank order. Deterministic:
// same corpus and same query, same numbers. The gate fails when any metric drops more than the tolerance.
//
//   ohc retrieval [--results results.jsonl | --adapter path.mjs] [--golden g.jsonl] [--write-baseline] [--no-gate] [--json]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseFlags, EXIT, percent } from '../args.mjs';
import { readJsonl } from '../jsonl.mjs';
import { caseMetrics, aggregate, gate, examOf, repeatedCases } from '../retrieval/metrics.mjs';

const OPTIONS = { results: { type: 'string' }, adapter: { type: 'string' }, golden: { type: 'string' }, baseline: { type: 'string' },
  'write-baseline': { type: 'boolean' }, 'no-gate': { type: 'boolean' }, json: { type: 'boolean' } };
const SHOWN = ['hit_5', 'recall_5', 'recall_10', 'mrr', 'p_1', 'zero_result_rate', 'multi_hit_5', 'multi_recall_5'];

async function resultSource(flags, config) {
  if (flags.results) {
    const byId = new Map(readJsonl(config.at(flags.results)).map((r) => [r.id, r.results]));
    return async (c) => byId.get(c.id) ?? [];
  }
  const adapterPath = flags.adapter ?? config.retrieval.adapter;
  if (!adapterPath) return null;
  const adapter = await import(pathToFileURL(config.at(adapterPath)).href);
  return (c) => adapter.search(c.query, config.retrieval.k);
}

export async function evaluateGolden(cases, getResults) {
  const rows = [];
  for (const c of cases) {
    const got = (await getResults(c)).map(String);
    rows.push({ id: c.id, query: c.query, expected: c.expected.length, ...caseMetrics(c.expected.map(String), got), top: got.slice(0, 3) });
  }
  return rows;
}

function printMetrics(metrics, rows, out) {
  out.log(`Retrieval · ${metrics.cases} queries (${metrics.multi_cases} with several expected results)`);
  for (const key of SHOWN) if (key in metrics) out.log(`  ${key.padEnd(17)} ${key === 'mrr' ? metrics[key].toFixed(3) : percent(metrics[key])}`);
  for (const r of rows.filter((x) => x.recall10 < 1)) out.log(`  partial: ${r.id} "${r.query}" recall@10 ${r.recall10.toFixed(2)} top ${r.top.join(', ')}`);
}

function applyGate(metrics, exam, baselinePath, tolerance, out) {
  if (!existsSync(baselinePath)) { out.error('No baseline yet: run with --write-baseline.'); return EXIT.notMeasured; }
  const failures = gate(metrics, JSON.parse(readFileSync(baselinePath, 'utf8')), tolerance, exam);
  for (const f of failures) out.error(`  ${f}`);
  out.log(failures.length ? 'Retrieval gate: FAILED' : 'Retrieval gate: nothing below the baseline, and the same exam or a harder one');
  return failures.length ? EXIT.failed : EXIT.ok;
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const getResults = await resultSource(flags, config);
  if (!getResults) { out.error('No results: pass --results <file> or set retrieval.adapter in harness.config.json.'); return EXIT.notMeasured; }
  const cases = readJsonl(config.at(flags.golden ?? config.retrieval.golden));
  const repeated = repeatedCases(cases);
  if (repeated.length) { out.error(`The golden set has repeated cases (each copy would weigh in the mean):\n  ${repeated.join('\n  ')}`); return EXIT.notMeasured; }
  const rows = await evaluateGolden(cases, getResults);
  const metrics = aggregate(rows);
  if (flags.json) out.log(JSON.stringify({ metrics, rows }, null, 2)); else printMetrics(metrics, rows, out);
  const baselinePath = config.at(flags.baseline ?? config.retrieval.baseline);
  if (flags['write-baseline']) { writeFileSync(baselinePath, `${JSON.stringify({ ...metrics, exam: examOf(cases) }, null, 2)}\n`); out.log(`Baseline written to ${flags.baseline ?? config.retrieval.baseline}`); return EXIT.ok; }
  return flags['no-gate'] ? EXIT.ok : applyGate(metrics, examOf(cases), baselinePath, config.retrieval.tolerance, out);
}
