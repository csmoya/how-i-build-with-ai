// ohc event-model: layer 8, the event model of the business, kept in step with the code.
//
//   ohc event-model            check the model: ids, lanes, reads, decisions, cited scenarios and tests, tool names,
//                              and that no golden promise was reworded since its fingerprint was pinned
//   ohc event-model --pin      pin the fingerprints, after reviewing the case of every reworded promise
//   ohc event-model --risk     which slices have complex code and few golden promises, and which functions mix
//                              several slices (where to split). Runs the suite twice: coverage, then a traced run.
//                              --reuse takes the last runs from reports/ instead. --top N limits each list.
//
// The golden promises themselves run as ordinary tests (see src/event-model/golden.mjs).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFlags, toNumber, EXIT } from '../args.mjs';
import { loadModel, checkModel, fingerprints, changedFingerprints } from '../event-model/model.mjs';
import { toolFunctions, sliceRisk } from '../event-model/risk.mjs';
import { measureCrap } from './crap.mjs';

const OPTIONS = { pin: { type: 'boolean' }, risk: { type: 'boolean' }, reuse: { type: 'boolean' }, top: { type: 'string' } };
const SCENARIO_EXTENSIONS = ['.json', '.yaml', '.yml'];

function citedExists(config) {
  const dir = config.at(config.scenarios.dir);
  return (o) => (o.scenario ? SCENARIO_EXTENSIONS.some((ext) => existsSync(join(dir, o.scenario + ext))) : existsSync(config.at(o.test)));
}

async function toolNames(config) {
  const t = config.eventModel.tools;
  if (!t) return null;
  const list = (await import(pathToFileURL(config.at(t.module)).href))[t.export];
  return new Set(list.map((x) => x.name));
}

const readPinned = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).fingerprints : {});

async function check(model, config, out) {
  const problems = checkModel(model, { exists: citedExists(config), tools: await toolNames(config) });
  const changed = changedFingerprints(readPinned(config.at(config.eventModel.fingerprints)), fingerprints(model));
  for (const p of problems) out.log(`MODEL ${p}`);
  for (const id of changed) out.log(`REWORDED ${id}: review its golden case, then run ohc event-model --pin`);
  const specs = model.slices.flatMap((s) => s.specs || []);
  out.log(`Event model · ${model.slices.length} slices · ${specs.length} promises · ${specs.filter((s) => s.golden).length} golden · ${problems.length} problems · ${changed.length} reworded`);
  return problems.length || changed.length ? EXIT.failed : EXIT.ok;
}

function pin(model, config, out) {
  const fp = fingerprints(model);
  writeFileSync(config.at(config.eventModel.fingerprints), JSON.stringify({ fingerprints: fp }, null, 2) + '\n');
  out.log(`Pinned ${Object.keys(fp).length} golden promises.`);
  return EXIT.ok;
}

function tracedRun(config, out) {
  const t = config.eventModel.trace;
  const dir = config.at(config.eventModel.traceDir);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env, OHC_TRACE: JSON.stringify({ ...t, dir, root: config.root, sources: config.sources }) };
  const preload = new URL('../event-model/trace-preload.mjs', import.meta.url).href;
  const run = spawnSync(process.execPath, ['--import', preload, '--test', ...config.tests], { cwd: config.root, encoding: 'utf8', env });
  if (run.status !== 0) { out.error(`The suite does not pass with the tracer on.\n${`${run.stdout}\n${run.stderr}`.slice(-2000)}`); return null; }
  return dir;
}

const fmt = (f) => `${f.name} (cc ${f.complexity}, ${Math.round(100 * f.coverage)} %)`;

function report(result, top, out) {
  out.log('1. Slices at risk: complex code behind them and few golden promises\n');
  for (const s of result.atRisk.slice(0, top)) {
    const worst = [...s.functions].sort((a, b) => b.complexity - a.complexity).slice(0, 3).map(fmt).join(', ');
    out.log(`  ${s.id.padEnd(20)} ${String(s.functions.length).padStart(3)} fn · max cc ${s.maxComplexity} · max CRAP ${s.maxCrap.toFixed(0)} · ${s.golden} golden of ${s.promises} promises${worst ? `\n  ${''.padEnd(20)} ${worst}` : ''}`);
  }
  out.log('\n2. Functions that mix slices: candidates to split, one function per slice\n');
  for (const m of result.mixing.slice(0, top)) out.log(`  cc ${m.fn.complexity} · ${m.fn.file}:${m.fn.line} ${m.fn.name}\n       ${m.slices.join(', ')}`);
  if (!result.mixing.length) out.log('  none');
  const untraced = result.atRisk.filter((s) => s.untraced.length);
  out.log('\n3. Tools in the model that no test calls\n');
  out.log(untraced.length ? untraced.map((s) => `  ${s.id}: ${s.untraced.join(', ')}`).join('\n') : '  none');
}

function risk(model, flags, config, out) {
  if (!config.eventModel.trace) { out.error('eventModel.trace is not configured: name the module and the exported dispatcher to trace.'); return EXIT.notMeasured; }
  const measured = measureCrap(flags.reuse ? { lcov: config.crap.lcov } : {}, [], config, out);
  const dir = flags.reuse && existsSync(config.at(config.eventModel.traceDir)) ? config.at(config.eventModel.traceDir) : tracedRun(config, out);
  if (!measured || !dir) return EXIT.notMeasured;
  const traces = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  const tools = toolFunctions(traces, measured.rows, (file) => readFileSync(config.at(file), 'utf8'));
  report(sliceRisk(model, tools, config.eventModel), toNumber(flags.top, 10), out);
  return EXIT.ok;
}

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const file = config.at(config.eventModel.model);
  if (!existsSync(file)) { out.error(`No event model at ${config.eventModel.model}.`); return EXIT.notMeasured; }
  const model = loadModel(file);
  if (flags.pin) return pin(model, config, out);
  if (flags.risk) return risk(model, flags, config, out);
  return check(model, config, out);
}
