// ohc discovery: does the model find the right tool when it searches for it? Scores every query in the query set
// with the tool-search model (src/discovery/scorer.mjs) and fails when a query the baseline found drops out of the
// top 5, naming the tool that took its place.
//
//   ohc discovery [-v] [--fix-baseline] [--tools tools.json]
//   ohc discovery --real [--if-changed] [--fix-baseline] [--model sonnet]     (Claude Code's own ToolSearch)
import { parseFlags, EXIT } from '../args.mjs';
import { measure, hitRates, marker } from '../discovery/evaluate.mjs';
import { readJsonl } from '../jsonl.mjs';
import { gate, writeFoundBaseline } from '../discovery/gate.mjs';
import { loadTools } from '../discovery/tools.mjs';
import { runReal } from '../discovery/real.mjs';

const OPTIONS = { verbose: { type: 'boolean', short: 'v' }, 'fix-baseline': { type: 'boolean' }, tools: { type: 'string' },
  real: { type: 'boolean' }, 'if-changed': { type: 'boolean' }, model: { type: 'string' } };

function printResults(results, verbose, out) {
  for (const r of results) if (verbose || r.pos < 0) out.log(`${marker(r)} ${r.q.padEnd(40)} -> ${r.top.slice(0, 3).join(', ')}`);
  const rows = Object.entries(hitRates(results)).sort(([a], [b]) => Number(a === 'total') - Number(b === 'total'));
  for (const [key, row] of rows) out.log(`${key.padEnd(6)} hit@1 ${row.at1}/${row.n}  hit@5 ${row.at5}/${row.n}`);
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  if (flags.real) return runReal(flags, { config, out });
  const tools = await loadTools(config, flags.tools);
  const results = measure(tools, readJsonl(config.at(config.discovery.queries)), config.server.name);
  printResults(results, flags.verbose, out);
  out.log(`tools ${tools.length} · approx. tokens of tools/list ${Math.round(JSON.stringify(tools).length / 3.5)}`);
  const baselinePath = config.at(config.discovery.baseline);
  if (!flags['fix-baseline']) return gate(results, baselinePath, out);
  writeFoundBaseline(baselinePath, results, `queries the tool-search model finds in the top 5; fixed ${new Date().toISOString().slice(0, 10)}`);
  out.log(`Baseline fixed: ${results.filter((r) => r.pos >= 0).length} of ${results.length} queries.`);
  return EXIT.ok;
}
