// ohc mutation-batches: the command Stryker's command runner calls for each mutant, in two batches. A mutant is almost
// always killed by the tests of its own module, yet the plain command runs every test file for every mutant. With a
// mutant active (Stryker sets __STRYKER_ACTIVE_MUTANT__), this finds the file the mutant is in and runs first the tests
// that import it. Only if the mutant survives does it run the rest, so a survivor still goes through every test and the
// result is the same as running them all at once. Without an active mutant (Stryker's initial run) it runs them all.
//
//   "commandRunner": { "command": "node bin/ohc.mjs mutation-batches test/a.test.js test/b.test.js ..." }
//   ohc mutation-batches [--import ./register.mjs] [--stryker-config stryker.config.json] <test files...>
//
// Some modules are imported by nearly every test, and then "the tests that import it" is the whole list. For those, list
// the first batch by hand in the Stryker config:  "_firstBatch": { "src/store.mjs": ["test/store.test.js"] }
//
// Where each mutant is: in the sandbox, instrumented code calls stryMutAct_9fa48("id"). The index id -> file is built
// once per sandbox and kept in .ohc-mutants.json, so the next mutant does not read the sources again.
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative, dirname, resolve } from 'node:path';
import { parseFlags, EXIT } from '../args.mjs';

const MARK = /stryMutAct_9fa48\("(\d+)"\)/g;
const IMPORT = /(?:from|import)\s+['"](\.{1,2}\/[^'"]+)['"]/g;
const INDEX = '.ohc-mutants.json';
const SKIPPED = new Set(['node_modules', 'reports']);

function* codeFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* codeFiles(path);
    else if (/\.[cm]?js$/.test(entry.name)) yield path;
  }
}

// Every instrumented file under `root`, with its mutant ids. Code that is not instrumented does not appear.
export function mutantIndex(root) {
  const index = {};
  for (const path of codeFiles(root)) {
    for (const [, id] of readFileSync(path, 'utf8').matchAll(MARK)) index[id] = relative(root, path);
  }
  return index;
}

function indexFor(root) {
  const path = join(root, INDEX);
  if (existsSync(path)) {
    try { return JSON.parse(readFileSync(path, 'utf8')); } catch { /* half written by another sandbox process: rebuilt below */ }
  }
  const index = mutantIndex(root);
  const temp = `${path}.${process.pid}`;
  writeFileSync(temp, JSON.stringify(index));
  renameSync(temp, path);
  return index;
}

// The tests that import the file directly (from '../src/a.mjs' or import '../src/a.mjs'), by resolved path.
export function testsFor(file, tests, root = '.') {
  const target = resolve(root, file);
  return tests.filter((test) => {
    const text = readFileSync(join(root, test), 'utf8');
    return [...text.matchAll(IMPORT)].some(([, spec]) => resolve(root, dirname(test), spec) === target);
  });
}

// The batches for one mutant: [first, rest]. No mutant, an unknown file, or no split to make: a single batch.
// `fixed` maps a file to its first batch by hand; only entries that are in the test list count.
export function plan(tests, file, root = '.', fixed = {}) {
  if (!file) return [tests];
  const first = fixed[file] ? tests.filter((t) => fixed[file].includes(t)) : testsFor(file, tests, root);
  const rest = tests.filter((t) => !first.includes(t));
  return first.length && rest.length ? [first, rest] : [tests];
}

function fixedFirstBatches(path) {
  try { return JSON.parse(readFileSync(path, 'utf8'))._firstBatch ?? {}; } catch { return {}; }
}

function runTests(files, imports) {
  // Without NODE_TEST_CONTEXT: if this runs inside another node --test (its own test does), the child would think it is a
  // process of that runner and exit 0 even when its tests fail.
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const args = [...imports.flatMap((file) => ['--import', file]), '--test', ...files];
  return spawnSync(process.execPath, args, { stdio: 'inherit', env }).status ?? EXIT.failed;
}

export async function run(argv, { config, out, env = process.env }) {
  const { flags, positionals: tests } = parseFlags(argv, { import: { type: 'string', multiple: true }, 'stryker-config': { type: 'string' } });
  if (!tests.length) { out.error('usage: ohc mutation-batches [--import file] [--stryker-config file] <test files...>'); return EXIT.notMeasured; }
  const root = process.cwd();
  const id = env.__STRYKER_ACTIVE_MUTANT__;
  const file = id === undefined ? null : indexFor(root)[id] ?? null;
  const strykerConfig = flags['stryker-config'] ? resolve(root, flags['stryker-config']) : config.at(config.mutation.config);
  for (const batch of plan(tests, file, root, fixedFirstBatches(strykerConfig))) {
    const code = runTests(batch, flags.import ?? []);
    if (code !== 0) return code;
  }
  return EXIT.ok;
}
