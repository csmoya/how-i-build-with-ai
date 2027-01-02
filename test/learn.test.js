// `ohc learn`: a daily loop over real usage. It keeps the same counts every day, carries a ledger of findings from one
// day to the next (a finding that comes back after its fix is a regression), and measures a fix once its window has
// passed, in equal windows before and after, saying "too little data" when there is too little. Quill's numbers are invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tempProject } from './helpers.mjs';
import { dailyCounts, addDays, alertsFor, updateLedger, verdictOf, metricOf, expect as expectFix } from '../src/learning/learn.mjs';
import { run } from '../src/commands/learn.mjs';
import { loadConfig } from '../src/config.mjs';

const call = (account, at, tool, extra = {}) => ({ account, events: [{ at, kind: 'call', tool, ...extra }] });

test('dailyCounts: one entry per local day, with calls, connects, accounts, tools, errors by gist and other kinds', () => {
  const traces = [
    { account: 'c1', events: [
      { at: '2026-11-03T22:30:00Z', kind: 'call', tool: 'save_note' },                 // 23:30 in Berlin, still the 3rd
      { at: '2026-11-03T23:30:00Z', kind: 'call', tool: 'save_note', error: 'No note 41 in project 7' }, // the 4th in Berlin
      { at: '2026-11-03T23:31:00Z', kind: 'connect' },
      { at: '2026-11-03T23:32:00Z', kind: 'offer' }] },
    call('c2', '2026-11-04T09:00:00Z', 'search', { error: 'No note 12 in project 3' }),
  ];
  const days = dailyCounts(traces, 'Europe/Berlin');
  assert.deepEqual(Object.keys(days).sort(), ['2026-11-03', '2026-11-04']);
  assert.deepEqual(days['2026-11-03'], { calls: 1, connects: 0, accounts: ['c1'], tools: { save_note: 1 }, errors: {}, kinds: {} });
  const d4 = days['2026-11-04'];
  assert.equal(d4.calls, 2);
  assert.equal(d4.connects, 1);
  assert.deepEqual(d4.accounts, ['c1', 'c2']);
  assert.deepEqual(d4.errors, { 'No note N in project N': { n: 2, accounts: ['c1', 'c2'] } }, 'numbers fold into one gist');
  assert.deepEqual(d4.kinds, { offer: 1 });
});

test('gistOf folds numbers, one-letter ids and lists of them, so the same failure reads as one gist', async () => {
  const { gistOf } = await import('../src/learning/learn.mjs');
  assert.equal(gistOf('No note with those ids (n4).'), 'No note with those ids');
  assert.equal(gistOf('No note with those ids (d2, d3, l14).'), 'No note with those ids');
  assert.equal(gistOf('No note with those ids (d2, d3, d4, l1'), 'No note with those ids', 'a list the server cut off');
  assert.equal(gistOf('Note 4 (of project 7) is gone'), 'Note N (of project N) is gone');
  assert.equal(gistOf('Timed out after 30 s\n  on  project 7'), 'Timed out after N s on project N');
  assert.equal(gistOf('x'.repeat(150)).length, 100);
  assert.equal(gistOf('Rate limited (429)'), 'Rate limited (N)', 'a number in brackets is not a list of ids');
});

test('addDays stores only whole days: a day with no usage as zeros, never the first day of the window (read from its middle) nor the day still running', () => {
  const history = { '2026-10-20': { calls: 9 }, '2026-10-29': { calls: 72 } };
  const read = { '2026-10-29': { calls: 33 }, '2026-10-30': { calls: 4 }, '2026-11-01': { calls: 1 }, '2026-11-02': { calls: 5 } };
  const next = addDays(history, read, '2026-11-02', 4);       // a 4-day window read on the 2nd starts in the middle of 29 Oct
  assert.deepEqual(Object.keys(next), ['2026-10-20', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']);
  assert.equal(next['2026-10-29'].calls, 72, 'the cut day keeps what a whole read saw');
  assert.equal(next['2026-10-30'].calls, 4);
  assert.deepEqual(next['2026-10-31'], { calls: 0, connects: 0, accounts: [], tools: {}, errors: {}, kinds: {} }, 'no usage is a zero, not a gap');
  assert.throws(() => addDays({}, read, '2026-11-02', undefined), /windowDays/);
});

test('ledgerDays: every stored day after the last one seen, so a day nobody ran is still read; a day asked for again, only itself', async () => {
  const { ledgerDays } = await import('../src/learning/learn.mjs');
  const after = { '2026-11-01': {}, '2026-11-02': {}, '2026-11-03': {}, '2026-11-04': {} };
  assert.deepEqual(ledgerDays({ '2026-11-01': {} }, after, '2026-11-04'), ['2026-11-02', '2026-11-03', '2026-11-04']);
  assert.deepEqual(ledgerDays({}, after, '2026-11-04'), ['2026-11-04'], 'a first run reads only the day it is about');
  assert.deepEqual(ledgerDays(after, after, '2026-11-02'), ['2026-11-02']);
});

const day = (calls, accounts, errors = {}) => ({ calls, connects: 0, accounts, tools: {}, errors, kinds: {} });

test('alertsFor: a new error, a drop against the 7-day median, and an account that used it daily and stopped', () => {
  const history = {};
  for (let i = 1; i <= 7; i++) history[`2026-11-0${i}`] = day(20, ['c1', 'c2', 'c3'], { 'old error': { n: 1, accounts: ['c1'] } });
  history['2026-11-08'] = day(6, ['c1', 'c2'], { 'old error': { n: 1, accounts: ['c1'] }, 'new error': { n: 2, accounts: ['c2'] } });
  const a = alertsFor(history, '2026-11-08');
  assert.deepEqual(a.newErrors, [{ gist: 'new error', n: 2, accounts: 1 }]);
  assert.deepEqual(a.drops, [{ metric: 'calls', value: 6, median: 20 }]);
  assert.deepEqual(a.stopped, ['c3']);
});

test('alertsFor says nothing about drops with too few days or a small median', () => {
  const history = { '2026-11-01': day(2, ['c1']), '2026-11-02': day(0, []) };
  assert.deepEqual(alertsFor(history, '2026-11-02').drops, []);
});

test('updateLedger: a new error opens a finding; one seen again moves its last date; one that comes back after a fix is a regression', () => {
  let ledger = [{ id: 'f1', sign: 'error:old error', title: 'old error', status: 'deployed', seen: { first: '2026-10-20', last: '2026-10-25' } },
    { id: 'f2', sign: 'error:known', title: 'known', status: 'open', seen: { first: '2026-10-20', last: '2026-10-21' } }];
  const today = day(5, ['c1', 'c2'], { 'old error': { n: 1, accounts: ['c1'] }, known: { n: 3, accounts: ['c1', 'c2'] }, fresh: { n: 1, accounts: ['c2'] } });
  const r = updateLedger(ledger, today, '2026-11-08');
  ledger = r.ledger;
  assert.deepEqual(r.regressions.map((f) => f.id), ['f1']);
  assert.equal(ledger.find((f) => f.id === 'f1').regressed, '2026-11-08');
  assert.deepEqual(ledger.find((f) => f.id === 'f2').seen, { first: '2026-10-20', last: '2026-11-08' });
  assert.equal(ledger.find((f) => f.id === 'f2').accounts, 2);
  assert.deepEqual(ledger.find((f) => f.id === 'f3'), { id: 'f3', sign: 'error:fresh', title: 'fresh', status: 'open', seen: { first: '2026-11-08', last: '2026-11-08' }, accounts: 1 });
  assert.deepEqual(r.opened.map((f) => f.id), ['f3']);
});

test('an error on a day before the fix went out is not a regression: reading an old day again must not raise one', () => {
  const ledger = [{ id: 'f1', sign: 'error:boom', title: 'boom', status: 'deployed', seen: { first: '2026-11-01', last: '2026-11-07' },
    hypothesis: { metric: 'error:boom', direction: 'down', since: '2026-11-08', days: 7, check: '2026-11-15' } }];
  const today = day(1, ['c1'], { boom: { n: 1, accounts: ['c1'] } });
  const before = updateLedger(ledger, today, '2026-11-07');
  assert.deepEqual(before.regressions, []);
  assert.equal(before.ledger[0].regressed, undefined);
  assert.deepEqual(updateLedger(ledger, today, '2026-11-08').regressions, [], 'the deploy day mixes before and after');
  assert.deepEqual(updateLedger(ledger, today, '2026-11-09').regressions.map((f) => f.id), ['f1']);
});

test('reading an older day never moves the last time a finding was seen backwards, nor its first forwards', () => {
  const ledger = [{ id: 'f1', sign: 'error:boom', title: 'boom', status: 'open', seen: { first: '2026-11-03', last: '2026-11-20' } }];
  const r = updateLedger(ledger, day(1, ['c1'], { boom: { n: 1, accounts: ['c1'] } }), '2026-11-01');
  assert.deepEqual(r.ledger[0].seen, { first: '2026-11-01', last: '2026-11-20' });
});

test('metricOf reads calls, connects, accounts, errors, one tool, one error and one kind', () => {
  const d = { calls: 7, connects: 2, accounts: ['c1', 'c2'], tools: { search: 3 }, errors: { boom: { n: 2, accounts: ['c1'] } }, kinds: { offer: 4 } };
  assert.deepEqual(['calls', 'connects', 'accounts', 'errors', 'tool:search', 'tool:none', 'error:boom', 'kind:offer'].map((m) => metricOf(d, m)), [7, 2, 2, 2, 3, 0, 2, 4]);
  assert.throws(() => metricOf(d, 'nonsense'), /Unknown metric/);
});

function weeks(before, after, accounts = ['c1', 'c2', 'c3']) {
  const h = {};
  for (let i = 0; i < 14; i++) h[`2026-11-${String(i + 1).padStart(2, '0')}`] = { ...day(0, accounts), tools: { search: i < 7 ? before : after } };
  return h;
}
const fix = { id: 'f1', status: 'deployed', hypothesis: { metric: 'tool:search', direction: 'up', since: '2026-11-08', days: 7, check: '2026-11-15' } };

test('verdictOf compares equal windows before and after: better, same, worse', () => {
  assert.equal(verdictOf(fix, weeks(10, 14), {}).verdict, 'better');
  assert.equal(verdictOf(fix, weeks(10, 11), {}).verdict, 'same');
  assert.equal(verdictOf(fix, weeks(10, 6), {}).verdict, 'worse');
  assert.equal(verdictOf({ ...fix, hypothesis: { ...fix.hypothesis, direction: 'down' } }, weeks(10, 6), {}).verdict, 'better');
  const r = verdictOf(fix, weeks(10, 14), {});
  assert.deepEqual([r.before, r.after], [10, 14]);
});

test('verdictOf: the 20 % edge is exact whatever the days look like, and a handful of events is too little data', () => {
  const uneven = weeks(0, 0);
  const keys = Object.keys(uneven);
  keys.forEach((k, i) => { uneven[k].tools = { search: 0 }; });
  uneven[keys[0]].tools.search = 10;                                  // 10 before, all on one day
  uneven[keys[7]].tools.search = 6; uneven[keys[8]].tools.search = 6; // 12 after, spread
  assert.equal(verdictOf(fix, uneven, {}).verdict, 'better', '10 to 12 is exactly 20 %');
  assert.equal(verdictOf(fix, weeks(0, 1), {}).verdict, 'too little data', 'from none to one a day is still few events');
  const few = verdictOf(fix, weeks(0, 0), {});
  assert.equal(few.verdict, 'too little data');
  assert.match(few.why, /fewer than 10 events/);
});

test('verdictOf says too little data when a window has gaps or too few accounts, and waits while the window is still open', () => {
  const gaps = weeks(10, 14);
  delete gaps['2026-11-03'];
  assert.equal(verdictOf(fix, gaps, {}).verdict, 'too little data');
  assert.equal(verdictOf(fix, weeks(10, 14, ['c1']), {}).verdict, 'too little data');
  const open = weeks(10, 14);
  delete open['2026-11-14'];
  assert.equal(verdictOf(fix, open, {}), null, 'the last day of the window is not in yet');
});

test('expect writes a hypothesis on a finding and marks it deployed; a metric it cannot read is refused', () => {
  const ledger = [{ id: 'f1', sign: 'error:x', title: 'x', status: 'open', seen: { first: '2026-11-01', last: '2026-11-02' } }];
  const next = expectFix(ledger, { id: 'f1', metric: 'error:x', direction: 'down', since: '2026-11-08', days: 7 });
  assert.deepEqual(next[0].hypothesis, { metric: 'error:x', direction: 'down', since: '2026-11-08', days: 7, check: '2026-11-15' });
  assert.equal(next[0].status, 'deployed');
  assert.throws(() => expectFix(ledger, { id: 'f9', metric: 'calls', direction: 'up', since: '2026-11-08', days: 7 }), /No finding f9/);
  assert.throws(() => expectFix(ledger, { id: 'f1', metric: 'vibes', direction: 'up', since: '2026-11-08', days: 7 }), /Unknown metric/);
  assert.throws(() => expectFix(ledger, { id: 'f1', metric: 'calls', direction: 'sideways', since: '2026-11-08', days: 7 }), /up or down/);
  assert.throws(() => expectFix(ledger, { id: 'f1', metric: 'calls', direction: 'up', since: '2026-11-08', days: 1.5 }), /whole days/);
});

test('ohc learn: reads the adapter, keeps history and ledger, measures what matured and writes the report', async () => {
  const { root } = tempProject({});
  const traces = [];
  for (let i = 0; i < 14; i++) {
    for (const a of ['c1', 'c2', 'c3']) {
      const at = `2026-11-${String(i + 1).padStart(2, '0')}T10:00:00Z`;
      traces.push(call(a, at, 'search'));
      if (i >= 7) traces.push(call(a, at, 'search'));                 // the fix doubled searches
      if (i === 13 && a === 'c2') traces.push(call(a, at, 'save', { error: 'Quill lost note 4' }));
    }
  }
  writeFileSync(`${root}/usage.mjs`, `export const readUsage = () => (${JSON.stringify({ windowDays: 15, traces })});`);
  writeFileSync(`${root}/harness.config.json`, JSON.stringify({ learning: { usage: { module: 'usage.mjs', timeZone: 'UTC' } } }));
  const ohc = async (...argv) => {
    const said = [];
    const code = await run(argv, { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) }, now: new Date('2026-11-15T08:00:00Z') });
    return { code, text: said.join('\n') };
  };
  assert.equal((await ohc('--add', 'Searches are rare', '--sign', 'tool:search')).code, 0);
  assert.equal((await ohc('--expect', 'f1', '--metric', 'tool:search', '--direction', 'up', '--since', '2026-11-08', '--days', '7')).code, 0);
  const r = await ohc();
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /2026-11-14/);
  assert.match(r.text, /f1 .*better/);
  assert.match(r.text, /new error.*Quill lost note N/i);
  const ledger = readFileSync(`${root}/harness/learning/ledger.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(ledger[0].status, 'measured');
  assert.equal(ledger[0].verdict.verdict, 'better');
  assert.equal(ledger[1].sign, 'error:Quill lost note N');
  const history = JSON.parse(readFileSync(`${root}/harness/learning/history.json`, 'utf8'));
  assert.equal(Object.keys(history).length, 14);
  assert.ok(!('2026-11-15' in history));
  assert.ok(existsSync(`${root}/reports/learning.md`));
  assert.doesNotMatch(readFileSync(`${root}/harness/learning/history.json`, 'utf8'), /@/, 'counts and aliases only');
});

test('ohc learn refuses an empty --add, a ledger with one id twice, and says it could not measure when the adapter fails', async () => {
  const { root } = tempProject({});
  writeFileSync(`${root}/usage.mjs`, 'export const readUsage = () => { throw new Error("3 accounts unreadable"); };');
  writeFileSync(`${root}/harness.config.json`, JSON.stringify({ learning: { usage: { module: 'usage.mjs' } } }));
  const said = [];
  const ohc = (...argv) => run(argv, { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
  assert.equal(await ohc('--add', '', '--sign', 'calls'), 1);
  assert.match(said.pop(), /--add needs a title/);
  assert.equal(await ohc(), 2);
  assert.match(said.pop(), /3 accounts unreadable/);
  const { mkdirSync } = await import('node:fs');
  mkdirSync(`${root}/harness/learning`, { recursive: true });
  writeFileSync(`${root}/harness/learning/ledger.jsonl`, '{"id":"f1","title":"a"}\n{"id":"f1","title":"b"}\n');
  assert.equal(await ohc('--drop', 'f1', '--why', 'x'), 1);
  assert.match(said.pop(), /f1 appears twice/);
});

test('ohc learn with no usage adapter could not measure', async () => {
  const { root } = tempProject({});
  const code = await run([], { config: loadConfig({ cwd: root }), out: { log: () => {}, error: () => {} } });
  assert.equal(code, 2);
});

test('the report puts regressions first and says every alert, the fixes waiting and the open findings', async () => {
  const { reportText, summary } = await import('../src/learning/report.mjs');
  const waitingFix = { id: 'f3', title: 'search', status: 'deployed', hypothesis: { metric: 'tool:search', direction: 'up', since: '2026-11-01', days: 7, check: '2026-11-08' } };
  const r = {
    day: '2026-11-08', today: '2026-11-09',
    counts: { calls: 3, connects: 1, accounts: ['c1'], tools: { search: 2, save: 1 }, errors: { boom: { n: 1, accounts: ['c1'] } }, kinds: {} },
    alerts: { newErrors: [{ gist: 'boom', n: 1, accounts: 1 }, { gist: 'bang', n: 2, accounts: 2 }], drops: [{ metric: 'calls', value: 3, median: 20 }], stopped: ['c2', 'c4'] },
    opened: [], regressions: [{ id: 'f1', title: 'boom', regressed: '2026-11-08' }],
    measured: [{ id: 'f2', title: 'rare', hypothesis: { metric: 'calls' }, verdict: { verdict: 'too little data', why: 'a day of a window is missing' } },
      { id: 'f4', title: 'slow', hypothesis: { metric: 'calls' }, verdict: { verdict: 'same', before: 4, after: 4.2 } }],
    ledger: [{ id: 'f5', title: 'open one', status: 'open', seen: { first: '2026-11-01', last: '2026-11-08' } }, waitingFix],
  };
  const lines = summary(r, 'reports/learning.md');
  assert.equal(lines[0], '2026-11-08: 3 calls from 1 accounts, 1 connects, 1 errors.');
  assert.equal(lines[1], 'REGRESSION f1 boom: back on 2026-11-08 after its fix.');
  assert.ok(lines.includes('measured f2 rare: too little data (a day of a window is missing)'));
  assert.ok(lines.includes('measured f4 slow: same (calls 4 → 4.2 a day)'));
  assert.ok(lines.includes('new error (1, 1 account): boom'));
  assert.ok(lines.includes('new error (2, 2 accounts): bang'));
  assert.ok(lines.includes('drop: calls 3 against a median of 20 over the 7 days before'));
  assert.ok(lines.includes('stopped calling after using it daily: c2, c4'));
  assert.equal(lines.at(-1), '1 open findings, 1 fixes waiting to be measured. Report: reports/learning.md');
  const text = reportText(r);
  assert.match(text, /^# Usage of 2026-11-08/);
  assert.match(text, /- f3 search: tool:search up, measured from 2026-11-08 \(a day of its window is not in yet\)/);
  assert.match(text, /- f5 open one \(seen 2026-11-01 to 2026-11-08\)/);
  assert.match(text, /\| search \| 2 \|\n\| save \| 1 \|/);
  const empty = reportText({ ...r, counts: undefined, regressions: [], measured: [], alerts: { newErrors: [], drops: [], stopped: [] }, ledger: [] });
  assert.match(empty, /2026-11-08: no usage read for this day\./);
  assert.match(empty, /## Fixes waiting to be measured\n\n- None\./);
  assert.doesNotMatch(empty, /Calls by tool/);
  assert.doesNotMatch(reportText({ ...r, today: '2026-11-07' }), /not in yet/);
});

test('ohc learn reviews the event model first and keeps a loose end while it is behind the code or the usage', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdirSync } = await import('node:fs');
  const { root } = tempProject({});
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  mkdirSync(`${root}/src`, { recursive: true });
  writeFileSync(`${root}/model.js`, "slices: [{ tools: ['search'] }]\n");
  writeFileSync(`${root}/src/app.js`, 'one\n');
  const at = '2026-11-14T10:00:00Z';
  const traces = ['c1', 'c2', 'c3'].flatMap((a) => [call(a, at, 'search'), call(a, at, 'save')]);
  writeFileSync(`${root}/usage.mjs`, `export const readUsage = () => (${JSON.stringify({ windowDays: 15, traces })});`);
  writeFileSync(`${root}/harness.config.json`, JSON.stringify({ learning: { usage: { module: 'usage.mjs', timeZone: 'UTC' }, model: 'model.js', code: ['src'] } }));
  git('add', '-A'); git('commit', '-qm', 'model');
  writeFileSync(`${root}/src/app.js`, 'two\n');
  git('commit', '-qam', 'Save drafts');
  const ohc = async () => {
    const said = [];
    const code = await run([], { config: loadConfig({ cwd: root }), out: { log: (m) => said.push(m), error: (m) => said.push(m) }, now: new Date('2026-11-15T08:00:00Z') });
    return { code, text: said.join('\n') };
  };
  const behind = await ohc();
  assert.equal(behind.code, 0, behind.text);
  assert.match(behind.text, /event model is behind: 1 commit .*; tools it never names: save/);
  assert.match(readFileSync(`${root}/reports/learning.md`, 'utf8'), /## Event model[\s\S]*Save drafts[\s\S]*save/);
  const ends = () => Object.values(JSON.parse(readFileSync(`${root}/harness/loose-ends.json`, 'utf8'))).map((i) => i.what);
  assert.deepEqual(ends(), ['Update the event model (model.js) to the code and the usage ohc learn found, and commit it']);
  await ohc();
  assert.equal(ends().length, 1, 'the same loose end, not a second one');
  writeFileSync(`${root}/model.js`, "slices: [{ tools: ['search', 'save'] }]\n");
  git('commit', '-qam', 'Model: save');
  const upToDate = await ohc();
  assert.match(upToDate.text, /event model is up to date/);
  assert.deepEqual(ends(), []);
});

test('event model review: a merge of a branch that already updated the model, and code kept outside, do not make it behind', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdirSync } = await import('node:fs');
  const { modelReview } = await import('../src/learning/model.mjs');
  const { root } = tempProject({});
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  mkdirSync(`${root}/src`, { recursive: true });
  writeFileSync(`${root}/model.js`, "tools: ['search']\n");
  writeFileSync(`${root}/src/app.js`, 'one\n');
  writeFileSync(`${root}/src/radar.js`, 'one\n');
  git('add', '-A'); git('commit', '-qm', 'start');
  git('checkout', '-qb', 'fix');
  writeFileSync(`${root}/src/app.js`, 'two\n');
  writeFileSync(`${root}/model.js`, "tools: ['search'] // two\n");
  git('commit', '-qam', 'Fix with its model');
  git('checkout', '-q', 'main');
  writeFileSync(`${root}/src/radar.js`, 'two\n');
  git('commit', '-qam', 'Radar, outside the model on purpose');
  git('merge', '-q', '--no-ff', '-m', 'Merge fix', 'fix');
  const review = (outside) => modelReview({ root, file: 'model.js', code: ['src'], outside, tools: ['search'] });
  assert.deepEqual(review(['src/radar.js']).commits, [], 'the merge is not counted, and radar is outside');
  assert.match(review([]).commits.join('\n'), /Radar/, 'without outside, radar counts');
  writeFileSync(`${root}/src/app.js`, 'three\n');
  git('commit', '-qam', 'Change the app');
  assert.match(review(['src/radar.js']).commits.join('\n'), /Change the app/);
});

test('dailyCounts keeps calls by client, and what each account wrote and removed', () => {
  const traces = [
    { account: 'c1', events: [
      { at: '2026-11-03T10:00:00Z', kind: 'call', tool: 'capture', client: 'claude.ai' },
      { at: '2026-11-03T10:01:00Z', kind: 'call', tool: 'search', client: 'Claude Code' },
      { at: '2026-11-03T10:02:00Z', kind: 'write', n: 3 },
      { at: '2026-11-03T10:03:00Z', kind: 'remove', n: 2 }] },
    { account: 'c2', events: [{ at: '2026-11-03T11:00:00Z', kind: 'write' }] },
  ];
  const d = dailyCounts(traces, 'UTC')['2026-11-03'];
  assert.deepEqual(d.clients, { 'claude.ai': 1, 'Claude Code': 1 });
  assert.deepEqual(d.writes, { c1: { written: 3, removed: 2 }, c2: { written: 1, removed: 0 } });
  assert.deepEqual(d.kinds, { write: 2, remove: 1 });
});

test('alertsFor: accounts that removed at least half of what they wrote over the last 7 days', () => {
  const day = (writes) => ({ calls: 1, connects: 0, accounts: ['c1'], tools: {}, errors: {}, kinds: {}, writes });
  const history = {
    '2026-11-01': day({ c1: { written: 6, removed: 0 }, c2: { written: 9, removed: 0 } }),
    '2026-11-02': day({ c1: { written: 0, removed: 7 }, c2: { written: 0, removed: 1 }, c3: { written: 1, removed: 1 } }),
  };
  assert.deepEqual(alertsFor(history, '2026-11-02').removedWrites, [{ account: 'c1', written: 6, removed: 7 }],
    'c2 kept most, and c3 wrote too little to say');
});

test('the report has calls by client and names the accounts that removed what they wrote', async () => {
  const { reportText } = await import('../src/learning/report.mjs');
  const r = { day: '2026-11-02', today: '2026-11-03', ledger: [], regressions: [], measured: [], opened: [],
    counts: { calls: 2, connects: 0, accounts: ['c1'], tools: { capture: 2 }, errors: {}, kinds: {}, clients: { 'claude.ai': 2 } },
    alerts: { newErrors: [], drops: [], stopped: [], removedWrites: [{ account: 'c1', written: 6, removed: 7 }] } };
  const text = reportText(r);
  assert.match(text, /## Calls by client[\s\S]*\| claude\.ai \| 2 \|/);
  assert.match(text, /removed most of what it wrote over 7 days: c1 \(6 written, 7 removed\)/);
});
