// ohc event-model: layer 8, the event model of the business, kept in step with the code.
//
//   ohc event-model            check the model: ids, lanes, reads, decisions, cited scenarios and tests, tool names,
//                              and that no golden promise was reworded since its fingerprint was pinned
//   ohc event-model --pin      pin the fingerprints, after reviewing the case of every reworded promise
//                              (--grandfather also accepts today's golden promises as seen red, to adopt the layer)
//   ohc event-model --red ID   run that golden case and record that it fails: write the case before the code, or break
//                              the code it protects. A golden promise never seen failing does not pass the check.
//   ohc event-model --examine  a source-blind examiner (Claude Code or Codex, run locally) writes a check of each golden
//                              promise from the promise and the tool contract alone; the harness runs it on the server.
//                              --only ID examines one promise.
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
import { runGolden, unobserved } from '../event-model/red.mjs';
import { examineSpec, askAgent } from '../event-model/examine.mjs';
import { goldenSpecs } from '../event-model/model.mjs';
import { measureCrap } from './crap.mjs';

const OPTIONS = { pin: { type: 'boolean' }, grandfather: { type: 'boolean' }, red: { type: 'string' }, examine: { type: 'boolean' }, only: { type: 'string' },
  risk: { type: 'boolean' }, reuse: { type: 'boolean' }, top: { type: 'string' } };
const SCENARIO_EXTENSIONS = ['.json', '.yaml', '.yml'];

function citedExists(config) {
  const dir = config.at(config.scenarios.dir);
  return (o) => (o.scenario ? SCENARIO_EXTENSIONS.some((ext) => existsSync(join(dir, o.scenario + ext))) : existsSync(config.at(o.test)));
}

async function toolList(config) {
  const t = config.eventModel.tools;
  return t ? (await import(pathToFileURL(config.at(t.module)).href))[t.export] : null;
}

// The pinned file: { fingerprints: { id: hash }, red: { id: { fingerprint, at } } }.
const readPinned = (file) => ({ fingerprints: {}, red: {}, ...(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) });
const writePinned = (file, pinned) => writeFileSync(file, JSON.stringify({ fingerprints: pinned.fingerprints, red: pinned.red }, null, 2) + '\n');

// Every refusal says what is wrong, why it matters and how to fix it.
const REFUSE = {
  reworded: (id) => `REWORDED ${id} · its golden case may still check the old wording · review the case, run ohc event-model --red ${id} while it fails, then --pin`,
  unobserved: (id) => `UNOBSERVED ${id} · a golden case never seen failing may assert nothing · break the code it protects (or write the case first) and run ohc event-model --red ${id}`,
};

async function check(model, config, out) {
  const tools = await toolList(config);
  const problems = checkModel(model, { exists: citedExists(config), tools: tools && new Set(tools.map((x) => x.name)) });
  const pinned = readPinned(config.at(config.eventModel.fingerprints));
  const current = fingerprints(model);
  const changed = changedFingerprints(pinned.fingerprints, current);
  const notSeen = unobserved(pinned.red, current).filter((id) => !changed.includes(id));
  for (const p of problems) out.log(`MODEL ${p}`);
  for (const id of changed) out.log(REFUSE.reworded(id));
  for (const id of notSeen) out.log(REFUSE.unobserved(id));
  const specs = model.slices.flatMap((s) => s.specs || []);
  out.log(`Event model · ${model.slices.length} slices · ${specs.length} promises · ${specs.filter((s) => s.golden).length} golden · ${problems.length} problems · ${changed.length} reworded · ${notSeen.length} never seen red`);
  return problems.length || changed.length || notSeen.length ? EXIT.failed : EXIT.ok;
}

function pin(model, flags, config, out) {
  const file = config.at(config.eventModel.fingerprints);
  const pinned = readPinned(file);
  pinned.fingerprints = fingerprints(model);
  if (flags.grandfather) for (const [id, fingerprint] of Object.entries(pinned.fingerprints)) pinned.red[id] ||= { fingerprint, at: 'grandfathered' };
  writePinned(file, pinned);
  out.log(`Pinned ${Object.keys(pinned.fingerprints).length} golden promises.`);
  return EXIT.ok;
}

function red(model, id, config, out) {
  const fingerprint = fingerprints(model)[id];
  if (!fingerprint) { out.error(`NO GOLDEN ${id} · there is no golden promise with that id · check the id in the model`); return EXIT.failed; }
  const run = runGolden({ root: config.root, file: config.at(config.eventModel.goldenTests), id });
  if (run.state !== 'red') {
    out.error(run.state === 'green'
      ? `STILL GREEN ${id} · a case that passes now proves nothing about whether it can fail · break the code it protects, or write the case before the code, and run --red again`
      : `NOT RUN ${id} · no test named "golden ${id}:" ran in ${config.eventModel.goldenTests} · register it with goldenTests and check eventModel.goldenTests`);
    return EXIT.failed;
  }
  const file = config.at(config.eventModel.fingerprints);
  const pinned = readPinned(file);
  pinned.red[id] = { fingerprint, at: new Date().toISOString() };
  writePinned(file, pinned);
  out.log(`Seen red: ${id}. Now make it pass.`);
  return EXIT.ok;
}

async function examine(model, flags, config, out) {
  const examiner = config.eventModel.examiner;
  const tools = await toolList(config);
  if (!examiner?.cli || !tools || !config.eventModel.adapter) {
    out.error('The examiner needs eventModel.examiner.cli (claude or codex), eventModel.tools and eventModel.adapter.');
    return EXIT.notMeasured;
  }
  const specs = goldenSpecs(model).filter((s) => !flags.only || s.id === flags.only);
  const results = specs.map((spec) => examineSpec(spec, { tools, adapter: config.at(config.eventModel.adapter), ask: (prompt) => askAgent(examiner, prompt) }));
  for (const r of results) out.log(`${r.verdict.toUpperCase().padEnd(12)} ${r.id}${r.verdict === 'holds' ? '' : `\n  ${(r.detail || '').replace(/\n/g, '\n  ')}${r.file ? `\n  blind check: ${r.file}` : ''}`}`);
  const count = (v) => results.filter((r) => r.verdict === v).length;
  out.log(`Blind examination (${examiner.cli}) · ${results.length} promises · ${count('holds')} hold · ${count('broken')} broken · ${count('not-examined')} not examined`);
  if (count('broken')) return EXIT.failed;
  return count('not-examined') === results.length ? EXIT.notMeasured : EXIT.ok;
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
  if (flags.pin) return pin(model, flags, config, out);
  if (flags.red) return red(model, flags.red, config, out);
  if (flags.examine) return examine(model, flags, config, out);
  if (flags.risk) return risk(model, flags, config, out);
  return check(model, config, out);
}
