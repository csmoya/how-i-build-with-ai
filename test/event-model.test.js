import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkModel, unreadEvents, fingerprint, fingerprints, changedFingerprints, goldenSpecs } from '../src/event-model/model.mjs';
import { goldenName } from '../src/event-model/golden.mjs';
import { wrapExport, ranFunctions, makeTracer } from '../src/event-model/trace.mjs';
import { lineOf, toolFunctions, sliceRisk, riskScore } from '../src/event-model/risk.mjs';
import { run } from '../src/commands/event-model.mjs';
import { sink, tempProject } from './helpers.mjs';

const model = () => ({
  lanes: [{ id: 'person' }, { id: 'flow' }, { id: 'facts' }],
  chapters: ['One'],
  slices: [
    { id: 'save', chapter: 0, actors: [{ lane: 'person', name: 'Asks' }], events: [{ id: 'saved', lane: 'facts' }], built: { tools: ['save'] },
      specs: [{ id: 'save.ok', golden: true, given: 'Nothing', when: 'They save', then: 'It is there' }] },
    { id: 'show', chapter: 0, reads: ['saved'], built: { tools: ['show'] },
      specs: [{ id: 'show.ok', given: 'A thing', when: 'They look', then: 'They see it', observedBy: [{ layer: 5, scenario: 'looks' }] }] },
  ],
});

test('checkModel: a clean model has no problems', () => {
  assert.deepEqual(checkModel(model(), { tools: new Set(['save', 'show']) }), []);
});

test('checkModel reports duplicates, unknown lanes and chapters, dangling reads, missing tools and cited tests', () => {
  const m = model();
  m.slices[1].id = 'save';
  m.slices[0].events[0].lane = 'nowhere';
  m.slices[0].chapter = 3;
  m.slices[1].reads = ['ghost'];
  m.slices[1].specs[0].id = 'save.ok';
  const problems = checkModel(m, { tools: new Set(['show']), exists: () => false });
  for (const p of ['duplicate slice id save', 'duplicate promise id save.ok', 'save: lane nowhere does not exist', 'save: chapter 3 does not exist',
    'save: reads ghost, which no slice produces', 'save: tool save does not exist', 'save.ok: looks does not exist']) {
    assert.ok(problems.includes(p), `missing: ${p}\n${problems.join('\n')}`);
  }
});

test('unreadEvents: an event no slice reads is named, unless the model says why nobody does', () => {
  const m = model();
  assert.deepEqual(unreadEvents(m), []);
  m.slices[0].events.push({ id: 'refused', lane: 'facts' });
  assert.deepEqual(unreadEvents(m), [{ slice: 'save', event: 'refused' }]);
  m.slices[0].events[1].unread = 'it only answers the caller';
  assert.deepEqual(unreadEvents(m), []);
});

test('ohc event-model says which events nobody reads, and does not fail for it', async () => {
  const text = `window.EVENT_MODEL = ${JSON.stringify({ ...model(), slices: [{ id: 'save', chapter: 0, events: [{ id: 'saved', lane: 'facts' }] }] })};`;
  const { config } = tempProject({ 'm.js': text }, { eventModel: { model: 'm.js', fingerprints: 'f.json' } });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0);
  assert.match(s.text(), /NOBODY READS saved \(save\) · .*add it to the reads of/);
});

test('checkModel: a promise needs given, when and then; a decision needs what, by, on and done', () => {
  const m = model();
  delete m.slices[0].specs[0].then;
  m.slices[0].decision = { what: 'Do it', by: 'Someone', on: '12 Dec', done: false };
  m.slices[1].specs[0].observedBy = [{ layer: 5 }];
  const problems = checkModel(m);
  assert.ok(problems.includes('save.ok: a promise needs given, when and then'));
  assert.ok(problems.includes('save: a decision says what, by whom, on (YYYY-MM-DD) and done (true or false)'));
  assert.ok(problems.includes('show.ok: observedBy needs a scenario or a test'));
  m.slices[0].decision.on = '2026-12-12';
  assert.equal(checkModel(m).some((p) => p.includes('decision')), false);
});

test('fingerprints: only golden promises, and rewording one changes its fingerprint', () => {
  const m = model();
  const before = fingerprints(m);
  assert.deepEqual(Object.keys(before), ['save.ok']);
  m.slices[0].specs[0].then = 'It is there, twice';
  assert.notEqual(fingerprint(goldenSpecs(m)[0]), before['save.ok']);
  assert.deepEqual(changedFingerprints(before, fingerprints(m)), ['save.ok']);
  assert.deepEqual(changedFingerprints({}, before), ['save.ok']);
  assert.deepEqual(changedFingerprints(before, before), []);
});

test('goldenName reads as the promise', () => {
  assert.equal(goldenName({ id: 'a.b', given: 'One note', when: 'They delete it', then: 'It is gone' }), 'golden a.b: given one note, when they delete it, then it is gone');
});

test('wrapExport keeps every offset and line, and wraps function, async function and const exports', () => {
  for (const decl of ['export function callTool(a, b) {\n  return b;\n}', 'export async function callTool(a, b) { return b; }', 'export const callTool = (a, b) => b;']) {
    const src = `// head\nconst x = 1;\n${decl}\nexport const other = 2;\n`;
    const out = wrapExport(src, 'callTool');
    assert.equal(out.slice(0, src.length).length, src.length);
    assert.equal(out.indexOf('export const other'), src.indexOf('export const other'), decl);
    assert.match(out, /export const callTool = globalThis\.__ohcTraceWrap\(callTool_ohcraw\);/);
  }
  assert.equal(wrapExport('function callTool() {}', 'callTool'), null);
  assert.equal(wrapExport('export function callToolkit() {}', 'callTool'), null);
});

const snap = (url, ...fns) => ({ result: [{ url, functions: fns.map(([start, count]) => ({ ranges: [{ startOffset: start, count }] })) }] });

test('ranFunctions keeps the functions that ran, under the given roots, without top-level code', () => {
  const roots = [{ rel: 'src/', url: 'file:///p/src/' }];
  assert.deepEqual(ranFunctions(snap('file:///p/src/a.js', [0, 1], [10, 2], [20, 0]), roots), ['src/a.js 10']);
  assert.deepEqual(ranFunctions(snap('file:///p/test/a.js', [10, 1]), roots), []);
  assert.deepEqual(ranFunctions(null, roots), []);
});

test('makeTracer attributes what ran during a call to that tool, nested calls to the outer one, async included', async () => {
  const roots = [{ rel: 'src/', url: 'file:///p/src/' }];
  const queue = [];
  const tracer = makeTracer({ snapshot: () => queue.shift() ?? null, roots, nameArg: 1 });
  const inner = tracer.wrap((state, name) => name);
  const dispatch = tracer.wrap((state, name) => (name === 'outer' ? inner(state, 'inner') : name));
  queue.push(null, snap('file:///p/src/a.js', [10, 1]));
  assert.equal(dispatch({}, 'outer'), 'inner');
  queue.push(null, snap('file:///p/src/b.js', [5, 1]));
  assert.equal(await tracer.wrap(async (s, n) => n)({}, 'later'), 'later');
  queue.push(null, null);
  assert.throws(() => tracer.wrap(() => { throw new Error('boom'); })({}, 'fails'), /boom/);
  assert.deepEqual(Object.keys(tracer.calls).sort(), ['fails', 'later', 'outer']);
  assert.deepEqual(Object.keys(tracer.calls.outer.functions), ['src/a.js 10']);
  assert.equal(tracer.calls.inner, undefined);
});

test('lineOf counts lines up to an offset', () => {
  assert.equal(lineOf('a\nb\nc', 0), 1);
  assert.equal(lineOf('a\nb\nc', 2), 2);
  assert.equal(lineOf('a\nb\nc', 4), 3);
});

const row = (name, line, complexity, coverage = 1) => ({ file: 'src/a.js', line, name, complexity, coverage, crap: complexity });

test('toolFunctions maps trace offsets to CRAP rows by line', () => {
  const rows = [row('first', 1, 2), row('second', 3, 9)];
  const tools = toolFunctions([{ save: { functions: { 'src/a.js 0': true } } }, { save: { functions: { 'src/a.js 9': true } }, show: { functions: { 'src/b.js 1': true } } }],
    rows, (file) => (file === 'src/a.js' ? 'x\ny\nfunction second() {}\n' : ''));
  assert.deepEqual([...tools.get('save')].map((r) => r.name), ['first', 'second']);
  assert.deepEqual([...tools.get('show')], []);
});

test('sliceRisk: plumbing belongs to no slice, risky slices come first, and a complex function run by several slices mixes them', () => {
  const shared = row('handleAll', 10, 12, 0.4);
  const plumbing = row('dispatch', 20, 9);
  const own = row('saveOnly', 30, 3);
  const tools = new Map([['save', new Set([shared, plumbing, own])], ['show', new Set([shared, plumbing])], ['list', new Set([shared, plumbing])], ['other', new Set([plumbing])]]);
  const m = /** @type {any} */ (model());
  m.slices.push({ id: 'list', chapter: 0, built: { tools: ['list', 'missing'] } });
  const { atRisk, mixing } = sliceRisk(m, tools, { plumbing: 0.8, mixed: { complexity: 8, slices: 3 } });
  assert.deepEqual(atRisk[0].functions.map((f) => f.name), ['handleAll']);
  assert.equal(atRisk.find((s) => s.id === 'save').functions.some((f) => f.name === 'dispatch'), false);
  assert.deepEqual(atRisk.find((s) => s.id === 'list').untraced, ['missing']);
  assert.deepEqual(mixing.map((x) => [x.fn.name, x.slices]), [['handleAll', ['save', 'show', 'list']]]);
  assert.ok(riskScore({ maxComplexity: 12, maxCrap: 12, uncovered: 1, golden: 0 }) > riskScore({ maxComplexity: 12, maxCrap: 12, uncovered: 1, golden: 2 }));
});

const project = (m = model()) => tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};`, 'scenarios/looks.json': '{}' },
  { scenarios: { dir: 'scenarios' }, eventModel: { model: 'model.js', fingerprints: 'fp.json' } });

test('ohc event-model: unpinned promises fail until --pin; a reworded one fails again', async () => {
  const { config, root } = project();
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 1);
  assert.match(s.text(), /REWORDED save\.ok/);
  assert.equal(await run(['--pin', '--grandfather'], { config, out: sink().out }), 0);
  const ok = sink();
  assert.equal(await run([], { config, out: ok.out }), 0);
  assert.match(ok.text(), /2 slices · 2 promises · 1 golden · 0 problems · 0 reworded/);
  const m = model();
  m.slices[0].specs[0].then = 'Something else';
  const { writeFileSync } = await import('node:fs');
  writeFileSync(`${root}/model.js`, `window.EVENT_MODEL = ${JSON.stringify(m)};`);
  assert.equal(await run([], { config, out: sink().out }), 1);
});

test('ohc event-model: a missing model cannot be measured; --risk without a tracer configured cannot either', async () => {
  const { config } = tempProject({}, {});
  assert.equal(await run([], { config, out: sink().out }), 2);
  const p = project();
  assert.equal(await run(['--risk'], { config: p.config, out: sink().out }), 2);
});

test('ohc event-model --risk --reuse: crosses a trace with CRAP and lists risky slices, mixing functions and untraced tools', async () => {
  const { readFileSync } = await import('node:fs');
  const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
  const source = fixture('sample.mjs');
  const at = (fn) => source.indexOf(`export function ${fn}`);
  const m = /** @type {any} */ (model());
  m.slices.push({ id: 'count', chapter: 0, built: { tools: ['count', 'never'] } });
  const trace = { save: { functions: { [`test/fixtures/sample.mjs ${at('looped')}`]: true, [`test/fixtures/sample.mjs ${at('branchy')}`]: true } },
    show: { functions: { [`test/fixtures/sample.mjs ${at('looped')}`]: true } }, count: { functions: { [`test/fixtures/sample.mjs ${at('looped')}`]: true } } };
  const { config } = tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};`, 'scenarios/looks.json': '{}', 'test/fixtures/sample.mjs': source,
    'reports/lcov.info': fixture('sample.lcov'), 'reports/event-model-trace/trace-1.json': trace },
  { sources: ['test/fixtures'], scenarios: { dir: 'scenarios' },
    eventModel: { model: 'model.js', fingerprints: 'fp.json', trace: { module: 'x.mjs', export: 'callTool' }, plumbing: 1, mixed: { complexity: 5, slices: 3 } } });
  const s = sink();
  assert.equal(await run(['--risk', '--reuse', '--top', '5'], { config, out: s.out }), 0);
  const text = s.text();
  assert.match(text, /save\s+2 fn · max cc 7 · max CRAP 42 · 1 golden of 1 promises\n\s+branchy \(cc 7, 57 %\), looped \(cc 6, 0 %\)/);
  assert.ok(text.indexOf('  show ') < text.indexOf('  save '), 'a slice with no golden promise ranks above one with a golden promise');
  assert.match(text, /cc 6 · test\/fixtures\/sample\.mjs:9 looped\n\s+save, show, count/);
  assert.match(text, /count: never/);
});

// ── observed red ──
const { runGolden, unobserved, escapeRegExp } = await import('../src/event-model/red.mjs');

test('runGolden tells a failing golden case from a passing one and from one that does not exist', () => {
  const { root } = tempProject({ 'golden.test.js': [
    "import { test } from 'node:test';",
    "test('golden a.fails: given x, when y, then z', () => { throw new Error('no'); });",
    "test('golden a.passes: given x, when y, then z', () => {});",
    "test('golden a.fails.too: given x, when y, then z', () => {});"].join('\n') }, {});
  assert.equal(runGolden({ root, file: 'golden.test.js', id: 'a.fails' }).state, 'red');
  assert.equal(runGolden({ root, file: 'golden.test.js', id: 'a.passes' }).state, 'green');
  assert.equal(runGolden({ root, file: 'golden.test.js', id: 'a.ghost' }).state, 'missing');
  assert.equal(escapeRegExp('a.b(c)'), 'a\\.b\\(c\\)');
});

test('unobserved: a golden promise needs a red recorded for its current wording', () => {
  assert.deepEqual(unobserved({ a: { fingerprint: '1' }, b: { fingerprint: 'old' } }, { a: '1', b: '2', c: '3' }), ['b', 'c']);
});

test('ohc event-model --red records a failing case, refuses a passing one, and the check then lets it through', async () => {
  const m = model();
  const { config } = tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};`, 'scenarios/looks.json': '{}',
    'golden.test.js': "import { test } from 'node:test';\ntest('golden save.ok: given nothing', () => { throw new Error('red'); });\n" },
  { scenarios: { dir: 'scenarios' }, eventModel: { model: 'model.js', fingerprints: 'fp.json', goldenTests: 'golden.test.js' } });
  assert.equal(await run(['--pin'], { config, out: sink().out }), 0);
  const before = sink();
  assert.equal(await run([], { config, out: before.out }), 1);
  assert.match(before.text(), /PROPOSED save\.ok/);
  assert.equal(await run(['--approve', 'save.ok', '--by', 'Ana'], { config, out: sink().out }), 0);
  const unseen = sink();
  assert.equal(await run([], { config, out: unseen.out }), 1);
  assert.match(unseen.text(), /UNOBSERVED save\.ok · a golden case never seen failing may assert nothing · break the code/);
  assert.equal(await run(['--red', 'nope'], { config, out: sink().out }), 1);
  assert.equal(await run(['--red', 'save.ok'], { config, out: sink().out }), 0);
  assert.equal(await run([], { config, out: sink().out }), 0);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(config.at('golden.test.js'), "import { test } from 'node:test';\ntest('golden save.ok: given nothing', () => {});\n");
  const green = sink();
  assert.equal(await run(['--red', 'save.ok'], { config, out: green.out }), 1);
  assert.match(green.text(), /STILL GREEN save\.ok/);
  writeFileSync(config.at('golden.test.js'), "import { test } from 'node:test';\n");
  const missing = sink();
  assert.equal(await run(['--red', 'save.ok'], { config, out: missing.out }), 1);
  assert.match(missing.text(), /NOT RUN save\.ok/);
});

test('ohc event-model --pin --grandfather accepts today\'s golden promises as seen red', async () => {
  const { config } = project();
  assert.equal(await run(['--pin', '--grandfather'], { config, out: sink().out }), 0);
  assert.equal(await run([], { config, out: sink().out }), 0);
});

// ── the blind examiner ──
const { examinerPrompt, extractCode, agentCommand, examineSpec } = await import('../src/event-model/examine.mjs');
const QUILL_ADAPTER = new URL('../example/harness/event-model-adapter.mjs', import.meta.url).pathname;
const SPEC = { id: 'jot.x', given: 'An empty notebook', when: 'They save a note', then: 'It can be opened' };

test('examinerPrompt gives the promise and the public contract, and no source', () => {
  const p = examinerPrompt(SPEC, [{ name: 'add_note', description: 'Save a note', inputSchema: { type: 'object' }, _meta: { secret: 1 } }]);
  assert.match(p, /Promise jot\.x:\n {2}Given An empty notebook\n {2}When They save a note\n {2}Then It can be opened/);
  assert.match(p, /"name": "add_note"/);
  assert.doesNotMatch(p, /secret/);
});

test('extractCode takes the first js block, or nothing', () => {
  assert.equal(extractCode('Here:\n```js\nassert.ok(1);\n```\nbye'), 'assert.ok(1);');
  assert.equal(extractCode('```\nx();\n```'), 'x();');
  assert.equal(extractCode('no code'), null);
});

test('agentCommand: claude without tools or MCP servers; codex read-only, answer read from its output file', () => {
  const c = agentCommand({ cli: 'claude', model: 'sonnet' }, 'p', '/tmp/o');
  assert.ok(c.args.includes('--strict-mcp-config') && c.args.includes('--disallowedTools') && c.args.includes('sonnet'));
  assert.equal(c.readOut, false);
  const x = agentCommand({ cli: 'codex' }, 'p', '/tmp/o');
  assert.deepEqual(x.args.slice(0, 4), ['exec', '-s', 'read-only', '--skip-git-repo-check']);
  assert.equal(x.readOut, true);
});

test('examineSpec runs the blind check on a fresh server: holds, broken, or not examined', () => {
  const answer = (code) => () => ({ answer: '```js\n' + code + '\n```' });
  const opts = { tools: [], adapter: QUILL_ADAPTER };
  const ok = "const r = await tool('add_note', { title: 'Kettle', body: 'Descale' });\nassert.match((await tool('open_note', { id: r.structuredContent.id })).content[0].text, /Descale/);";
  assert.equal(examineSpec(SPEC, { ...opts, ask: answer(ok) }).verdict, 'holds');
  const bad = examineSpec(SPEC, { ...opts, ask: answer("assert.equal((await tool('get_overview')).structuredContent.notes, 1, 'one note expected');") });
  assert.equal(bad.verdict, 'broken');
  assert.match(bad.detail, /one note expected/);
  assert.equal(examineSpec(SPEC, { ...opts, ask: () => ({ answer: 'I cannot' }) }).verdict, 'not-examined');
  assert.equal(examineSpec(SPEC, { ...opts, ask: () => ({ error: 'no key' }) }).detail, 'no key');
});

test('ohc event-model --examine with a scripted agent: claude prints the check, codex writes it to its output file', async () => {
  const { writeFileSync, chmodSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/ohc-fake-agent-`);
  const fake = `${dir}/agent.mjs`;
  writeFileSync(fake, [
    '#!/usr/bin/env node',
    "import { writeFileSync } from 'node:fs';",
    "const code = '```js\\nassert.equal((await tool(\"get_overview\")).structuredContent.notes, 0);\\n```';",
    "const i = process.argv.indexOf('-o');",
    'if (i > 0) writeFileSync(process.argv[i + 1], code); else process.stdout.write(code);'].join('\n'));
  chmodSync(fake, 0o755);
  const { loadConfig } = await import('../src/config.mjs');
  const config = loadConfig({ cwd: new URL('..', import.meta.url).pathname });
  for (const cli of ['claude', 'codex']) {
    config.eventModel.examiner = { cli };
    process.env.OHC_CLAUDE_BIN = fake;
    process.env.OHC_CODEX_BIN = fake;
    const s = sink();
    assert.equal(await run(['--examine', '--only', 'overview.counts'], { config, out: s.out }), 0, s.text());
    assert.match(s.text(), new RegExp(`Blind examination \\(${cli}\\) · 1 promises · 1 hold · 0 broken`));
  }
  process.env.OHC_CLAUDE_BIN = `${dir}/missing`;
  config.eventModel.examiner = { cli: 'claude' };
  assert.equal(await run(['--examine', '--only', 'overview.counts'], { config, out: sink().out }), 2);
  delete process.env.OHC_CLAUDE_BIN;
  delete process.env.OHC_CODEX_BIN;
  config.eventModel.examiner = null;
  assert.equal(await run(['--examine'], { config, out: sink().out }), 2);
});

// ── approve before code, Gherkin for people, questions that reach whoever decides ──
const { toFeatures, staleFeatures, tagsOf } = await import('../src/event-model/gherkin.mjs');
const { openQuestions, unsent, plainText, withoutRecommendation, questionHash } = await import('../src/event-model/questions.mjs');

test('toFeatures writes one Gherkin file per chapter, with Spanish keywords when asked, and the approval state', () => {
  const m = model();
  const fp = fingerprints(m);
  const en = toFeatures(m, { fingerprints: fp });
  assert.deepEqual(Object.keys(en), ['01-one.feature']);
  assert.match(en['01-one.feature'], /^# language: en\n.*\nFeature: One\n/);
  assert.match(en['01-one.feature'], /@golden @proposed\n {4}Scenario: save\.ok\n {6}Given Nothing\n {6}When They save\n {6}Then It is there/);
  assert.match(en['01-one.feature'], /@not-golden @layer-5\n {4}Scenario: show\.ok/);
  const es = toFeatures({ ...m, chapters: ['Guardar ñ'] }, { language: 'es', fingerprints: fp, pinned: { approved: { 'save.ok': { fingerprint: fp['save.ok'], by: 'Ana' } } } });
  const text = es['01-guardar-n.feature'];
  assert.match(text, /# language: es\n.*\nCaracterística: Guardar ñ/);
  assert.match(text, /@golden @approved\n {4}Escenario: save\.ok\n {6}Dado Nothing\n {6}Cuando They save\n {6}Entonces It is there/);
  assert.match(text, /Regla: save/);
  assert.equal(toFeatures(m, { language: 'xx' })['01-one.feature'].split('\n')[0], '# language: en');
  assert.equal(tagsOf({ id: 'a', golden: true }, { approved: { a: { fingerprint: 'f', by: 'grandfathered' } } }, 'f'), '@golden @adopted');
  assert.equal(tagsOf({ id: 'a', golden: true }, { approved: { a: { fingerprint: 'old', by: 'Ana' } } }, 'f'), '@golden @proposed');
});

test('staleFeatures names missing, changed and leftover files', () => {
  assert.deepEqual(staleFeatures({ a: '1', b: '2' }, { a: '1', b: 'x', c: '3' }), ['b', 'c']);
  assert.deepEqual(staleFeatures({ a: '1' }, { a: '1' }), []);
});

test('open questions: plain words, a recommendation, sent once per wording', () => {
  const m = { slices: [{ id: 'a', title: 'A', question: 'Keep it?' }, { id: 'b', title: 'B', question: { ask: 'Bin?', why: 'Loss', recommend: 'Yes, 7 days' } }, { id: 'c', title: 'C' }] };
  const qs = openQuestions(m);
  assert.deepEqual(qs.map((q) => q.slice), ['a', 'b']);
  assert.deepEqual(withoutRecommendation(qs), ['a']);
  assert.equal(plainText(qs[1]), 'B: Bin?\n  Why it matters: Loss\n  Recommended: Yes, 7 days');
  assert.equal(plainText(qs[0]), 'A: Keep it?\n  Recommended: (none yet)');
  assert.deepEqual(unsent(qs, { a: questionHash('Keep it?') }).map((q) => q.slice), ['b']);
  assert.deepEqual(unsent(qs, { a: questionHash('Keep it, really?') }).map((q) => q.slice), ['a', 'b']);
});

test('ohc event-model: proposed → --approve → --red → green, with Gherkin kept in step', async () => {
  const { writeFileSync, readFileSync, existsSync } = await import('node:fs');
  const m = model();
  const { config } = tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};`, 'scenarios/looks.json': '{}',
    'golden.test.js': "import { test } from 'node:test';\ntest('golden save.ok: given nothing', () => { throw new Error('red'); });\n" },
  { scenarios: { dir: 'scenarios' }, eventModel: { model: 'model.js', fingerprints: 'fp.json', goldenTests: 'golden.test.js', features: 'features' } });
  assert.equal(await run(['--pin'], { config, out: sink().out }), 0);
  assert.equal(await run(['--gherkin'], { config, out: sink().out }), 0);
  const proposed = sink();
  assert.equal(await run([], { config, out: proposed.out }), 1);
  assert.match(proposed.text(), /PROPOSED save\.ok · nobody approved this promise as worded/);
  assert.doesNotMatch(proposed.text(), /UNOBSERVED save\.ok/);
  const early = sink();
  assert.equal(await run(['--red', 'save.ok'], { config, out: early.out }), 1);
  assert.match(early.text(), /NOT APPROVED save\.ok/);
  const nobody = sink();
  assert.equal(await run(['--approve', 'save.ok'], { config, out: nobody.out }), 1);
  assert.match(nobody.text(), /add --by/);
  assert.equal(await run(['--approve', 'show.ok', '--by', 'Ana'], { config, out: sink().out }), 1);
  assert.equal(await run(['--approve', 'save.ok', '--by', 'Ana'], { config, out: sink().out }), 0);
  assert.equal(JSON.parse(readFileSync(config.at('fp.json'), 'utf8')).approved['save.ok'].by, 'Ana');
  assert.match(readFileSync(config.at('features/01-one.feature'), 'utf8'), /@golden @approved/);
  const unseen = sink();
  assert.equal(await run([], { config, out: unseen.out }), 1);
  assert.match(unseen.text(), /UNOBSERVED save\.ok/);
  assert.equal(await run(['--red', 'save.ok'], { config, out: sink().out }), 0);
  assert.equal(await run([], { config, out: sink().out }), 0);
  writeFileSync(config.at('features/01-one.feature'), 'edited by hand');
  const stale = sink();
  assert.equal(await run([], { config, out: stale.out }), 1);
  assert.match(stale.text(), /STALE 01-one\.feature/);
  assert.ok(existsSync(config.at('features')));
});

test('ohc event-model --questions lists them, sends the new ones once, and reports a failing sender', async () => {
  const { readFileSync } = await import('node:fs');
  const m = model();
  m.slices[1].question = { ask: 'Show drafts too?', why: 'People lose drafts', recommend: 'Yes' };
  m.slices[0].question = 'Keep it?';
  const files = { 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};`, 'scenarios/looks.json': '{}',
    'send.mjs': "import { readFileSync, appendFileSync } from 'node:fs';\nappendFileSync('sent.json', readFileSync(0, 'utf8') + '\\n');\n" };
  const base = { scenarios: { dir: 'scenarios' }, eventModel: { model: 'model.js', fingerprints: 'fp.json', features: 'features' } };
  const quiet = tempProject(files, base);
  const listed = sink();
  assert.equal(await run(['--questions'], { config: quiet.config, out: listed.out }), 0);
  assert.match(listed.text(), /show: Show drafts too\?\n {2}Why it matters: People lose drafts\n {2}Recommended: Yes/);
  assert.match(listed.text(), /Set eventModel\.questions\.send/);
  const check = sink();
  await run([], { config: quiet.config, out: check.out });
  assert.match(check.text(), /QUESTION save · a question without a recommended answer/);
  const { config } = tempProject(files, { ...base, eventModel: { ...base.eventModel, questions: { send: 'node send.mjs' } } });
  const first = sink();
  assert.equal(await run(['--questions'], { config, out: first.out }), 0);
  assert.match(first.text(), /Sent 2 of 2 open questions/);
  const again = sink();
  assert.equal(await run(['--questions'], { config, out: again.out }), 0);
  assert.match(again.text(), /none new to send/);
  const sent = readFileSync(config.at('sent.json'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].map((q) => q.slice), ['save', 'show']);
  const broken = tempProject(files, { ...base, eventModel: { ...base.eventModel, questions: { send: 'node -e "process.exit(3)"' } } });
  const failed = sink();
  assert.equal(await run(['--questions'], { config: broken.config, out: failed.out }), 1);
  assert.match(failed.text(), /NOT SENT · .* exited with 3/);
});

// ── the opportunity solution tree: why each slice is built ──
const ostMod = await import('../src/event-model/ost.mjs');
const IDEA = (over = {}) => ({ id: 'A-1', opportunity: 'A', title: 'Do it', status: 'in', effort: 'S', inTime: true,
  estimate: { cases: 100, reach: 0.5, effect: 0.5, source: 's', on: '2026-11-01' },
  metric: { name: 'm', baseline: { value: '1', source: 's', on: '2026-11-01' }, target: '2', readAfterDays: 28 }, ...over });
const TREE = (ideas, extra = {}) => ({ outcome: { title: 'O', metric: 'M' }, unit: 'users', minReach: 0.1, thresholds: { S: 20, M: 60, L: 150 },
  opportunities: [{ id: 'A', title: 'Opp', evidence: [{ text: 't', source: 's', on: '2026-11-01' }] }], ideas, ...extra });

test('filter: an idea passes F1–F4, or says what to measure or why it is below the bar', () => {
  const ost = TREE([]);
  assert.deepEqual(ostMod.filter(IDEA(), ost), { passes: true });
  assert.equal(ostMod.value(IDEA()), 25);
  const missing = ostMod.filter(IDEA({ estimate: { reach: 0.5 }, metric: undefined, effort: undefined }), ost);
  assert.equal(missing.verdict, 'measure first');
  assert.match(missing.why, /effort \(S, M or L\), estimate\.cases, estimate\.effect, metric name/);
  const unsourced = ostMod.filter(IDEA({ estimate: { cases: 100, reach: 0.5, effect: 0.5 } }), ost);
  assert.deepEqual([unsourced.verdict, unsourced.filter], ['measure first', 'F4']);
  assert.match(ostMod.filter(IDEA({ metric: { ...IDEA().metric, baseline: { value: '1' } } }), ost).why, /no baseline with source and date/);
  assert.deepEqual([ostMod.filter(IDEA({ inTime: false }), ost).filter, ostMod.filter(IDEA({ inTime: false }), ost).verdict], ['F1', 'below the bar']);
  const reach = ostMod.filter(IDEA({ estimate: { ...IDEA().estimate, reach: 0.05 } }), ost);
  assert.equal(reach.filter, 'F2');
  assert.match(reach.why, /only 5 % of the cases reach the outcome, under 10 %/);
  const small = ostMod.filter(IDEA({ effort: 'M' }), ost);
  assert.equal(small.filter, 'F3');
  assert.match(small.why, /25 users is under the 60 an effort M has to pay/);
  assert.equal(ostMod.filter(IDEA({ effort: 'XL' }), ost).filter, 'F3');
  assert.equal(ostMod.filter(IDEA({ estimate: { ...IDEA().estimate, reach: 0.1 } }), { ...ost, minReach: undefined, thresholds: { S: 5 } }).passes, true);
});

test('checkOst: every slice says why, every idea hangs from an opportunity, the plan passes the filters', () => {
  const m = model();
  assert.deepEqual(ostMod.checkOst(m), []);
  m.ost = TREE([IDEA(), IDEA({ id: 'A-2', opportunity: 'Z', status: 'maybe' }), IDEA({ id: 'A-3', effort: 'L' }),
    IDEA({ id: 'A-4', status: 'done' }), IDEA({ id: 'A-5', result: { verdict: 'meh' } })]);
  m.ost.opportunities.push({ id: 'B', title: 'No evidence', evidence: [{ text: 't' }] });
  m.slices[0].for = ['A-1'];
  m.slices[1].for = ['NOPE'];
  const p = ostMod.checkOst(m, { today: '2026-12-12' });
  assert.deepEqual(p, [
    'opportunity B: a behaviour of the person needs evidence with a source and a date',
    'idea A-2: hangs from no opportunity ("Z"); every idea answers one',
    'idea A-2: status is one of proposed, in, done, out',
    'idea A-3: in the plan without passing the filters (below the bar: 25 users is under the 150 an effort L has to pay)',
    'idea A-4: done ideas say when they shipped (YYYY-MM-DD), so the metric can be read on time',
    'idea A-5: a result says moved, no-effect or unknown',
    'slice show: for names NOPE, which is not an idea of the tree',
  ]);
  delete m.slices[1].for;
  assert.ok(ostMod.checkOst(m, { today: '2026-12-12' }).includes('slice show: no idea says why it is built; give it for: [idea]'));
  assert.deepEqual(ostMod.checkOst({ ...m, ost: { ...m.ost, outcome: {} } }, { today: '2026-12-12' })[0], 'outcome: the tree starts from one outcome with its metric');
});

test('a shipped idea is read on its date: unread when due, and its slices are removal candidates if it moved nothing', () => {
  const shipped = /** @type {any} */ (IDEA({ status: 'done', shipped: '2026-11-01' }));
  assert.equal(ostMod.readOn(shipped), '2026-11-29');
  assert.equal(ostMod.readOn(IDEA()), null);
  const ost = TREE([shipped]);
  assert.deepEqual(ostMod.unread(ost, '2026-11-28'), []);
  assert.deepEqual(ostMod.unread(ost, '2026-11-29').map((i) => i.id), ['A-1']);
  const m = /** @type {any} */ ({ slices: [{ id: 's', for: ['A-1'] }], ost });
  assert.match(ostMod.checkOst(m, { today: '2026-12-01' }).at(-1), /^UNREAD A-1: its metric was due on 2026-11-29 and nobody read it/);
  shipped.result = { value: 'same', on: '2026-11-29', verdict: 'no-effect' };
  assert.deepEqual(ostMod.checkOst(m, { today: '2026-12-01' }), []);
  ost.ideas.push(IDEA({ id: 'A-2' }));
  m.slices.push({ id: 't', for: ['A-1', 'A-2'] }, { id: 'u' });
  assert.deepEqual(ostMod.noEffectSlices(m), ['s']);
  assert.deepEqual(ostMod.noEffectSlices({ slices: [{ id: 's', for: ['X'] }] }), []);
});

test('a result may be unknown, with its reason: the metric counts as read and the code is not a candidate to remove', () => {
  const idea = /** @type {any} */ (IDEA({ status: 'done', shipped: '2026-11-01', result: { on: '2026-11-29', verdict: 'unknown' } }));
  const m = /** @type {any} */ ({ slices: [{ id: 's', for: ['A-1'] }], ost: TREE([idea]) });
  const noWhy = 'idea A-1: a result that is unknown says why it cannot be told (result.why)';
  assert.deepEqual(ostMod.checkOst(m, { today: '2026-12-01' }), [noWhy]);
  idea.result.why = ' ';
  assert.deepEqual(ostMod.checkOst(m, { today: '2026-12-01' }), [noWhy]);
  idea.result.why = 'two changes shipped that week';
  assert.deepEqual(ostMod.checkOst(m, { today: '2026-12-01' }), []);
  assert.deepEqual(ostMod.noEffectSlices(m), []);
  assert.deepEqual(ostMod.doubtfulResults(m.ost), []);
  assert.match(ostMod.treeText(m, '2026-12-01'), /· unknown: two changes shipped that week · slices s$/);
});

test('doubtfulResults: a verdict is set against the target, whichever way the metric should go', () => {
  const said = (baseline, target, value, verdict, more = {}) => ostMod.doubtfulResults(TREE([IDEA({ status: 'done',
    metric: { name: 'm', baseline: { value: baseline }, target, readAfterDays: 28 }, result: { value, verdict, ...more } })]));
  for (const agrees of [['41 %', '50 %', '50 %', 'moved'], ['41 %', '50 %', '42 %', 'no-effect'], ['3 a month', '0', '0 a month', 'moved'],
    ['3 a month', '1 a month', '2 a month', 'no-effect'], [1.5, 2, 2.5, 'moved'], [1.125, 2, 2.125, 'moved'], ['0.125 s', '0.1 s', '0.095 s', 'moved'], ['1.25 s', '1 s', '0.9 s', 'moved'], ['-3', '-1', '-1', 'moved']]) {
    assert.deepEqual(said(...agrees), [], agrees.join(' · '));
  }
  assert.match(said('41 %', '50 %', '42 %', 'moved')[0], /^DOUBTFUL A-1 · it says moved, and 42 % does not reach the target of 50 % \(it was 41 %\)/);
  assert.match(said('41 %', '50 %', '55 %', 'no-effect')[0], /^DOUBTFUL A-1 · it says no-effect, and 55 % reaches the target of 50 %/);
  assert.match(said('3 a month', '0', '2 a month', 'moved')[0], /does not reach the target of 0/);
  assert.deepEqual(said('41 %', '50 %', '47 %', 'moved', { why: 'two thirds of the way' }), []);
});

test('doubtfulResults: what cannot be compared is said, never taken as agreeing', () => {
  const said = (baseline, target, value) => ostMod.doubtfulResults(TREE([IDEA({ metric: { baseline: { value: baseline }, target }, result: { value, verdict: 'moved' } })]));
  for (const odd of [['41 %', '50 %', 'better'], ['41 %', '50 %', undefined], ['41 %', '50 %', '0.42'], ['41 %', '50', '55 %'], ['1,200', '1,500', '1,600'],
    ['1.200 ms', '800 ms', '700 ms'], ['900 €', '1.200 €', '1.300 €'], ['12 000', '15 000', '16 000'], ['1.2.3', '2', '3'],
    ['41 %', '41 %', '60 %'], [undefined, '50 %', '55 %']]) {
    assert.match(said(...odd)[0] ?? '', /^NOT COMPARED A-1 · /, odd.join(' · '));
  }
  assert.match(said('41 %', '50 %', 'better')[0], /cannot be compared, so nothing checks that it moved · write the three as a number and the same unit/);
  assert.match(said('41 %', '41 %', '60 %')[0], /the target is the baseline, so there is no telling which way/);
  assert.match(ostMod.doubtfulResults(TREE([IDEA({ result: { value: 'same', verdict: 'no-effect' } })]))[0], /nothing checks that it had no effect/);
  assert.deepEqual(ostMod.doubtfulResults(undefined), []);
  assert.deepEqual(ostMod.doubtfulResults(TREE([IDEA(), IDEA({ result: { verdict: 'meh' } })])), []);
});

test('ohc event-model says which verdict does not match its target, and does not fail for it', async () => {
  const idea = IDEA({ status: 'done', shipped: '2026-11-01', result: { value: '1', verdict: 'moved' } });
  const text = `window.EVENT_MODEL = ${JSON.stringify({ ...model(), ost: TREE([idea]), slices: [{ id: 'save', chapter: 0, for: ['A-1'] }] })};`;
  const { config } = tempProject({ 'm.js': text }, { eventModel: { model: 'm.js', fingerprints: 'f.json' } });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0, s.text());
  assert.match(s.text(), /DOUBTFUL A-1 · it says moved, and 1 does not reach the target of 2/);
});

test('a why that is not a text is no reason, and does not stop the report', () => {
  for (const why of [' ', 5, ['a', 'b'], {}, null]) {
    const short = IDEA({ result: { value: '1', verdict: 'moved', why } });
    assert.match(ostMod.doubtfulResults(TREE([short]))[0], /^DOUBTFUL A-1/, JSON.stringify(why));
    const m = /** @type {any} */ ({ slices: [{ id: 's', for: ['A-1'] }], ost: TREE([IDEA({ result: { verdict: 'unknown', why } })]) });
    assert.match(ostMod.checkOst(m, { today: '2026-11-02' })[0], /says why it cannot be told/, JSON.stringify(why));
    assert.match(ostMod.treeText(m, '2026-11-02'), /unknown: no reason given/);
  }
  const m = /** @type {any} */ ({ slices: [], ost: TREE([IDEA({ result: { value: '1', verdict: 'moved', why: 'half the way' } })]) });
  assert.match(ostMod.treeText(m, '2026-11-02'), /moved \(1\): half the way$/);
});

test('approvalBlock: a promise is approved only when its slice serves an idea in the plan', () => {
  const m = model();
  assert.equal(ostMod.approvalBlock(m, 'save'), null);
  m.ost = TREE([IDEA({ status: 'proposed' }), IDEA({ id: 'A-2', effort: 'L' }), IDEA({ id: 'A-3' })]);
  m.slices[0].for = ['A-1', 'A-2'];
  assert.equal(ostMod.approvalBlock(m, 'save'), 'its slice serves A-1 (proposed), A-2 (in), none in the plan');
  assert.equal(ostMod.approvalBlock(m, 'show'), 'its slice serves no idea of the tree');
  m.slices[0].for.push('A-3');
  assert.equal(ostMod.approvalBlock(m, 'save'), null);
});

test('treeText draws the tree with each idea\'s verdict, state and slices', () => {
  const m = model();
  m.ost = TREE([IDEA({ status: 'done', shipped: '2026-11-01' }), IDEA({ id: 'A-2', status: 'proposed', effort: undefined, result: { value: '3', verdict: 'no-effect' } })]);
  m.ost.opportunities[0].question = 'Why?';
  m.slices[0].for = ['A-1'];
  const t = ostMod.treeText(m, '2026-12-01');
  assert.match(t, /^Outcome: O · M\n\n {2}\[A\] Opp\n {6}\? Why\?\n/);
  assert.match(t, /A-1 {7}done {6}Do it\n {14}passes · 25 users · read on 2026-11-29 · due · slices save/);
  assert.match(t, /A-2 {7}proposed {2}Do it\n {14}measure first: missing effort \(S, M or L\) · no-effect \(3\)$/);
  assert.match(ostMod.treeText(m, '2026-11-02'), /read on 2026-11-29 · slices save/);
});

test('ohc event-model: the tree in the check, --ost, and --approve refuses a promise with no idea in the plan', async () => {
  const m = model();
  m.ost = TREE([IDEA({ status: 'proposed' })]);
  m.slices[0].for = ['A-1'];
  const { config } = tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};`, 'scenarios/looks.json': '{}' },
    { scenarios: { dir: 'scenarios' }, eventModel: { model: 'model.js', fingerprints: 'fp.json' } });
  await run(['--pin', '--grandfather'], { config, out: sink().out });
  const c = sink();
  assert.equal(await run([], { config, out: c.out }), 1);
  assert.match(c.text(), /WHY slice show: no idea says why it is built/);
  assert.match(c.text(), /1 ideas, 1 tree problems/);
  const blocked = sink();
  assert.equal(await run(['--approve', 'save.ok', '--by', 'Ana'], { config, out: blocked.out }), 1);
  assert.match(blocked.text(), /NO WHY save\.ok · its slice serves A-1 \(proposed\), none in the plan/);
  const tree = sink();
  assert.equal(await run(['--ost'], { config, out: tree.out }), 0);
  assert.match(tree.text(), /A-1 {7}proposed/);
  const none = tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(model())};`, 'scenarios/looks.json': '{}' },
    { scenarios: { dir: 'scenarios' }, eventModel: { model: 'model.js', fingerprints: 'fp.json' } });
  assert.equal(await run(['--ost'], { config: none.config, out: sink().out }), 2);
  process.env.OHC_TODAY = '2027-01-01';
  m.ost.ideas[0] = IDEA({ status: 'done', shipped: '2026-11-01' });
  m.slices[1].for = ['A-1'];
  const late = tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};`, 'scenarios/looks.json': '{}' },
    { scenarios: { dir: 'scenarios' }, eventModel: { model: 'model.js', fingerprints: 'fp.json' } });
  await run(['--pin', '--grandfather'], { config: late.config, out: sink().out });
  const unreadOut = sink();
  assert.equal(await run([], { config: late.config, out: unreadOut.out }), 1);
  assert.match(unreadOut.text(), /^UNREAD A-1: its metric was due on 2026-11-29/m);
  delete process.env.OHC_TODAY;
});

test('the Gherkin says why each rule exists: its idea and the metric it should move', async () => {
  const { whyLine } = await import('../src/event-model/gherkin.mjs');
  assert.equal(whyLine({ id: 'A-1', title: 'Do it', metric: { name: 'm', baseline: { value: '1' }, target: '2' } }), 'A-1: Do it · m: 1 → 2');
  assert.equal(whyLine({ id: 'A-1', title: 'Do it', metric: { name: 'm' } }), 'A-1: Do it · m: ? → ?');
  assert.equal(whyLine({ id: 'A-1', title: 'Do it' }), 'A-1: Do it');
  const m = model();
  m.ost = { ideas: [{ id: 'A-1', title: 'Do it' }, { id: 'B-1', title: 'Other' }] };
  m.slices[0].for = ['A-1'];
  const text = toFeatures(m)['01-one.feature'];
  assert.match(text, /Rule: save\n {4}# A-1: Do it\n/);
  assert.doesNotMatch(text, /B-1/);
});
