// ohc event-model: layer 8, the event model of the business, kept in step with the code.
//
//   ohc event-model            check the model: ids, lanes, reads, decisions, cited scenarios and tests, tool names,
//                              and that no golden promise was reworded since its fingerprint was pinned. It also names,
//                              without failing, the events no slice reads and the results whose verdict does not match the
//                              target (DOUBTFUL) or cannot be set against it (NOT COMPARED)
//   ohc event-model --gherkin  write the promises as Gherkin .feature files, in the language of the business, for a
//                              person to read and approve without opening code. The check fails while they are stale.
//   ohc event-model --approve ID [--by NAME]
//                              a person approves a golden promise as worded, before any code is written for it.
//   ohc event-model --red ID   run that golden case and record that it fails: write the case after approval and before
//                              the code. Order: approve → red → green. A golden promise not approved, or never seen
//                              failing, does not pass the check.
//   ohc event-model --pin      pin the fingerprints, after reviewing the case of every reworded promise
//                              (--grandfather also accepts today's golden promises as approved and seen red, once, to
//                              adopt the layer on a codebase that already has cases)
//   ohc event-model --ost      the opportunity solution tree: outcome, opportunities and ideas, each idea with its
//                              filter verdict (in the plan, measure first or below the bar), its slices and its result.
//                              The check refuses a slice that serves no idea, an idea in the plan that fails the
//                              filters, and a metric that was due and nobody read. --approve refuses a promise whose
//                              slice serves no idea in the plan.
//   ohc event-model --read-usage
//                              read real usage through your adapter (eventModel.usage) and add one reading to the readings
//                              file: the outcome metric today, and the answers to the opportunities that name a reader.
//                              The check fails with OUTCOME UNREAD when the last reading is older than outcome.readEveryDays.
//   ohc event-model --questions
//                              the open questions of the model, in plain words with the recommended answer. With
//                              eventModel.questions.send set, the ones not sent yet go to that command as JSON on stdin,
//                              once per wording, so they reach whoever decides on their own.
//   ohc event-model --examine  a source-blind examiner (Claude Code or Codex, run locally) writes a check of each golden
//                              promise from the promise and the tool contract alone; the harness runs it on the server.
//                              --only ID examines one promise.
//   ohc event-model --risk     which slices have complex code and few golden promises, and which functions mix
//                              several slices (where to split). Runs the suite twice: coverage, then a traced run.
//                              --reuse takes the last runs from reports/ instead. --top N limits each list.
//
//   ohc event-model --delta   the model against what really happened, from the traces of the usage adapter: events promised and
//                              never fired, tools called that no slice lists, drift against the previous delta, events that
//                              rest on one account. Writes eventModel.delta.out, keeps counts in eventModel.delta.history.
//                              --days N sets the window. --gate exits 1 on an unmodelled tool or when a slice in
//                              eventModel.delta.requireFired never fired; 2 with no usage adapter. Suggests, never edits.
//
// The golden promises themselves run as ordinary tests (see src/event-model/golden.mjs).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFlags, toNumber, EXIT } from '../args.mjs';
import { loadModel, checkModel, unreadEvents, fingerprints, changedFingerprints } from '../event-model/model.mjs';
import { toolFunctions, sliceRisk } from '../event-model/risk.mjs';
import { runGolden, unobserved } from '../event-model/red.mjs';
import { examineSpec, askAgent } from '../event-model/examine.mjs';
import { goldenSpecs } from '../event-model/model.mjs';
import { toFeatures, staleFeatures } from '../event-model/gherkin.mjs';
import { openQuestions, unsent, plainText, withoutRecommendation } from '../event-model/questions.mjs';
import { checkOst, approvalBlock, treeText, noEffectSlices, doubtfulResults } from '../event-model/ost.mjs';
import { reading, addReading, readingsJs, answer, outcomeValue } from '../event-model/usage.mjs';

// The date the metric reads are checked against: OHC_TODAY (tests), else eventModel.asOf (an example frozen on a date),
// else today.
let asOf = null;
const today = () => process.env.OHC_TODAY || asOf || new Date().toISOString().slice(0, 10);
const readingsFile = (config) => config.at(config.eventModel.readings);
function loadReadings(config) {
  const file = readingsFile(config);
  if (!existsSync(file)) return [];
  const window = {};
  new Function('window', readFileSync(file, 'utf8'))(window);
  return window.READINGS || [];
}
import { delta, parseHistory, addHistory, historyText } from '../event-model/delta.mjs';
import { report as deltaReport, summary as deltaSummary } from '../event-model/delta-report.mjs';
import { measureCrap } from './crap.mjs';

const OPTIONS = { 'read-usage': { type: 'boolean' }, pin: { type: 'boolean' }, grandfather: { type: 'boolean' }, red: { type: 'string' }, gherkin: { type: 'boolean' },
  approve: { type: 'string' }, by: { type: 'string' }, questions: { type: 'boolean' }, ost: { type: 'boolean' }, examine: { type: 'boolean' }, only: { type: 'string' },
  risk: { type: 'boolean' }, delta: { type: 'boolean' }, gate: { type: 'boolean' }, days: { type: 'string' }, reuse: { type: 'boolean' }, top: { type: 'string' } };
const SCENARIO_EXTENSIONS = ['.json', '.yaml', '.yml'];

function citedExists(config) {
  const dir = config.at(config.scenarios.dir);
  return (o) => (o.scenario ? SCENARIO_EXTENSIONS.some((ext) => existsSync(join(dir, o.scenario + ext))) : existsSync(config.at(o.test)));
}

async function toolList(config) {
  const t = config.eventModel.tools;
  return t ? (await import(pathToFileURL(config.at(t.module)).href))[t.export] : null;
}

// The pinned file: { fingerprints: { id: hash }, approved: { id: { fingerprint, by, at } }, red: { id: { fingerprint, at } },
// asked: { slice: questionHash } }.
const readPinned = (file) => ({ fingerprints: {}, approved: {}, red: {}, asked: {}, ...(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) });
const writePinned = (file, { fingerprints: f, approved, red: r, asked }) => writeFileSync(file, JSON.stringify({ fingerprints: f, approved, red: r, asked }, null, 2) + '\n');
const pinnedFile = (config) => config.at(config.eventModel.fingerprints);

function readFeatures(dir) {
  if (!existsSync(dir)) return {};
  return Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.feature')).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
}
const expectedFeatures = (model, config, pinned) => toFeatures(model, { language: config.eventModel.language, pinned, fingerprints: fingerprints(model) });

// Said, never refused: whether a fact needs a reader is for a person to judge.
const nobodyReads = ({ slice, event }) => `NOBODY READS ${event} (${slice}) · a fact nobody looks at is one to drop, or a view that forgot it · add it to the reads of the slice that needs it, or say why not in the event: unread: "..."`;

// Every refusal says what is wrong, why it matters and how to fix it.
const REFUSE = {
  reworded: (id) => `REWORDED ${id} · its golden case may still check the old wording · review the case, run ohc event-model --red ${id} while it fails, then --pin`,
  unapproved: (id) => `PROPOSED ${id} · nobody approved this promise as worded, so the code may answer a question nobody asked · read it in the .feature files and run ohc event-model --approve ${id}`,
  stale: (f) => `STALE ${f} · the Gherkin a person reads no longer matches the model · run ohc event-model --gherkin`,
  noRecommendation: (slice) => `QUESTION ${slice} · a question without a recommended answer is hard to decide · give it { ask, why, recommend }`,
  unobserved: (id) => `UNOBSERVED ${id} · a golden case never seen failing may assert nothing · break the code it protects (or write the case first) and run ohc event-model --red ${id}`,
};

async function check(model, config, out) {
  const tools = await toolList(config);
  const problems = checkModel(model, { exists: citedExists(config), tools: tools && new Set(tools.map((x) => x.name)) });
  const pinned = readPinned(config.at(config.eventModel.fingerprints));
  const current = fingerprints(model);
  const changed = changedFingerprints(pinned.fingerprints, current);
  const notApproved = unobserved(pinned.approved, current).filter((id) => !changed.includes(id));
  const notSeen = unobserved(pinned.red, current).filter((id) => !changed.includes(id) && !notApproved.includes(id));
  const stale = config.eventModel.features ? staleFeatures(expectedFeatures(model, config, pinned), readFeatures(config.at(config.eventModel.features))) : [];
  const vague = withoutRecommendation(openQuestions(model));
  const why = checkOst(model, { today: today(), readings: loadReadings(config) });
  const lines = [...problems.map((p) => `MODEL ${p}`), ...why.map((p) => (/^(UNREAD|OUTCOME UNREAD)/.test(p) ? p : `WHY ${p}`)), ...changed.map(REFUSE.reworded), ...notApproved.map(REFUSE.unapproved),
    ...notSeen.map(REFUSE.unobserved), ...stale.map(REFUSE.stale), ...vague.map(REFUSE.noRecommendation)];
  for (const line of [...lines, ...unreadEvents(model).map(nobodyReads), ...doubtfulResults(model.ost)]) out.log(line);
  const specs = model.slices.flatMap((s) => s.specs || []);
  out.log(`Event model · ${model.slices.length} slices · ${specs.length} promises · ${specs.filter((s) => s.golden).length} golden · ${problems.length} problems · ${changed.length} reworded · ${notApproved.length} not approved · ${notSeen.length} never seen red · ${stale.length} stale .feature · ${openQuestions(model).length} open questions${model.ost ? ` · ${model.ost.ideas.length} ideas, ${why.length} tree problems` : ''}`);
  return lines.length ? EXIT.failed : EXIT.ok;
}

function pin(model, flags, config, out) {
  const file = pinnedFile(config);
  const pinned = readPinned(file);
  pinned.fingerprints = fingerprints(model);
  if (flags.grandfather) {
    for (const [id, fingerprint] of Object.entries(pinned.fingerprints)) {
      pinned.approved[id] ||= { fingerprint, by: 'grandfathered', at: 'grandfathered' };
      pinned.red[id] ||= { fingerprint, at: 'grandfathered' };
    }
  }
  writePinned(file, pinned);
  out.log(`Pinned ${Object.keys(pinned.fingerprints).length} golden promises.`);
  return EXIT.ok;
}

function red(model, id, config, out) {
  const fingerprint = fingerprints(model)[id];
  if (!fingerprint) { out.error(`NO GOLDEN ${id} · there is no golden promise with that id · check the id in the model`); return EXIT.failed; }
  if (readPinned(pinnedFile(config)).approved[id]?.fingerprint !== fingerprint) {
    out.error(`NOT APPROVED ${id} · a red case for a promise nobody approved tests a guess · approve it first: ohc event-model --approve ${id}`);
    return EXIT.failed;
  }
  const run = runGolden({ root: config.root, file: config.at(config.eventModel.goldenTests), id });
  if (run.state !== 'red') {
    out.error(run.state === 'green'
      ? `STILL GREEN ${id} · a case that passes now proves nothing about whether it can fail · break the code it protects, or write the case before the code, and run --red again`
      : `NOT RUN ${id} · no test named "golden ${id}:" ran in ${config.eventModel.goldenTests} · register it with goldenTests and check eventModel.goldenTests`);
    return EXIT.failed;
  }
  const file = pinnedFile(config);
  const pinned = readPinned(file);
  pinned.red[id] = { fingerprint, at: new Date().toISOString() };
  writePinned(file, pinned);
  out.log(`Seen red: ${id}. Now make it pass.`);
  return EXIT.ok;
}

function gherkin(model, config, out) {
  if (!config.eventModel.features) { out.error('Set eventModel.features to the folder for the .feature files.'); return EXIT.notMeasured; }
  const dir = config.at(config.eventModel.features);
  const expected = expectedFeatures(model, config, readPinned(pinnedFile(config)));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(expected)) writeFileSync(join(dir, f), text);
  out.log(`Wrote ${Object.keys(expected).length} .feature files to ${config.eventModel.features}.`);
  return EXIT.ok;
}

function approve(model, flags, config, out) {
  const fingerprint = fingerprints(model)[flags.approve];
  if (!fingerprint) { out.error(`NO GOLDEN ${flags.approve} · only golden promises are approved · check the id, or mark the promise golden`); return EXIT.failed; }
  const spec = goldenSpecs(model).find((x) => x.id === flags.approve);
  const block = approvalBlock(model, spec.slice);
  if (block) { out.error(`NO WHY ${flags.approve} · ${block} · put the idea through the filters (ohc event-model --ost) before approving what builds it`); return EXIT.failed; }
  if (!flags.by) { out.error(`WHO ${flags.approve} · an approval says who approved · add --by "Your Name"`); return EXIT.failed; }
  const file = pinnedFile(config);
  const pinned = readPinned(file);
  pinned.approved[flags.approve] = { fingerprint, by: flags.by, at: new Date().toISOString().slice(0, 10) };
  writePinned(file, pinned);
  if (config.eventModel.features) gherkin(model, config, out.quiet || { log: () => {}, error: () => {} });
  out.log(`Approved ${flags.approve} by ${flags.by}. Next: write its case, see it fail with --red, then make it pass.`);
  return EXIT.ok;
}

function questions(model, config, out) {
  const open = openQuestions(model);
  for (const q of open) out.log(plainText(q));
  const send = config.eventModel.questions?.send;
  if (!send) { out.log(`${open.length} open questions. Set eventModel.questions.send to have them sent.`); return EXIT.ok; }
  const file = pinnedFile(config);
  const pinned = readPinned(file);
  const fresh = unsent(open, pinned.asked);
  if (!fresh.length) { out.log(`${open.length} open questions · none new to send.`); return EXIT.ok; }
  const r = spawnSync(send, { shell: true, cwd: config.root, input: JSON.stringify(fresh), encoding: 'utf8' });
  if (r.status !== 0) { out.error(`NOT SENT · ${send} exited with ${r.status} · ${(r.stderr || '').trim().slice(-300)}`); return EXIT.failed; }
  for (const q of fresh) pinned.asked[q.slice] = q.hash;
  writePinned(file, pinned);
  out.log(`Sent ${fresh.length} of ${open.length} open questions.`);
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
  if (!result.noEffect) return;
  out.log('\n4. Code behind ideas whose metric moved nothing: candidates to remove, not to split\n');
  out.log(result.noEffect.length ? result.noEffect.map((s) => `  ${s.id.padEnd(20)} ${s.functions.length} fn · max cc ${s.maxComplexity} · max CRAP ${s.maxCrap.toFixed(0)} · for ${s.for.join(', ')}`).join('\n') : '  none');
}

function risk(model, flags, config, out) {
  if (!config.eventModel.trace) { out.error('eventModel.trace is not configured: name the module and the exported dispatcher to trace.'); return EXIT.notMeasured; }
  const measured = measureCrap(flags.reuse ? { lcov: config.crap.lcov } : {}, [], config, out);
  const dir = flags.reuse && existsSync(config.at(config.eventModel.traceDir)) ? config.at(config.eventModel.traceDir) : tracedRun(config, out);
  if (!measured || !dir) return EXIT.notMeasured;
  const traces = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  const tools = toolFunctions(traces, measured.rows, (file) => readFileSync(config.at(file), 'utf8'));
  const result = sliceRisk(model, tools, config.eventModel);
  if (model.ost) {
    const ids = new Set(noEffectSlices(model));
    result.noEffect = result.atRisk.filter((s) => ids.has(s.id)).map((s) => ({ ...s, for: model.slices.find((x) => x.id === s.id).for }));
  }
  report(result, toNumber(flags.top, 10), out);
  return EXIT.ok;
}

function tree(model, flags, config, out) {
  if (!model.ost) { out.error('The model has no ost: add the outcome, opportunities and ideas (see the README).'); return EXIT.notMeasured; }
  out.log(treeText(model, today(), loadReadings(config)));
  return EXIT.ok;
}

async function readUsage(model, flags, config, out) {
  const u = config.eventModel.usage;
  if (!u?.module) { out.error('No usage adapter: set eventModel.usage { module, export, timeZone } (see the README).'); return EXIT.notMeasured; }
  const usage = await (await import(pathToFileURL(config.at(u.module)).href))[u.export || 'readUsage']();
  const r = reading({ on: today(), source: 'ohc event-model --read-usage', usage, timeZone: u.timeZone || 'UTC' });
  writeFileSync(readingsFile(config), readingsJs(addReading(loadReadings(config), r)));
  out.log(`${model.ost?.outcome.metric || 'Outcome'}: ${outcomeValue(r)}`);
  for (const o of (model.ost?.opportunities || []).filter((x) => x.reads)) out.log(`  [${o.id}] ${o.question || o.title}\n    ${answer(o.reads, r).join('\n    ')}`);
  out.log(`Reading of ${r.on} added to ${config.eventModel.readings}.`);
  return EXIT.ok;
}

async function loadUsage(config) {
  const u = config.eventModel.usage;
  return (await import(pathToFileURL(config.at(u.module)).href))[u.export || 'readUsage']();
}

function saveDelta(result, history, config) {
  const d = config.eventModel.delta;
  for (const file of [d.out, d.history]) mkdirSync(dirname(config.at(file)), { recursive: true });
  writeFileSync(config.at(d.out), deltaReport(result));
  writeFileSync(config.at(d.history), historyText(addHistory(history, result.entry)));
}

async function deltaReview(model, flags, config, out) {
  if (!config.eventModel.usage?.module) { out.error('No usage adapter: set eventModel.usage { module, export, timeZone } (see the README).'); return EXIT.notMeasured; }
  const d = config.eventModel.delta;
  const historyFile = config.at(d.history);
  const history = existsSync(historyFile) ? parseHistory(readFileSync(historyFile, 'utf8')) : [];
  const days = flags.days === undefined ? null : toNumber(flags.days, null);
  const result = delta({ model, usage: await loadUsage(config), history, on: today(), days, requireFired: d.requireFired || [] });
  saveDelta(result, history, config);
  for (const line of deltaSummary(result, d.out)) out.log(line);
  if (!flags.gate || !result.gate.length) return EXIT.ok;
  for (const line of result.gate) out.log(line);
  return EXIT.failed;
}

// The first flag present picks the mode; with none, the check.
/** @type {[string, (model: any, flags: any, config: any, out: any) => any][]} */
const MODES = [
  ['gherkin', (m, f, c, o) => gherkin(m, c, o)], ['approve', approve], ['questions', (m, f, c, o) => questions(m, c, o)],
  ['ost', tree], ['read-usage', readUsage], ['pin', pin], ['red', (m, f, c, o) => red(m, f.red, c, o)], ['examine', examine], ['risk', risk], ['delta', deltaReview],
];

export async function run(argv, { config, out }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const file = config.at(config.eventModel.model);
  if (!existsSync(file)) { out.error(`No event model at ${config.eventModel.model}.`); return EXIT.notMeasured; }
  const model = loadModel(file);
  asOf = config.eventModel.asOf || null;
  const mode = MODES.find(([flag]) => flags[flag]);
  return mode ? mode[1](model, flags, config, out) : check(model, config, out);
}
