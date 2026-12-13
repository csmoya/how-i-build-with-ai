// The delta review (src/event-model/delta.mjs, ohc event-model --delta): the model against what really happened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { callsOf, toolStats, neverFired, firedEvents, unmodelled, pairs, drift, singleAccount, delta, addHistory, historyText, parseHistory } from '../src/event-model/delta.mjs';
import { report, summary } from '../src/event-model/delta-report.mjs';
import { run } from '../src/commands/event-model.mjs';
import { sink, tempProject } from './helpers.mjs';

const model = { slices: [
  { id: 'save', title: 'Save', events: [{ id: 'saved' }], built: { tools: ['save'] }, specs: [{ id: 'save.a', golden: true }] },
  { id: 'drop', title: 'Drop', events: [{ id: 'dropped' }], risk: 'half-done', built: { tools: ['drop'] }, specs: [{ id: 'drop.a', golden: true }] },
  { id: 'peek', title: 'Peek', built: { tools: ['peek', 'peek_more'] }, specs: [] },
  { id: 'tidy', title: 'Tidy', events: [{ id: 'tidied' }], built: { tools: ['tidy'] } },
  { id: 'bare', title: 'Bare', events: [{ id: 'nothing' }] },
] };
const c = (tool, at) => ({ at, kind: 'call', tool });
const traces = [
  { account: 'zed@example.com', events: [{ at: '2026-12-01T10:00:00Z', kind: 'connect' }, c('save', '2026-12-01T10:01:00Z'), c('peek', '2026-12-01T10:02:00Z'), c('export', '2026-12-01T10:03:00Z')] },
  { account: 'amy@example.com', events: [c('save', '2026-12-02T10:01:00Z'), c('peek', '2026-12-02T10:02:00Z'), c('export', '2026-12-02T10:03:00Z'), c('save', '2026-12-02T11:00:00Z')] },
  { account: 'x', events: [] },
];
const usage = { windowDays: 14, traces };

test('calls come with aliases, never the account id, and the window can cut them', () => {
  const calls = callsOf(traces);
  assert.deepEqual([...new Set(calls.map((x) => x.account))].sort(), ['c1', 'c3']);
  assert.ok(!JSON.stringify(calls).includes('example.com'));
  assert.equal(callsOf(traces, Date.parse('2026-12-02T00:00:00Z')).length, 4);
  assert.equal(toolStats(calls).get('save').calls, 3);
});

test('never fired ranks golden and risk first and says whether the slice is silent or partial', () => {
  const never = neverFired(model, toolStats(callsOf(traces)));
  assert.deepEqual(never.map((s) => [s.id, s.kind, s.silent, s.dead]), [['drop', 'golden and risk', true, ['drop']], ['peek', 'other', false, ['peek_more']], ['tidy', 'other', true, ['tidy']]]);
  assert.deepEqual(never[0].events, ['dropped']);
});

test('events fired carry aliases of their accounts; one account only is flagged', () => {
  const fired = firedEvents(model, toolStats(callsOf(traces)));
  assert.deepEqual(fired.map((e) => [e.id, e.fired]), [['saved', true], ['dropped', false], ['tidied', false]]);
  assert.deepEqual(singleAccount([{ id: 'a', slice: 's', fired: true, calls: 2, accounts: ['c1'] }, { id: 'b', fired: true, accounts: ['c1', 'c2'] }, { id: 'c', fired: false, accounts: [] }]), [{ id: 'a', slice: 's', calls: 2, account: 'c1' }]);
});

test('unmodelled lists the tools no slice lists; pairs keep the repeated ones that no slice covers', () => {
  const calls = callsOf(traces);
  assert.deepEqual(unmodelled(model, toolStats(calls)), [{ tool: 'export', calls: 2, accounts: 2 }]);
  assert.deepEqual(pairs(model, calls), [{ pair: 'peek → export', count: 2, accounts: 2 }, { pair: 'save → peek', count: 2, accounts: 2 }].sort((a, b) => a.pair.localeCompare(b.pair)));
  assert.deepEqual(pairs(model, calls, { within: 10 }), []);
  assert.deepEqual(pairs({ slices: [{ built: { tools: ['save', 'peek'] } }] }, calls).map((p) => p.pair), ['peek → export']);
});

test('drift compares with the last earlier run, and a same-day run replaces its line', () => {
  const entry = { on: '2026-12-12', events: { a: {}, c: {} } };
  assert.deepEqual(drift([], entry), { since: null, stopped: [], started: [] });
  const history = [{ on: '2026-12-01', events: { z: {} } }, { on: '2026-12-05', events: { a: {}, b: {} } }, { on: '2026-12-12', events: { q: {} } }];
  assert.deepEqual(drift(history, entry), { since: '2026-12-05', stopped: ['b'], started: ['c'] });
  const added = addHistory(history, entry);
  assert.equal(added.length, 3);
  assert.deepEqual(parseHistory(historyText(added)), added);
});

test('the review gathers everything, and the gate names unmodelled tools and silent slices that must fire', () => {
  const r = delta({ model, usage, history: [], on: '2026-12-12', requireFired: ['drop', 'save', 'ghost'] });
  assert.deepEqual(r.gate.map((g) => g.split(' · ')[0]), ['UNMODELLED export', 'NEVER FIRED drop', 'NEVER FIRED ghost']);
  assert.deepEqual(Object.keys(r.entry.events), ['saved']);
  assert.equal(r.windowDays, 14);
  assert.equal(delta({ model, usage, on: '2026-12-02', days: 1 }).calls, 4);
  const text = report(r);
  assert.match(text, /## 5\. What to do/);
  assert.match(text, /promised and not fired: dropped/);
  assert.ok(!/example\.com/.test(text + summary(r, 'out.md').join('\n')));
});

const ADAPTER = `export async function readUsage() { return ${JSON.stringify(usage)}; }`;
const MODEL = `window.EVENT_MODEL = ${JSON.stringify({ lanes: [], chapters: [], ...model })};`;
const project = (extra = {}) => tempProject({ 'm.js': MODEL, 'usage.mjs': ADAPTER }, { eventModel: { model: 'm.js', usage: { module: 'usage.mjs' }, asOf: '2026-12-12', ...extra } });

test('ohc event-model --delta writes the report and the history, and exits 0', async () => {
  const { root, config } = project();
  const { out, lines } = sink();
  assert.equal(await run(['--delta'], { config, out }), 0);
  assert.match(lines.log.join('\n'), /unmodelled tools: export/);
  assert.match(readFileSync(join(root, 'reports/event-model-delta.md'), 'utf8'), /# Event model delta · 2026-12-12/);
  const history = parseHistory(readFileSync(join(root, 'harness/event-model/delta-history.jsonl'), 'utf8'));
  assert.deepEqual(history.map((h) => h.on), ['2026-12-12']);
  assert.ok(!JSON.stringify(history).includes('example.com'));
});

test('ohc event-model --delta --gate exits 1 when a tool is unmodelled, and 0 once a slice lists it', async () => {
  const { config } = project();
  const failing = sink();
  assert.equal(await run(['--delta', '--gate'], { config, out: failing.out }), 1);
  assert.match(failing.lines.log.join('\n'), /UNMODELLED export/);
  const listed = { ...model, slices: [...model.slices, { id: 'out', title: 'Export', built: { tools: ['export'] } }] };
  const ok = tempProject({ 'm.js': `window.EVENT_MODEL = ${JSON.stringify({ lanes: [], chapters: [], ...listed })};`, 'usage.mjs': ADAPTER }, { eventModel: { model: 'm.js', usage: { module: 'usage.mjs' }, asOf: '2026-12-12' } });
  assert.equal(await run(['--delta', '--gate'], { config: ok.config, out: sink().out }), 0);
});

test('ohc event-model --delta --gate fails for a required slice with no calls; with no adapter it exits 2 and writes nothing', async () => {
  const required = project({ delta: { requireFired: ['drop'] } });
  const s = sink();
  assert.equal(await run(['--delta', '--gate'], { config: required.config, out: s.out }), 1);
  assert.match(s.lines.log.join('\n'), /NEVER FIRED drop/);
  const bare = tempProject({ 'm.js': MODEL }, { eventModel: { model: 'm.js' } });
  const e = sink();
  assert.equal(await run(['--delta'], { config: bare.config, out: e.out }), 2);
  assert.match(e.lines.error.join('\n'), /No usage adapter/);
  assert.ok(!existsSync(join(bare.root, 'reports/event-model-delta.md')));
});

test('on Quill the delta shows a silent golden slice, an unmodelled tool, drift and one account only', async () => {
  const { loadConfig } = await import('../src/config.mjs');
  const root = new URL('..', import.meta.url).pathname;
  const config = loadConfig({ cwd: root });
  const { out, lines } = sink();
  config.eventModel.delta = { ...config.eventModel.delta, out: 'reports/test-delta.md', history: 'reports/test-delta-history.jsonl' };
  assert.equal(await run(['--delta'], { config, out }), 0);
  const text = lines.log.join('\n');
  assert.match(text, /slices never fired: 1 \(1 with golden promises, 1 with a risk\)/);
  assert.match(text, /unmodelled tools: export_notes/);
  assert.match(text, /fired by one account only: taskDone/);
});
