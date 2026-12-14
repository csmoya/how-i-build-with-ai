// The discovery gate, shared by the model run and the real run: no query the baseline found may be lost.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { EXIT } from '../args.mjs';
import { lostQueries } from './evaluate.mjs';

// What took the lost query's place: the tools now on top, nothing at all (no word of the query scores), or the query
// is gone from the file.
export function describeLoss(results, q) {
  const result = results.find((r) => r.q === q);
  if (!result) return `"${q}" -> no longer in the query file`;
  return `"${q}" -> ${result.top.slice(0, 3).join(', ') || 'no tool at all: no word of the query scores'}`;
}

export function gate(results, baselinePath, out) {
  if (!existsSync(baselinePath)) { out.error(`No baseline at ${baselinePath}: run with --fix-baseline first.`); return EXIT.notMeasured; }
  const lost = lostQueries(results, JSON.parse(readFileSync(baselinePath, 'utf8')).found);
  for (const q of lost) out.error(`  lost: ${describeLoss(results, q)}`);
  if (lost.length) { out.error(`Discovery gate: ${lost.length} queries that were found are now lost.`); return EXIT.failed; }
  out.log('Discovery gate: every query in the baseline is still found.');
  return EXIT.ok;
}

export function writeFoundBaseline(path, results, note) {
  writeFileSync(path, `${JSON.stringify({ _: note, found: results.filter((r) => r.pos >= 0).map((r) => r.q) }, null, 2)}\n`);
}
