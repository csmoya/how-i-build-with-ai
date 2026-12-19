// The design of Quill's shared state file, checked in every order of steps (example/design/save-protocol.mjs). The
// designs that break are kept on purpose: a checker that never complains has not shown that it checks anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESIGNS, check, report } from '../design/save-protocol.mjs';

const [ONCE, NO_LOCK, LOCK, TAKEOVER, REFUSED] = Object.keys(DESIGNS);
const two = { processes: 2, calls: 2 };

test('reading once at start loses a write, and the checker gives the shortest order that does it', () => {
  const r = check(DESIGNS[ONCE], { processes: 2, calls: 1 });
  assert.equal(r.holds, false);
  assert.deepEqual(r.trace, ['A reads the file', 'B reads the file', 'A writes its memory plus A1', 'B writes its memory plus B1']);
  assert.equal(r.problem, 'every call returned and the file does not have A1');
});

test('reading before each call is not enough without a lock', () => {
  const r = check(DESIGNS[NO_LOCK], { processes: 2, calls: 1 });
  assert.equal(r.holds, false);
  assert.deepEqual(r.trace.slice(0, 2), ['A reads the file', 'B reads the file']);
});

test('lock, read, write, unlock holds in every order, for two and for three processes', () => {
  assert.deepEqual(check(DESIGNS[LOCK], two), { holds: true, states: 73, problem: null, trace: [] });
  assert.equal(check(DESIGNS[LOCK], { processes: 3, calls: 2 }).holds, true);
});

test('taking over a lock from a process that is slow, not dead, loses its write', () => {
  const r = check(DESIGNS[TAKEOVER], { processes: 2, calls: 1 });
  assert.equal(r.holds, false);
  assert.match(r.trace.join(' | '), /A takes the lock \| A reads the file \| B takes the lock/);
});

test('refusing a write whose lock was taken over holds, for two and for three processes', () => {
  assert.equal(check(DESIGNS[REFUSED], two).holds, true);
  assert.equal(check(DESIGNS[REFUSED], { processes: 3, calls: 2 }).holds, true);
});

test('a design that never releases its lock is reported as stuck, not as holding', () => {
  const stuck = { call: (item) => DESIGNS[LOCK].call(item).slice(0, 3) };
  assert.equal(check(stuck, { processes: 2, calls: 1 }).problem, 'no process can take a step and not every call has returned');
});

test('the report names every design and prints the steps of the ones that break', () => {
  const lines = [];
  report(two, (m) => lines.push(m));
  const text = lines.join('\n');
  for (const name of Object.keys(DESIGNS)) assert.ok(text.includes(name), name);
  assert.equal(lines.filter((l) => l.startsWith('BREAKS')).length, 4);
  assert.match(text, /-> every call returned and the file does not have A2/);
});
