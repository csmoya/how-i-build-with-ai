// ohc complexity: cyclomatic complexity per function, as a ratchet. No new function above the threshold, and no
// listed function gets more complex. A warning that never fails is a warning nobody reads.
//
//   ohc complexity [files...] [--threshold 10] [--fix-baseline] [--json] [--top 10]
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { parseFlags, toNumber, EXIT } from '../args.mjs';
import { listFunctions } from '../code/functions.mjs';
import { sourceFiles } from '../code/files.mjs';
import { worstByKey, compareToBaseline, readBaseline, writeBaseline, describeComparison } from '../ratchet.mjs';

const OPTIONS = { threshold: { type: 'string' }, 'fix-baseline': { type: 'boolean' }, json: { type: 'boolean' }, top: { type: 'string' } };

export function complexityRows(files, root) {
  return files.flatMap((file) => listFunctions(readFileSync(file, 'utf8')).map((fn) => ({ file: relative(root, file), ...fn })))
    .sort((a, b) => b.complexity - a.complexity);
}

export function summarizeComplexity(rows, threshold) {
  return { functions: rows.length, over: rows.filter((r) => r.complexity > threshold).length, max: rows[0]?.complexity ?? 0 };
}

const formatRow = (r) => `${String(r.complexity).padStart(4)}  ${r.file}:${r.line} ${r.name}`;

export async function run(argv, { config, out }) {
  const { flags, positionals } = parseFlags(argv, OPTIONS);
  const threshold = toNumber(flags.threshold, config.complexity.threshold);
  const files = positionals.length ? sourceFiles(config.root, positionals) : sourceFiles(config.root, config.sources, config.exclude);
  const rows = complexityRows(files, config.root);
  const summary = summarizeComplexity(rows, threshold);
  if (flags.json) { out.log(JSON.stringify(summary)); return EXIT.ok; }
  const over = worstByKey(rows.filter((r) => r.complexity > threshold), (r) => `${r.file} ${r.name}`, (r) => r.complexity);
  const baselinePath = config.at(config.complexity.baseline);
  if (flags['fix-baseline']) {
    writeBaseline(baselinePath, threshold, over);
    out.log(`Baseline fixed: ${Object.keys(over).length} functions above ${threshold}.`);
    return EXIT.ok;
  }
  const result = compareToBaseline(over, readBaseline(baselinePath));
  for (const line of describeComparison(result, threshold)) out.log(line);
  out.log(rows.slice(0, toNumber(flags.top, 5)).map(formatRow).join('\n'));
  const improved = result.improved.length ? ` · ${result.improved.length} improved: --fix-baseline` : '';
  out.log(`Complexity · ${summary.functions} functions in ${files.length} files · ${summary.over} above ${threshold} (baseline ${Object.keys(readBaseline(baselinePath)).length}) · max ${summary.max} · new ${result.added.length} · worse ${result.worse.length}${improved}`);
  return result.failed ? EXIT.failed : EXIT.ok;
}
