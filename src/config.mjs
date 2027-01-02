// harness.config.json: one file that says where the code, the tests, the baselines and the MCP server are. Every path
// in it is relative to the file itself. Anything left out takes the default below.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const DEFAULTS = {
  sources: ['src'],
  exclude: [],
  tests: ['test/**/*.test.js'],
  crap: { threshold: 30, baseline: 'harness/crap-baseline.json', lcov: 'reports/lcov.info' },
  complexity: { threshold: 10, baseline: 'harness/complexity-baseline.json' },
  mutation: { config: 'stryker.config.json', base: 'origin/main', minBreak: 60 },
  metrics: { file: 'harness/metrics.jsonl', mutationReport: 'reports/mutation/mutation.json' },
  server: { name: 'server', command: 'node', args: [], env: {}, stateEnv: null },
  discovery: { queries: 'harness/discovery/queries.jsonl', baseline: 'harness/discovery/baseline.json', toolsFile: null,
    realQueries: 'harness/discovery/real-queries.jsonl', realBaseline: 'harness/discovery/real-baseline.json', model: 'sonnet' },
  retrieval: { golden: 'harness/retrieval/golden.jsonl', baseline: 'harness/retrieval/baseline.json', adapter: null, k: 10, tolerance: 0.02 },
  // permissions: adapter exports setup({ secrets }) (see src/permissions/matrix.mjs). owner: the identity whose data is protected.
  // identities: { name: { sees: [secret names it may see], anonymous?: true } }. secrets: { name: { canary, seal } }: the canary is
  // a made-up word others search for, the seal is planted only in the owner's data and may show up only for who `sees` it.
  // fields: which tool arguments take which group of values that point at the owner's data (regular expressions).
  permissions: { adapter: null, baseline: 'harness/permissions/baseline.json', owner: 'owner', identities: {}, secrets: {},
    fields: { id: '^(id|ids|ref|note_id|task_id|target)$', space: '^(space|workspace|project|folder)$', text: '^(query|q|text|title|body|topic)$', code: '^code$' } },
  // cases: adapter exports readCases({ days, since }) (see src/commands/cases.mjs); outDir must be outside version control;
  // resolved lists proposals already turned into a test; brakes: { name: what the model skipped } are the server's own
  // 'I had to stop you' events; slowMs, burstMs, windowMs are the thresholds; messagesSince is the first day the trace
  // kept error messages (an error without one before that day is not a defect), or null.
  cases: { adapter: null, outDir: 'reports/cases', resolved: 'harness/cases-resolved.json', days: 28, brakes: {},
    slowMs: 2000, burstMs: 2000, windowMs: 600000, messagesSince: null },
  // checks: the table of a change (ohc checks). run: { name: command } always runs; byHand: { name: { command, when } } is
  // listed as NOT RUN, with when to run it, until --with asks for it. Optional in byHand: touches (files, folders ending in
  // / or globs), a change to one of them asks for the check by name; because, the failure that taught it; history, a file
  // where the check keeps its own runs (src/by-hand.mjs).
  checks: { run: {}, byHand: {} },
  // private: terms is a file, kept out of Git, with one name per line that must never be published (ohc private).
  private: { terms: '.private-terms' },
  // agentHook: the hook a coding agent runs after each edit (bin/agent-hook.mjs). watch: files, folders ending in / or
  // globs that, when edited, run the fast gate named in `gate` (one of FAST_GATES in src/agent-hook.mjs, or null for none)
  // and every shell command in `commands`, your own checks that take seconds. Empty watch: the hook does nothing.
  // english: names and comments in English. paths: what to read (null: `sources`); exclude: added to the shared one;
  // allow: words or whole names that are meant (a brand, a field of an outside API); baseline: what was there already.
  english: { paths: null, exclude: [], allow: [], baseline: 'harness/english-baseline.json' },
  // protect: files, folders or globs the agent may not edit without a person saying yes (tests agreed on, baselines);
  // onStop: shell commands run when the agent ends a turn and a file changed, a failure sends it back to work, three times at most.
  // guards: commands refused before they run ('worktree-remove': removing the worktree the shell is in; 'sleep': a bare sleep).
  agentHook: { watch: [], gate: 'discovery', commands: [], protect: [], onStop: [], branches: false, closure: false, guards: ['worktree-remove', 'sleep'] },
  // looseEnds (with agentHook.closure): file holds what chats left, committed with the code; ohc is how the agent runs ohc here.
  looseEnds: { file: 'harness/loose-ends.json', ohc: 'ohc' },
  // branches: base is the branch work ends up in; reasons is the file that says why a branch stays open and until when.
  // review: guide is what the owners ask of a review, votes how many verifiers check each finding, maxRounds when the loop stops,
  // cases the changes with a known answer that the reviewer is scored on. cli is who reads the change ('claude' or 'codex');
  // verifier: { cli, model } puts another model on its findings, so a change is not marked by the model that wrote it.
  review: { base: 'main', guide: 'REVIEW.md', cli: 'claude', model: 'sonnet', verifier: null, votes: 1, maxRounds: 3, cases: null, timeout: 900 },
  // maxOpen caps the branches open for a reason, maxDays how far a reason's date may be, requireTask makes a reason name its task.
  branches: { base: 'main', reasons: 'harness/open-branches.json', prs: false, maxOpen: null, maxDays: null, requireTask: false },
  // differential: calls is your adapter (exports sequence(rnd)); seed is the state both versions start from (scenarios.seed when null).
  differential: { calls: null, seed: null, runs: 50, base: 'origin/main' },
  scenarios: { dir: 'harness/scenarios', seed: null, writeTools: [], history: 'harness/scenarios/history.jsonl', outDir: 'reports/scenarios',
    model: 'sonnet', runs: 3, jobs: 4, timeoutSeconds: 300, dropAlert: 0.2 },
  // learning: usage is the adapter (eventModel.usage when null); history keeps one day of counts per date, ledger one
  // finding per line, out the report. minAccounts, change: when a fix gets a verdict; drop, minMedian, dailyOf: the alerts.
  // model: the event model file to review before each day (null: no review); code: the paths whose commits it must follow;
  // outside: paths left out of the model on purpose. minWritten: the writes over 7 days before removals are read as a signal.
  learning: { usage: null, model: null, code: ['src'], outside: [], history: 'harness/learning/history.json', ledger: 'harness/learning/ledger.jsonl', out: 'reports/learning.md',
    minAccounts: 3, change: 0.2, drop: 0.5, minMedian: 4, dailyOf: 5, minWritten: 3 },
  // trace: { module, export, nameArg } names the tool dispatcher to wrap; tools: { module, export } the tool list.
  // goldenTests is the test file that calls goldenTests(); adapter exports fresh() → { tool(name, args) } for the examiner;
  // examiner: { cli: 'claude' | 'codex', model, timeoutSeconds } is the coding agent you already use, run locally.
  eventModel: { model: 'harness/event-model/model.js', fingerprints: 'harness/event-model/fingerprints.json', tools: null, trace: null,
    goldenTests: 'test/event-model.test.js', adapter: null, examiner: null,
    // features: where --gherkin writes the .feature files (null: no Gherkin, nothing checked); language: 'en' or 'es' for their keywords;
    // questions.send: a shell command that gets the unsent open questions as JSON on stdin.
    features: null, language: 'en', questions: null,
    // usage: { module, export, timeZone } is your adapter to real usage (see src/event-model/usage.mjs); readings: where
    // --read-usage keeps one reading a day; asOf: a fixed date for the checks (an example whose numbers are frozen), or null.
    usage: null, readings: 'harness/event-model/readings.js', asOf: null,
    // delta: where --delta writes its report (outside version control) and keeps one line of counts per run; requireFired
    // lists the slice ids that --delta --gate refuses to see silent.
    delta: { out: 'reports/event-model-delta.md', history: 'harness/event-model/delta-history.jsonl', requireFired: [] },
    traceDir: 'reports/event-model-trace', plumbing: 0.3, mixed: { complexity: 8, slices: 3 } },
};

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function merge(defaults, overrides) {
  const out = { ...defaults };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    out[key] = isPlainObject(value) && isPlainObject(defaults[key]) ? merge(defaults[key], value) : value;
  }
  return out;
}

// Finds harness.config.json from `start` upwards, so the CLI works from any subdirectory.
export function findConfig(start) {
  let dir = resolve(start);
  for (;;) {
    const candidate = resolve(dir, 'harness.config.json');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** @param {{ path?: string, cwd?: string }} [options] */
export function loadConfig({ path, cwd = process.cwd() } = {}) {
  const file = path ? resolve(cwd, path) : findConfig(cwd);
  const raw = file ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const root = file ? dirname(file) : resolve(cwd);
  return { ...merge(DEFAULTS, raw), root, file, at: (p) => (p ? resolve(root, p) : null) };
}
