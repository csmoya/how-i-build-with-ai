// From real usage to proposed test cases (src/cases/, ohc cases): the classes, the rules learned the hard way, and the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { propose, caseKey } from '../src/cases/propose.mjs';
import { classify, CLASSES } from '../src/cases/classify.mjs';
import { whatNext } from '../src/cases/follow.mjs';
import { anonymise, render, scrub } from '../src/cases/report.mjs';
import { run, daysFrom, sinceOf, unresolvedDefects } from '../src/commands/cases.mjs';
import { loadConfig } from '../src/config.mjs';
import { sink, tempProject } from './helpers.mjs';

const at = (s) => `2026-12-01T10:00:${s}Z`;
const ok = (s, tool, extra = {}) => ({ at: at(s), tool, error: false, session: 's1', ...extra });
const fail = (s, tool, message, extra = {}) => ({ ...ok(s, tool, extra), error: true, ...(message ? { message } : {}) });
const one = (events, options) => propose({ traces: [{ account: 'c1', events }] }, options).proposals;

test('an error the model corrects on the next call is a missing instruction', () => {
  const [p] = one([fail('01', 'add', 'needs a project'), ok('02', 'list'), ok('03', 'add')]);
  assert.equal(p.class, 'missing-instruction');
  assert.deepEqual(p.next, { recovers: 1 });
  assert.match(p.needed, /first call is already valid/);
});

test('a failure with no message is a defect; one with a message and no recovery is unclassified', () => {
  const ps = one([fail('01', 'update'), fail('02', 'read', 'No such note'), ok('03', 'search')]);
  const of = (tool) => ps.find((p) => p.tool === tool);
  assert.equal(of('update').class, 'defect');
  assert.deepEqual(of('update').next, { 'continues-elsewhere': 1 });
  assert.equal(of('read').class, 'unclassified');
});

test('a server brake listed in the config is a not-followed instruction; an unlisted one is ignored', () => {
  const events = [{ at: at('01'), brake: 'ask_first', tool: 'remove' }, { at: at('02'), brake: 'ask_first' }, { at: at('03'), brake: 'other' }];
  const ps = one(events, { brakes: { ask_first: 'deleted without asking' } });
  assert.deepEqual(ps.map((p) => [p.class, p.message, p.times]), [['not-followed', 'ask_first', 2]]);
  assert.match(ps[0].rule, /deleted without asking/);
  assert.equal(one(events).length, 0);
});

test('a server 5xx is a defect, unless it carries no route: then there is nothing to reproduce', () => {
  const { proposals } = propose({ alerts: [{ route: '/rpc', count: 2 }, { count: 3 }] });
  assert.deepEqual(proposals.map((p) => [p.class, p.message, p.times]), [['unclassified', '(unknown route)', 3], ['defect', '/rpc', 2]]);
});

test('agent feedback is one proposal per report, with its text, and a missing capability is unclassified', () => {
  const feedback = [{ id: 'f1', kind: 'missing-capability', tool: 'add', tried: 'attach a file', happened: 'no way', repro: 'add with a file', who: 'x' }];
  const [p] = propose({ feedback }).proposals;
  assert.equal(p.class, 'unclassified');
  assert.equal(p.case, 'feedback:f1');
  assert.match(p.rule, /capability is missing/);
});

test('every class is known and carries a rule', () => {
  for (const g of [{ origin: 'server-5xx', message: '/x' }, { origin: 'tool-error', message: '', next: {} }, { origin: 'other' }, { origin: 'brake', message: 'b' }]) {
    const c = classify(g, { brakes: {} });
    assert.ok(CLASSES.includes(c.class) && c.rule.length > 10, JSON.stringify(g));
  }
  // Half is not enough to call it a missing instruction.
  assert.equal(classify({ origin: 'tool-error', message: 'x', times: 2, next: { recovers: 1 } }).class, 'unclassified');
});

test('a failure inside a burst of calls to the same tool is a batch read, not a recovery', () => {
  const events = [ok('01', 'read'), ok('01', 'read'), fail('01', 'read', 'No such note'), ok('02', 'read')];
  const [p] = one(events);
  assert.deepEqual(p.next, { batch: 1 });
  assert.equal(p.class, 'unclassified');
  assert.match(p.rule, /batch/);
  assert.equal(whatNext([ok('01', 'read'), fail('09', 'read', 'x'), ok('20', 'read')], 1), 'recovers');
});

test('with one conversation per account only what happens within the window after the error counts', () => {
  const late = { at: '2026-12-02T09:00:00Z', tool: 'add', error: false, session: 's1' };
  const [p] = one([fail('01', 'add', 'needs a project'), late]);
  assert.deepEqual(p.next, { ends: 1 });
  assert.equal(p.class, 'unclassified');
  const [wide] = one([fail('01', 'add', 'needs a project'), late], { windowMs: 24 * 3600e3 });
  assert.equal(wide.class, 'missing-instruction');
});

test('what happens next is read inside the same session, not in the one beside it', () => {
  const [p] = one([fail('01', 'read', 'No'), ok('02', 'read', { session: 's2' })]);
  assert.deepEqual(p.next, { ends: 1 });
});

test('an error with no message from before the trace kept messages is not a defect', () => {
  const old = { at: '2026-11-25T10:00:00Z', tool: 'update', error: true, session: 'a' };
  const recent = { at: '2026-11-29T10:00:00Z', tool: 'update', error: true, session: 'b' };
  const ps = one([old, recent], { messagesSince: '2026-11-29' });
  assert.deepEqual(ps.map((p) => [p.last.slice(0, 10), p.class]).sort(), [['2026-11-25', 'unclassified'], ['2026-11-29', 'defect']]);
  assert.notEqual(ps[0].case, ps[1].case);
  assert.match(render(propose({ traces: [{ account: 'c1', events: [old] }] }, { messagesSince: '2026-11-29' }), { days: 7 }), /message not recorded/);
});

test('slow calls over the threshold are reported apart and are not proposals', () => {
  const r = propose({ traces: [{ account: 'c1', events: [ok('01', 'find', { ms: 3000 }), ok('02', 'find', { ms: 5000 }), ok('03', 'find', { ms: 100 })] }] });
  assert.equal(r.proposals.length, 0);
  assert.deepEqual(r.slow.map((s) => [s.tool, s.times, s.maxMs]), [['find', 2, 5000]]);
  assert.match(render(r, { days: 1 }), /Slow calls \(over 2 s\)[\s\S]*find: 2 calls/);
  assert.equal(propose({ traces: [{ account: 'c1', events: [ok('01', 'find', { ms: 3000 })] }] }, { slowMs: 4000 }).slow.length, 0);
});

test('the same error in several accounts is one proposal and goes before what touches one', () => {
  const traces = [{ account: 'c1', events: [fail('01', 'read', 'No'), fail('02', 'save', 'Other')] }, { account: 'c2', events: [fail('01', 'read', 'No')] }];
  const { proposals } = propose({ traces });
  assert.deepEqual(proposals.map((p) => [p.n, p.tool, p.times, p.accounts]), [[1, 'read', 2, 2], [2, 'save', 1, 1]]);
});

test('resolved proposals are not proposed again, unless they come back after their date: then they are reopened and first', () => {
  const traces = [{ account: 'c1', events: [fail('01', 'a', 'x'), fail('02', 'b', 'y'), fail('03', 'c', 'z')] }];
  const resolved = [
    { case: 'tool-error|a|x', until: '2026-12-01', by: 'fix-a', note: 'fixed a' },   // last seen on its date: holds
    { case: 'tool-error|b|y', until: '2026-11-20', by: 'fix-b', note: 'fixed b' },   // seen after: reopened
  ];
  const r = propose({ traces, resolved });
  assert.deepEqual(r.proposals.map((p) => [p.tool, Boolean(p.resolved), Boolean(p.reopened)]), [['b', false, true], ['c', false, false], ['a', true, false]]);
  const md = render(r, { days: 7, today: '2026-12-02' });
  assert.match(md, /REOPENED: it happened again after the fix \(fix-b, valid until 2026-11-20\)/);
  assert.match(md, /Already resolved \(1\)[\s\S]*`tool-error\|a\|x` · fix-a/);
  assert.equal(md.split('## 1.')[1].split('## 2.')[0].includes('tool-error|b|y'), true);
});

test('accounts get aliases, the same in trace and feedback, and no report ever has an @', () => {
  const data = {
    accounts: [{ id: 'ana@example.org', events: [fail('01', 'save', 'cannot reach ana@example.org')] }, { id: 'bo@example.org', events: [fail('01', 'save', 'cannot reach ana@example.org')] }],
    feedback: [{ id: 'f1', kind: 'problem', tool: 'save', tried: 'mail bo@example.org', happened: 'failed for ana@example.org', who: 'bo@example.org', repro: 'x', workaround: 'y@z.io', client: 'c@d' }],
    alerts: [{ route: '/hook?user=ana@example.org', count: 1 }],
  };
  const anon = anonymise(data);
  assert.deepEqual(anon.traces.map((t) => t.account), ['c1', 'c2']);
  assert.equal(anon.feedback[0].who, 'c2');
  const md = render(propose(anon), { days: 7, today: '2026-12-02' });
  assert.doesNotMatch(md, /@/);
  assert.match(md, /\[email\]/);
  assert.equal(scrub('a@b.c and d@e'), '[email] and [email]');
  assert.equal(scrub('look @ this'), 'look  at  this');
});

test('the report says how the calls were, per client, and that nothing is written as a test', () => {
  const events = [ok('01', 'a', { client: 'x' }), fail('02', 'b', 'No', { client: 'x' }), ok('03', 'c', { client: 'y' })];
  const md = render(propose({ traces: [{ account: 'c1', events }], summary: { calls: 3 } }), { days: 7, today: '2026-12-04' });
  assert.match(md, /Last 7 days\. 1 accounts with activity out of 1\. 3 tool calls, 1 with an error \(33\.3 %\)/);
  assert.match(md, /Matches the daily summary: 3 calls/);
  assert.match(md, /none of them is written as a test/);
  assert.match(md, /By client: x 2 calls and 1 error · y 1 call and 0 errors/);
  assert.match(render(propose({ traces: [{ account: 'c1', events }], summary: { calls: 9 } }), { days: 7 }), /WARNING: does not match the daily summary/);
  assert.match(render(propose({}), { days: 7 }), /Nothing to propose/);
});

test('case keys are stable and unrecorded errors are told apart', () => {
  assert.equal(caseKey({ origin: 'brake', tool: '', message: 'b' }), 'brake|b');
  const brakes = { b: 'x' };
  const keys = one([{ at: at('01'), brake: 'b', tool: 'one' }, { at: at('02'), brake: 'b', tool: 'two' }], { brakes }).map((p) => p.case);
  assert.deepEqual(keys, ['brake|b'], 'the key does not depend on which tool was being called');
  assert.equal(caseKey({ origin: 'tool-error', tool: 't', message: '', unrecorded: true }), 'tool-error|t|unrecorded');
});

test('days are clamped and the window starts at midnight UTC of the first day', () => {
  assert.equal(daysFrom(undefined, 28), 28);
  assert.equal(daysFrom('0', 28), 28);
  assert.equal(daysFrom('9999', 28), 365);
  assert.equal(sinceOf('2026-12-10', 3), '2026-12-08T00:00:00.000Z');
});

const ROOT = new URL('..', import.meta.url).pathname;

test('ohc cases on the example: proposals, no emails, report outside version control, gate fails on open defects', async () => {
  const config = loadConfig({ path: `${ROOT}harness.config.json` });
  const outDir = mkdtempSync(join(tmpdir(), 'ohc-cases-'));
  const s = sink();
  assert.equal(await run(['--date', '2026-12-12'], { config: { ...config, cases: { ...config.cases, outDir } }, out: s.out }), 0);
  assert.match(s.text(), /REOPENED\s+1\. \[defect\] 5xx on \/mcp/);
  assert.match(s.text(), /\[not-followed\] the brake remove_without_asking fires/);
  assert.match(s.text(), /\[defect\] get_overview fails with no message/);
  assert.match(s.text(), /Already resolved and not back: 1/);
  const md = readFileSync(`${outDir}/cases-2026-12-12.md`, 'utf8');
  assert.doesNotMatch(md, /@/);
  assert.match(md, /open_note fails: "no note with that id"[\s\S]*What happened next: batch 1/);
  assert.match(md, /Slow calls[\s\S]*find_notes/);
  assert.match(readFileSync(`${ROOT}.gitignore`, 'utf8'), /^reports\/cases\/$/m);
  const g = sink();
  assert.equal(await run(['--gate', '--date', '2026-12-12'], { config: { ...config, cases: { ...config.cases, outDir } }, out: g.out }), 1);
  assert.match(g.text(), /2 unresolved defects/);
});

test('--json writes the report data next to the markdown, and a resolved defect no longer fails the gate', async () => {
  const { config, root } = tempProject({
    'adapter.mjs': 'export const readCases = async () => ({ accounts: [], alerts: [{ route: "/rpc", count: 1, day: "2026-12-01" }] });',
    'resolved.json': [{ case: 'server-5xx|/rpc', until: '2026-12-02', by: 'x', note: 'y' }],
  }, { cases: { adapter: 'adapter.mjs', resolved: 'resolved.json', outDir: 'out' } });
  const s = sink();
  assert.equal(await run(['--gate', '--json', '--date', '2026-12-05'], { config, out: s.out }), 0);
  assert.ok(existsSync(`${root}/out/cases-2026-12-05.json`));
  assert.deepEqual(unresolvedDefects(JSON.parse(readFileSync(`${root}/out/cases-2026-12-05.json`, 'utf8'))), []);
});

test('no adapter, or one that fails, is exit 2: could not measure', async () => {
  const none = tempProject({}, {});
  const a = sink();
  assert.equal(await run([], { config: none.config, out: a.out }), 2);
  assert.match(a.text(), /no adapter/);
  const broken = tempProject({ 'adapter.mjs': 'export const readCases = async () => { throw new Error("endpoint unreachable"); };' }, { cases: { adapter: 'adapter.mjs', outDir: 'out' } });
  const b = sink();
  assert.equal(await run(['--gate'], { config: broken.config, out: b.out }), 2);
  assert.match(b.text(), /endpoint unreachable/);
});

test('--gate also fails when a resolved case of any class comes back: the fix it was resolved with did not hold', () => {
  const result = { proposals: [
    { class: 'missing-instruction', reopened: { by: 'fix-b' } },
    { class: 'not-followed' },
    { class: 'defect', resolved: { by: 'fix-a' } },
  ] };
  assert.deepEqual(unresolvedDefects(result).map((p) => p.class), ['missing-instruction']);
});
