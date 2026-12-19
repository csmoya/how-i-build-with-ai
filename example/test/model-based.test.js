// Tests generated from the design. example/design/save-protocol.mjs lists every order in which two processes can take
// the steps of a call; each order is replayed here against the real steps of example/src/store.mjs, on a real file. The
// model says what the file must hold at the end of each one. Nobody chose these cases: the design did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DESIGNS, IMPLEMENTED, schedules, check } from '../design/save-protocol.mjs';
import { load, steps } from '../src/store.mjs';

const ORDER = ['lock', 'read', 'write', 'release'];
const dir = mkdtempSync(join(tmpdir(), 'quill-model-'));
let files = 0;

// One process of the model, driving the real steps. A stalled lock is always old enough to take: when the model lets a
// process take the lock, the code must be able to; whether it may is the model's business, not the clock's.
function processOf(path, items, real = steps) {
  let at = 0;
  let call = null;
  return {
    step() {
      const item = items[Math.floor(at / ORDER.length)];
      const name = ORDER[at % ORDER.length];
      if (name === 'lock') call = real(path, (state) => { state.notes.push(item); }, { staleMs: -1, giveUpMs: 0 });
      const went = call[name]();
      at += name === 'write' && went === false ? -2 : 1;
    },
  };
}

function replay({ order, items }, real) {
  const path = join(dir, `state-${++files}.json`);
  const names = [...new Set(items.map((i) => i[0]))];
  const procs = Object.fromEntries(names.map((n) => [n, processOf(path, items.filter((i) => i[0] === n), real)]));
  for (const mover of order) procs[mover].step();
  return load(path).notes;
}

test('the design that is implemented holds in the model, and its to-the-letter version shows the gap that is left', () => {
  assert.equal(check(DESIGNS[IMPLEMENTED], { processes: 2, calls: 2 }).holds, true);
  const letter = check(DESIGNS['the same, with the check and the write as the two steps they are in the code'], { processes: 2, calls: 1 });
  assert.equal(letter.holds, false);
  assert.match(letter.trace.join(' | '), /A checks that the lock is still its own \| B takes the lock/);
});

test('two processes, one call each: every order the model allows, replayed on the real store, leaves what the model says', () => {
  let count = 0;
  let takeovers = 0;
  for (const schedule of schedules(DESIGNS[IMPLEMENTED], { processes: 2, calls: 1 })) {
    count += 1;
    if (schedule.order.length > 8) takeovers += 1;
    assert.deepEqual(replay(schedule), schedule.file, `order ${schedule.order.join('')}`);
    assert.deepEqual([...schedule.file].sort(), ['A1', 'B1']);
  }
  assert.ok(count >= 10, `${count} orders`);
  assert.ok(takeovers >= 1, 'some orders go through a refused write and a second try');
});

test('two processes, two calls each: every order again, same rule', () => {
  let count = 0;
  for (const schedule of schedules(DESIGNS[IMPLEMENTED], { processes: 2, calls: 2 })) {
    count += 1;
    assert.deepEqual(replay(schedule), schedule.file, `order ${schedule.order.join('')}`);
    assert.equal(schedule.file.length, 4);
  }
  assert.ok(count >= 400, `${count} orders`);
});

test('the replay can fail: a store whose write does not check the lock loses a call in some order', () => {
  const careless = (path, apply, options) => {
    const call = steps(path, apply, options);
    let state = null;
    return { ...call, read() { call.read(); state = load(path); }, write() { apply(state); writeFileSync(path, JSON.stringify(state)); return true; } };
  };
  const lost = [...schedules(DESIGNS[IMPLEMENTED], { processes: 2, calls: 1 })].filter((s) => {
    try { return replay(s, careless).length !== s.file.length; } catch { return true; }
  });
  assert.ok(lost.length >= 1, 'no order lost a call: the replay is not exercising the takeover');
});
