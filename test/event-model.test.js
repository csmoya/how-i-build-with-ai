import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkModel, fingerprint, fingerprints, changedFingerprints, goldenSpecs } from '../src/event-model/model.mjs';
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
  assert.equal(await tracer.wrap(async (s, n) => n, 1)({}, 'later'), 'later');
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
  const m = model();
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
  assert.equal(await run(['--pin'], { config, out: sink().out }), 0);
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
  const m = model();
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
