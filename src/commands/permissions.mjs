// ohc permissions: nobody can see or change what is not theirs. Every tool of the server is called by each identity in
// the config (a member of a shared space, someone connected with a code, a stranger, an anonymous account), with
// arguments that point at the owner's data. Secrets planted in the owner's data must not appear in what anyone else gets
// back, and the owner's data must not change. A baseline keeps each tool's permission class and what it answers to each
// identity, so a new tool or a changed outcome fails the gate until someone reviews it.
//
//   ohc permissions [--adapter path.mjs] [--baseline file.json] [--write-baseline] [--json]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFlags, EXIT } from '../args.mjs';
import { measure, failures, checkClasses, UNDECLARED, OUTCOME } from '../permissions/matrix.mjs';

const OPTIONS = { adapter: { type: 'string' }, baseline: { type: 'string' }, 'write-baseline': { type: 'boolean' }, json: { type: 'boolean' } };
const COMMENT = 'ohc permissions: the permission class of each tool and what it answers to each identity but the owner. Changing it says the change is fine.';

function printTable(result, out) {
  for (const [who, row] of Object.entries(result.matrix)) {
    const outcomes = Object.values(row);
    const count = (o) => outcomes.filter((x) => x === o).length;
    out.log(`${who.padEnd(10)} ${String(outcomes.length).padStart(3)} tools · respond ${count(OUTCOME.responds)} · refuse ${count(OUTCOME.refuses)}`);
  }
}

function writeBaseline(path, shown, result, old, out) {
  const problem = result.leaks.length || result.blind.length || result.ownerChanged;
  if (problem) { out.error('A baseline is not written while there are leaks, blind spots or a changed owner.'); return EXIT.failed; }
  const classes = Object.fromEntries(result.tools.map((t) => [t, old.classes?.[t] ?? UNDECLARED]));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ _comment: COMMENT, classes, matrix: result.matrix }, null, 2)}\n`);
  const pending = checkClasses(result.tools, classes).undeclared;
  out.log(`Baseline written to ${shown}${pending.length ? `; declare a class (read, write, destructive or sharing) for: ${pending.join(', ')}` : ''}`);
  return EXIT.ok;
}

// What has to be there before measuring: an adapter, and a baseline unless one is being written. Returns the reason it is not.
function missing(adapterPath, old, writing) {
  if (!adapterPath) return 'No adapter: set permissions.adapter in harness.config.json (or pass --adapter).';
  return !old && !writing ? 'No baseline yet: run with --write-baseline.' : null;
}

function applyGate(result, baseline, settings, out) {
  const found = failures(result, baseline, settings);
  for (const line of found) out.error(`  ${line}`);
  out.log(found.length ? `Permissions gate: FAILED (${found.length})` : 'Permissions gate: no leaks, the owner untouched, every tool classed and unchanged');
  return found.length ? EXIT.failed : EXIT.ok;
}

const load = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null);

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const settings = config.permissions, adapterPath = flags.adapter ?? settings.adapter, baselineName = flags.baseline ?? settings.baseline;
  const old = load(config.at(baselineName)), writing = flags['write-baseline'];
  const reason = missing(adapterPath, old, writing);
  if (reason) { out.error(reason); return EXIT.notMeasured; }
  const result = await measure(await import(pathToFileURL(config.at(adapterPath)).href), settings);
  if (flags.json) out.log(JSON.stringify(result, null, 2)); else printTable(result, out);
  return writing ? writeBaseline(config.at(baselineName), baselineName, result, old ?? {}, out) : applyGate(result, old, settings, out);
}
