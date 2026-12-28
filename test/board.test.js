// The example board (example/event-model/index.html): what its three views show is computed in board-logic.js, a classic
// script that runs in the browser and, here, in Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const dir = new URL('../example/event-model/', import.meta.url);
const load = (file, sandbox) => { vm.runInNewContext(readFileSync(new URL(file, dir), 'utf8'), sandbox, { filename: file }); return sandbox; };
const { EVENT_MODEL: model } = load('model.js', { window: {} }).window;
const { READINGS: readings } = load('readings.js', { window: {} }).window;
// The script runs in its own realm: copy what it returns so deepEqual compares plain objects.
const plain = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const raw = load('board-logic.js', {}).BoardLogic;
const B = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === 'function' ? (...a) => plain(v(...a)) : v]));

const reading = { on: '2026-12-12', source: 'ohc event-model --read-usage', windowDays: 14, outcome: { value: 11, of: 30 },
  stuck: { accounts: 30, neverEntered: 8, enteredSavedNothing: 7, steps: [{ step: 'calls tools and still saves nothing', n: 3, last: ['find_notes'] }, { step: 'no trace in the window', n: 4 }] },
  moments: { accounts: 18, visits: 53, bands: { night: 0, morning: 12, midday: 2, afternoon: 4, evening: 0 }, weekdays: 16, weekends: 2, activeDays: 2, timeZone: 'Europe/London' } };

test('the outcome and the activation card come from one reading', () => {
  assert.deepEqual(B.outcomeCard(reading), { value: 11, of: 30, pct: 37, windowDays: 14 });
  assert.deepEqual(B.activationCard(reading), { accounts: 30, entered: 22, saved: 15, enteredPct: 73, savedPct: 50 });
  assert.equal(B.pct(1, 0), 0, 'no division by zero');
});

test('the first-note card splits those who saved nothing by the step they stopped at', () => {
  const c = B.firstNoteCard(reading);
  assert.equal(c.stopped, 7);
  assert.equal(c.of, 22);
  assert.deepEqual(c.steps.map((s) => [s.n, s.pct]), [[3, 43], [4, 57]]);
  assert.deepEqual(c.steps[0].last, ['find_notes']);
  assert.deepEqual(c.steps[1].last, []);
});

test('the frequency and time cards', () => {
  assert.deepEqual(B.frequencyCard(reading), { accounts: 18, visits: 53, medianDays: 2, windowDays: 14, visitsPerAccount: 2.9 });
  const t = B.timeCard(reading);
  assert.equal(t.busiest, 'morning');
  assert.equal(t.max, 12);
  assert.deepEqual(t.rows[1], { band: 'morning', hours: '6-12', n: 12 });
  assert.equal(B.timeCard({ moments: { bands: { night: 0 }, weekdays: 0, weekends: 0, timeZone: 'UTC' } }).busiest, null);
  assert.equal(B.frequencyCard({ windowDays: 7, moments: { accounts: 0, visits: 0, activeDays: 0 } }).visitsPerAccount, 0);
});

test('the dashboard links each card to the opportunity it informs and says which command wrote the reading', () => {
  const d = B.dashboard(model, readings);
  assert.equal(d.source, 'ohc event-model --read-usage');
  assert.deepEqual(d.cards.map((c) => [c.id, c.opportunity]), [['activation', 'START'], ['firstNote', 'START'], ['frequency', 'FORGET'], ['time', 'FORGET']]);
  assert.equal(B.dashboard(model, []), null);
  assert.equal(B.opportunityFor({ ost: { opportunities: [] } }, 'stuck'), null);
});

test('the tree carries dated usage numbers, the ideas of each opportunity and who proposed none', () => {
  const t = B.tree(model, readings);
  assert.equal(t.outcome.now, '11 of 30');
  const start = t.opportunities.find((o) => o.id === 'START');
  assert.ok(start.evidence.some((e) => e.on === '2026-12-12' && e.source === 'ohc event-model --read-usage' && /7 of 22/.test(e.text)));
  assert.equal(start.ideas.length, 0, 'no idea proposed yet');
  const lost = t.opportunities.find((o) => o.id === 'LOST');
  assert.deepEqual(lost.ideas.map((i) => i.id), ['LOST-1', 'LOST-2']);
  assert.deepEqual(lost.ideas[0].slices, B.slicesOfIdea(model, 'LOST-1'));
  assert.equal(B.tree({}, readings), null);
  assert.deepEqual(B.usageEvidence({ id: 'X' }, reading), []);
  assert.deepEqual(B.usageEvidence({ reads: 'stuck' }, null), []);
});

test('an idea is moved, moved nothing, unknown, in the plan or only proposed', () => {
  assert.deepEqual(B.ideaState({ result: { verdict: 'moved', value: '78 %' } }), { cls: 'moved', text: 'moved · 78 %' });
  assert.equal(B.ideaState({ result: { verdict: 'no-effect', value: '42 %' } }).cls, 'none');
  assert.deepEqual(B.ideaState({ result: { verdict: 'unknown', why: 'no data' } }), { cls: 'prop', text: 'unknown · no data' });
  assert.equal(B.ideaState({ result: { verdict: 'unknown' } }).text, 'unknown · no reason given');
  assert.equal(B.ideaState({ result: { verdict: 'moved', value: '42 %', why: 'half the way' } }).text, 'moved · 42 % · half the way');
  assert.equal(B.ideaState({ result: { verdict: 'no-effect', value: '42 %', why: 'too few' } }).text, 'moved nothing · 42 % · too few');
  assert.equal(B.ideaState({ status: 'done' }).text, 'shipped, not read yet');
  assert.equal(B.ideaState({ status: 'in' }).text, 'in the plan');
  assert.deepEqual(B.ideaState({ status: 'proposed' }), { cls: 'prop', text: 'proposed' });
});

test('the summary counts promises, golden ones and those without proof', () => {
  const s = B.summary(model);
  const specs = model.slices.flatMap((x) => x.specs || []);
  assert.equal(s.promises, specs.length);
  assert.equal(s.golden, specs.filter((x) => x.golden).length);
  assert.equal(s.withoutProof, specs.filter((x) => !x.golden && !x.observedBy).length);
  assert.equal(s.text, `${s.promises} promises · ${s.golden} golden · ${s.withoutProof} without proof`);
  const one = { specs: [{ golden: true }, { observedBy: [{ layer: 5 }] }, {}] };
  assert.deepEqual(B.sliceCounts(one), { promises: 3, golden: 1, withoutProof: 1 });
  assert.equal(B.sliceLine(one), '3 promises · 1 without proof');
  assert.equal(B.sliceLine({ specs: [{}] }), '1 promise · 1 without proof');
  assert.equal(B.sliceLine({}), '0 promises · 0 without proof');
});

test('the chapter, the slice filter and the search narrow the slices together', () => {
  const ids = (q) => B.visibleSlices(model, q).map((i) => model.slices[i].id);
  assert.equal(ids({}).length, model.slices.length);
  assert.deepEqual(ids({ chapter: 3 }), ['remove']);
  assert.deepEqual(ids({ chapter: '0' }), ['jot', 'todo']);
  assert.deepEqual(ids({ filter: 'risks' }), ['remove']);
  assert.deepEqual(ids({ filter: 'questions' }), ['remove']);
  assert.deepEqual(ids({ filter: 'decided' }), ['done']);
  assert.deepEqual(ids({ filter: 'empty' }), ['tasks']);
  assert.ok(ids({ filter: 'unproven' }).includes('todo') === false, 'todo has its one promise proven');
  assert.deepEqual(ids({ chapter: 3, filter: 'empty' }), []);
  assert.equal(ids({ filter: 'nonsense' }).length, model.slices.length, 'an unknown filter shows everything');
});

test('search matches any word of a slice, in any order, in its names, promises and tools', () => {
  const ids = (query) => B.visibleSlices(model, { query }).map((i) => model.slices[i].id);
  assert.deepEqual(ids('DELETE note'), ['remove']);
  assert.deepEqual(ids('note delete'), ['remove']);
  assert.deepEqual(ids('complete_task'), ['done']);
  assert.deepEqual(ids('12/01/2026'), ['todo']);
  assert.deepEqual(ids('  '), plain(model.slices.map((s) => s.id)), 'a blank search shows everything');
  assert.deepEqual(ids('zzz'), []);
  assert.deepEqual(ids('tidy up'), ['remove'], 'the chapter name counts');
});

test('the slices that build an idea', () => {
  assert.deepEqual(B.slicesOfIdea(model, 'FORGET-2').map((i) => model.slices[i].id), ['overview', 'tasks', 'done']);
  assert.deepEqual(B.slicesOfIdea(model, 'NOPE'), []);
});

test('the page works opened from disk: no external URL, every script and asset next to it', () => {
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  const urls = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"'#][^"']*)["']/g)].map((m) => m[1]);
  for (const u of urls) assert.ok(!/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(u), `external reference: ${u}`);
  assert.deepEqual(urls.filter((u) => u.endsWith('.js')), ['model.js', 'readings.js', 'board-logic.js']);
  assert.ok(!/https?:\/\/|url\(\s*['"]?(?:https?:)?\/\//i.test(html), 'no absolute URL anywhere, not even in the styles');
  assert.ok(!/@import|fetch\(|XMLHttpRequest|WebSocket/.test(html));
  assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html));
});
