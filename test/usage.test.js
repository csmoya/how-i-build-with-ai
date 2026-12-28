// From real usage to the opportunity solution tree (src/event-model/usage.mjs, --read-usage and OUTCOME UNREAD).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stuck, moments, bandOf, reading, addReading, readingsJs, readingOn, outcomeValue, answer, READERS } from '../src/event-model/usage.mjs';
import { checkOst, lastRead, treeText } from '../src/event-model/ost.mjs';
import { run } from '../src/commands/event-model.mjs';
import { sink, tempProject } from './helpers.mjs';

const call = (at, tool = 'find') => ({ at, kind: 'call', tool });

test('stuck says at which step the accounts that sign in and save nothing stop', () => {
  const accounts = [{ id: 'a', entered: true, saved: false }, { id: 'b', entered: true, saved: false }, { id: 'c', entered: true, saved: false },
    { id: 'd', entered: true, saved: false }, { id: 'e', entered: false, saved: false }, { id: 'f', entered: true, saved: true }];
  const traces = [
    { account: 'a', events: [{ at: '2026-12-01T10:00:00Z', kind: 'connect' }, call('2026-12-01T10:00:05Z', 'overview'), call('2026-12-01T10:01:00Z', 'find')] },
    { account: 'b', events: [{ at: '2026-12-01T10:00:00Z', kind: 'connect' }] },
    { account: 'c', events: [{ at: '2026-12-01T10:00:00Z', kind: 'sign-in' }] },
    { account: 'f', events: [call('2026-12-01T10:00:00Z', 'save')] },
  ];
  assert.deepEqual(stuck(accounts, traces), { accounts: 6, neverEntered: 1, enteredSavedNothing: 4, steps: [
    { step: 'calls tools and still saves nothing', n: 1, last: ['find'] },
    { step: 'connects an assistant and calls nothing', n: 1 },
    { step: 'signs in and never connects an assistant', n: 1 },
    { step: 'no trace in the window', n: 1 },
  ] });
});

test('moments counts each account once per time band, splits visits at 30 minutes and gives the median of days with use', () => {
  // Madrid in December is UTC+1: 08:00Z is 9 in the morning; 5 December 2026 is a Saturday.
  const traces = [
    { account: 'heavy', events: ['2026-12-01T08:00:00Z', '2026-12-01T08:10:00Z', '2026-12-01T09:00:00Z', '2026-12-02T08:00:00Z', '2026-12-03T08:00:00Z'].map((at) => call(at)) },
    { account: 'late', events: [call('2026-12-05T21:00:00Z')] },
    { account: 'idle', events: [{ at: '2026-12-01T08:00:00Z', kind: 'connect' }] },
  ];
  assert.equal(bandOf('2026-12-01T08:00:00Z', 'Europe/Madrid'), 'morning');
  assert.equal(bandOf('2026-12-05T23:30:00Z', 'Europe/Madrid'), 'night');
  assert.equal(bandOf('2026-12-01T05:30:00Z'), 'night', 'UTC by default');
  assert.deepEqual(moments(traces, 'Europe/Madrid'), { accounts: 2, visits: 5, bands: { night: 0, morning: 1, midday: 0, afternoon: 0, evening: 1 },
    weekdays: 1, weekends: 1, activeDays: 2, timeZone: 'Europe/Madrid' });
  assert.equal(moments([]).activeDays, 0);
});

test('a reading is one per day, keeps no emails and the board file reads back the same', () => {
  const usage = { windowDays: 14, outcome: { value: 5, of: 20 }, accounts: [{ id: 'a', entered: true, saved: false }], traces: [], email: 'x@y.z' };
  const r = (on) => reading(/** @type {any} */ ({ on, source: 's', usage }));
  const all = addReading(addReading(addReading([], r('2026-12-10')), r('2026-12-01')), { ...r('2026-12-10'), windowDays: 7 });
  assert.deepEqual(all.map((x) => [x.on, x.windowDays]), [['2026-12-01', 14], ['2026-12-10', 7]]);
  const js = readingsJs(all);
  assert.doesNotMatch(js, /@/);
  assert.deepEqual(new Function('window', `${js}; return window.READINGS;`)({}), all);
  assert.equal(readingOn(all, '2026-12-05').on, '2026-12-01');
  assert.equal(readingOn(all, '2026-11-30'), null);
  assert.equal(outcomeValue(all[0]), '5 of 20 (25 %)');
  assert.deepEqual(answer('stuck', all[0]), ['1 sign in and save nothing; 0 of 1 never signed in', '1 · no trace in the window']);
  assert.equal(answer('moments', all[0])[1], 'accounts per time band: none');
  assert.deepEqual(answer('guess', all[0]), []);
  assert.deepEqual(Object.keys(READERS), ['stuck', 'moments']);
});

const IDEA = { id: 'A-1', opportunity: 'A', title: 'Do it', status: 'done', effort: 'S', inTime: true, shipped: '2026-11-01',
  estimate: { cases: 100, reach: 0.5, effect: 0.5, source: 's', on: '2026-11-01' },
  metric: { name: 'm', baseline: { value: '1', source: 's', on: '2026-11-01' }, target: '2', readAfterDays: 28 } };
const R = (on, value) => ({ on, windowDays: 28, source: 'ohc event-model --read-usage', outcome: { value, of: 20 },
  stuck: { accounts: 20, neverEntered: 10, enteredSavedNothing: 4, steps: [{ step: 'connects an assistant and calls nothing', n: 4 }] },
  moments: { accounts: 6, visits: 30, bands: { night: 0, morning: 5, midday: 1, afternoon: 0, evening: 2 }, weekdays: 6, weekends: 1, activeDays: 3, timeZone: 'UTC' } });
const treeModel = () => ({ slices: [{ id: 's', for: ['A-1'] }], ost: { unit: 'users', thresholds: { S: 20 }, ideas: [IDEA],
  outcome: { title: 'O', metric: 'Active', baseline: { value: '4 of 20', source: 's', on: '2026-11-01' }, readEveryDays: 14 },
  opportunities: [{ id: 'A', title: 'Opp', question: 'Where?', reads: 'stuck', evidence: [{ text: 't', source: 's', on: '2026-11-01' }] },
    { id: 'B', title: 'Other', reads: 'guess', evidence: [{ text: 't', source: 's', on: '2026-11-01' }] }] } });

test('the outcome is read again from real usage in time, and an opportunity that names a reader names one that exists', () => {
  const readings = [R('2026-11-20', 5), R('2026-12-01', 7)];
  const m = treeModel();
  assert.equal(lastRead(m.ost, readings), '2026-12-01');
  assert.deepEqual(checkOst(m, { today: '2026-12-10', readings }), [
    'opportunity B: reads "guess", which is not a reader of src/event-model/usage.mjs (stuck, moments)',
    'UNREAD A-1: its metric was due on 2026-11-29 and nobody read it; add result { value, on, verdict }, or { on, verdict: \'unknown\', why } when it cannot be told; the reading of 2026-11-20 says the outcome was 5 of 20 (25 %)',
  ]);
  assert.ok(checkOst(m, { today: '2026-12-16', readings }).includes('OUTCOME UNREAD: "Active" was last read on 2026-12-01 and is read every 14 days; run ohc event-model --read-usage'));
  assert.ok(!checkOst(m, { today: '2026-12-15', readings }).some((p) => p.startsWith('OUTCOME')), 'day 14 still counts');
  assert.ok(checkOst(m, { today: '2026-11-16' }).some((p) => p.startsWith('OUTCOME UNREAD')), 'with no readings the baseline date counts');
  const text = treeText(m, '2026-12-10', readings);
  assert.match(text, /^Outcome: O · Active · baseline 4 of 20 \(s, 2026-11-01\) · last reading 7 of 20 \(35 %\) \(ohc event-model --read-usage, 2026-12-01\)/);
  assert.match(text, /\? Where\?\n {6}· 4 sign in and save nothing; 10 of 20 never signed in\n {6}· 4 · connects an assistant and calls nothing/);
});

test('ohc event-model --read-usage adds a reading through the adapter, and the check fails once it is too old', async () => {
  const m = { lanes: [], chapters: ['One'], ...treeModel() };
  m.slices[0].chapter = 0;
  m.ost.opportunities.pop();
  m.ost.ideas[0] = { ...IDEA, result: { value: '2', on: '2026-11-29', verdict: 'moved' } };
  const adapter = `export async function readUsage() { return { windowDays: 7, outcome: { value: 6, of: 20 },
    accounts: [{ id: 'a', entered: true, saved: false }], traces: [{ account: 'a', events: [{ at: '2026-12-01T10:00:00Z', kind: 'connect' }] }] }; }`;
  const { config, root: dir } = tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};`, 'usage.mjs': adapter },
    { eventModel: { model: 'model.js', fingerprints: 'fp.json', readings: 'readings.js', usage: { module: 'usage.mjs' } } });
  process.env.OHC_TODAY = '2026-12-12';
  try {
    await run(['--pin', '--grandfather'], { config, out: sink().out });
    const r = sink();
    assert.equal(await run(['--read-usage'], { config, out: r.out }), 0);
    assert.match(r.text(), /Active: 6 of 20 \(30 %\)\n {2}\[A\] Where\?\n {4}1 sign in and save nothing/);
    const { readFileSync } = await import('node:fs');
    assert.match(readFileSync(`${dir}/readings.js`, 'utf8'), /"on": "2026-12-12"/);
    assert.equal(await run([], { config, out: sink().out }), 0);
    process.env.OHC_TODAY = '2026-12-27';
    const late = sink();
    assert.equal(await run([], { config, out: late.out }), 1);
    assert.match(late.text(), /^OUTCOME UNREAD: "Active" was last read on 2026-12-12/m);
    const none = tempProject({ 'model.js': `window.EVENT_MODEL = ${JSON.stringify(m)};` }, { eventModel: { model: 'model.js', fingerprints: 'fp.json' } });
    assert.equal(await run(['--read-usage'], { config: none.config, out: sink().out }), 2);
  } finally { delete process.env.OHC_TODAY; }
});
